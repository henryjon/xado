export interface Card {
  id: number;
  nid: number;
  did: number;
  odid: number;
  template: string;
  mod: number;
  queue: number;
  reviews: { id: number }[];
}
export interface Deck {
  id: number;
  name: string;
  parentId: number | null;
}
export interface Note {
  id: number;
  title: string;
  body?: string;
  typeName: string;
  fields: Record<string, string>;
  tags: string[];
  touches: number[];
  ratings: Record<string, { source: number | null; atExport: number | null }>;
}
export interface Fit {
  id: string;
  nid: number;
  field: string;
  state: {
    baseline_mean: number;
    freshness_independent: boolean;
    decay_weights_mean?: number[];
    decay_timescales_days?: number[];
    last_rated: string | null;
  };
}

export interface Library {
  format: "xado-cards-v1";
  info: {
    id: string;
    profile: string;
    created: string;
    count: number;
    root: string;
    fields: Record<string, unknown>;
  };
  cards: Card[];
  notes: Note[];
  decks: Deck[];
  states: Fit[];
}

const tables = ["cards", "notes", "decks", "states"] as const;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid or incomplete xado backup.");
}

function validId(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
}

export function indexLibrary(data: Library) {
  check(
    data?.format === "xado-cards-v1" && typeof data.info?.id === "string" &&
      data.info.id.length > 0,
  );
  check(typeof data.info.profile === "string" && Number.isFinite(Date.parse(data.info.created)));
  check(tables.every((name) => Array.isArray(data[name])));
  check(data.cards.length > 0 && data.cards.length === data.info.count);
  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  const decks = new Map(data.decks.map((d) => [d.id, d]));
  const fits = new Map(data.states.map((s) => [s.id, s]));
  check(
    cards.size === data.cards.length && notes.size === data.notes.length &&
      decks.size === data.decks.length && fits.size === data.states.length,
  );
  const names = Object.keys(data.info.fields);
  check(names.length > 0);
  for (const d of decks.values()) {
    check(
      validId(d.id) && typeof d.name === "string" && (d.parentId === null || decks.has(d.parentId)),
    );
  }
  for (const c of cards.values()) {
    check(
      validId(c.id) && notes.has(c.nid) && decks.has(c.did) && (c.odid === 0 || decks.has(c.odid)),
    );
    check(typeof c.template === "string" && Number.isFinite(c.mod) && Array.isArray(c.reviews));
  }
  for (const n of notes.values()) {
    check(validId(n.id) && typeof n.title === "string" && typeof n.typeName === "string");
    check(n.body === undefined || typeof n.body === "string");
    check(Array.isArray(n.tags) && n.tags.every((t) => typeof t === "string"));
    check(
      Object.values(n.fields).every((v) => typeof v === "string") &&
        typeof n.fields.Title === "string",
    );
    check(Array.isArray(n.touches) && n.touches.every(validId));
    check(names.length === Object.keys(n.ratings).length);
    for (const field of names) {
      const rating = n.ratings[field];
      check(rating.source === null || notes.has(rating.source));
      check(
        rating.atExport === null ||
          (Number.isFinite(rating.atExport) && fits.has(field + "/" + rating.source)),
      );
    }
  }
  for (const fit of fits.values()) {
    const s = fit.state;
    check(notes.has(fit.nid) && names.includes(fit.field) && fit.id === fit.field + "/" + fit.nid);
    check(Number.isFinite(s.baseline_mean) && typeof s.freshness_independent === "boolean");
    if (!s.freshness_independent) {
      check(s.decay_weights_mean?.length === 5 && s.decay_weights_mean.every(Number.isFinite));
      check(
        s.decay_timescales_days?.length === 5 &&
          s.decay_timescales_days.every((v) => Number.isFinite(v) && v > 0),
      );
    }
  }
  return { cards, notes, decks, fits, data };
}

export type Index = ReturnType<typeof indexLibrary>;

// Port of get_continuous_field.state_mean. Use the source note's touches
// for inherited scores. Untouched notes always use the seven-day estimate.
export function score(fit: Fit, source: Note, now: number): number {
  const state = fit.state;
  if (state.freshness_independent) return state.baseline_mean;
  const age = source.touches.length ? Math.max(0, now - source.touches[0]) / 86400000 : 7;
  return state.baseline_mean - state.decay_weights_mean!.reduce(
    (sum, weight, i) => sum + weight * Math.exp(-age / state.decay_timescales_days![i]),
    0,
  );
}

export interface Link {
  secret: string;
  revision: number;
  pending: boolean;
  checked: number;
}

export interface Local {
  library: Index | null;
  link: Link | null;
  stamp: string;
}

const stores = ["sync", "info", ...tables];

export function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("xado-cards", 2);
    req.onupgradeneeded = () => {
      // v1 already contains the user's imports. Only add the missing store.
      for (const name of stores) {
        if (!req.result.objectStoreNames.contains(name)) {
          req.result.createObjectStore(name, { keyPath: "id" });
        }
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

// Check other windows' writes without reading every card on each sync interval.
export function loadLocal(db: IDBDatabase, cached?: Local): Promise<Local> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores);
    const read = tx.objectStore("sync").get("current");
    read.onsuccess = () => {
      const stamp = read.result?.stamp ?? "";
      if (cached && cached.stamp === stamp) {
        tx.oncomplete = () => resolve(cached);
        return;
      }
      const local: Local = { link: read.result?.link ?? null, stamp, library: null };
      const info = tx.objectStore("info").getAll();
      const rows = tables.map((name) => [name, tx.objectStore(name).getAll()] as const);
      tx.oncomplete = () => {
        if (!info.result.length) return resolve(local);
        try {
          const data = Object.fromEntries(rows.map(([name, req]) => [name, req.result]));
          local.library = indexLibrary(
            { ...data, format: "xado-cards-v1", info: info.result[0] } as Library,
          );
          resolve(local);
        } catch (error) {
          reject(error);
        }
      };
    };
    tx.onabort = () => reject(tx.error);
  });
}

// Commit the library and its sync checkpoint together, or neither. A response
// that arrives after another window's import or disconnect must not replace it.
export function writeLocal(
  db: IDBDatabase,
  previous: Local,
  library: Index | null,
  link: Link | null,
): Promise<Local> {
  return new Promise((resolve, reject) => {
    const changed = library !== previous.library;
    const tx = db.transaction(changed ? stores : ["sync"], "readwrite");
    const sync = tx.objectStore("sync");
    const read = sync.get("current");
    const stamp = crypto.randomUUID();
    read.onsuccess = () => {
      if (
        (read.result?.stamp ?? "") !== previous.stamp ||
        (library && previous.library && library.data.info.id !== previous.library.data.info.id)
      ) {
        tx.abort();
        return;
      }
      sync.put({ id: "current", stamp, link });
      if (!changed) return;
      const info = tx.objectStore("info");
      info.clear();
      if (library) info.add(library.data.info);
      for (const name of tables) {
        const table = tx.objectStore(name);
        table.clear();
        if (!library) continue;
        for (const row of library.data[name]) table.add(row);
      }
    };
    tx.onabort = () => reject(tx.error ?? new Error("Library changed. Reopen xado and retry."));
    tx.oncomplete = () => resolve({ library, link, stamp });
  });
}
