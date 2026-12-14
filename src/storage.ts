import { checkParameters, decayShapes, parameterLayout } from "./parameters.ts";
import type { Parameters } from "./parameters.ts";
import { checkHistory } from "./history.ts";
import type { HistoryData } from "./history.ts";
import { checkSettings } from "./rules.ts";
import type { Historical, Lockout, Settings } from "./rules.ts";
import { buildTree } from "./tree.ts";

export interface Schedule {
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
  metadata?: FolderMetadata;
  parameters: Parameters;
}
export interface Rating {
  source: number | null;
  atExport: number | null;
  // No source already means N/A. An inherited value can also be N/A locally.
  localNA?: true;
}

export interface Note {
  id: number;
  // The first schedule sets the active folder and suspension. Older Anki
  // notes may have additional templates with their own review histories.
  schedules: Schedule[];
  title: string;
  body?: string;
  typeName: string;
  fields: Record<string, string>;
  tags: string[];
  recurring: boolean;
  live?: boolean;
  touches: number[];
  ratings: Record<string, Rating>;
}
export interface Fit {
  id: string;
  nid: number;
  field: string;
  state: {
    deck?: string;
    shared_freshness_tournament?: string;
    covariance_by_parameter?: Record<string, Record<string, number>>;
    baseline_mean: number;
    freshness_independent: boolean;
    decay_weights_mean?: number[];
    decay_timescales_days?: number[];
    last_rated: string | null;
  };
}

// The original note ID remains the source for inherited scores. Scheduling
// history belongs to the folder and is never indexed as a selectable card.
export interface FolderMetadata extends Note {
  states: Fit[];
}

export const currentFormat = "xado-cards-v9";
export interface Library extends HistoryData {
  format: typeof currentFormat;
  info: {
    id: string;
    profile: string;
    created: string;
    count: number;
    root: string;
    fields: Record<
      string,
      { question?: string; selected_is_lower?: boolean; time_dependent?: boolean }
    >;
    settings?: Settings;
    ratingsPerRound?: number;
    theme?: "light" | "dark";
    lockouts?: Lockout[];
    retired?: Historical[];
    models?: Record<string, { draw: number; loss: number; count: number; at: number }>;
  };
  notes: Note[];
  decks: Deck[];
  states: Fit[];
}

const tables = ["notes", "decks", "states", "touches", "comparisons"] as const;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid or incomplete xado backup.");
}

function validId(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
}

function checkLockouts(entries: Lockout[]) {
  check(
    Array.isArray(entries) &&
      entries.every((x) => ["note", "deck"].includes(x.kind) && validId(x.id) && validId(x.until)),
  );
}

// Temporary v8 conversion. Never change the input rows before the entire
// library has been converted, validated and committed in one transaction.
type PreviousLibrary = Omit<Library, "format"> & { format: "xado-cards-v8" };
export class MigrationError extends Error {}

function migrateLockouts(data: PreviousLibrary): Library {
  const now = Date.now();
  const locks = new Map<string, Lockout>();
  function keep(entry: Lockout) {
    const key = entry.kind + "/" + entry.id;
    if (entry.until > now && entry.until > (locks.get(key)?.until ?? 0)) locks.set(key, entry);
  }
  if (data.info.lockouts !== undefined) {
    checkLockouts(data.info.lockouts);
    for (const entry of data.info.lockouts) keep(entry);
  }
  function convert<T extends Note>(note: T, kind: Lockout["kind"], id: number): T {
    if (!Object.hasOwn(note.fields, "ShowAfter")) return note;
    const { ShowAfter, ...fields } = note.fields;
    const value = ShowAfter.trim();
    if (value) {
      // Date-only values used local midnight. Explicit offsets remain absolute.
      const day = value.slice(0, 10);
      const until = Date.parse(value.length === 10 ? day + "T00:00:00" : value.replace(" ", "T"));
      if (
        !/^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(
          value,
        ) ||
        !Number.isFinite(until) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day
      ) {
        throw new MigrationError(
          "Invalid ShowAfter date for " + kind + " " + id + ". Your local data is unchanged.",
        );
      }
      keep({ kind, id, until });
    }
    return { ...note, fields };
  }
  const notes = data.notes.map((note) => convert(note, "note", note.id));
  const decks = data.decks.map((deck) =>
    deck.metadata ? { ...deck, metadata: convert(deck.metadata, "deck", deck.id) } : deck
  );
  const info = { ...data.info };
  if (locks.size || info.lockouts) {
    info.lockouts = [...locks.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id - b.id);
  }
  return { ...data, format: currentFormat, info, notes, decks };
}

function homeDeck(schedule: Schedule, decks: Map<number, Deck>, root: string) {
  const original = decks.get(schedule.odid);
  return original && (original.name === root || original.name.startsWith(root + "::"))
    ? original.id
    : schedule.did;
}

// Existing libraries can still carry the old tag. Normalize cards on all
// read paths (local, backup and sync) without changing the original snapshot.
function normalizeLive(data: Library): Library {
  let notes: Note[] | undefined;
  for (const [i, note] of data.notes.entries()) {
    check(note.live === undefined || typeof note.live === "boolean");
    check(Array.isArray(note.tags));
    const tagged = note.tags.some((tag) => tag.toLowerCase() === "live");
    if (!tagged && note.live !== undefined) continue;
    notes ??= data.notes.slice();
    notes[i] = {
      ...note,
      live: note.live ?? tagged,
      tags: tagged ? note.tags.filter((tag) => !/^live$/i.test(tag)) : note.tags,
    };
  }
  return notes ? { ...data, notes } : data;
}

function validate(data: Library) {
  if (data?.format !== currentFormat) {
    throw new Error(`Expected a complete xado backup in ${currentFormat} format.`);
  }
  check(!("cards" in data));
  check(typeof data.info?.id === "string" && data.info.id.length > 0);
  check(typeof data.info.profile === "string" && Number.isFinite(Date.parse(data.info.created)));
  check(tables.every((name) => Array.isArray(data[name])));
  check(data.notes.length === data.info.count);
  data = normalizeLive(data);
  const history = checkHistory(data);
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  const decks = new Map(data.decks.map((d) => [d.id, d]));
  const fits = new Map(data.states.map((s) => [s.id, s]));
  check(
    notes.size === data.notes.length &&
      decks.size === data.decks.length && fits.size === data.states.length,
  );
  const names = Object.keys(data.info.fields);
  const naFields = new Set(names.map((name) => "na::" + name.toLowerCase()));
  check(names.length > 0);
  if (data.info.settings !== undefined) checkSettings(data.info.settings, names);
  check(data.info.theme === undefined || data.info.theme === "light" || data.info.theme === "dark");
  const { ratingsPerRound } = data.info;
  if (
    ratingsPerRound !== undefined && (!Number.isSafeInteger(ratingsPerRound) || ratingsPerRound < 1)
  ) {
    throw new Error("Ratings per round must be a whole number of at least 1.");
  }
  if (data.info.models !== undefined) {
    check(
      data.info.models && typeof data.info.models === "object" && !Array.isArray(data.info.models),
    );
    for (const [field, model] of Object.entries(data.info.models)) {
      check(
        names.includes(field) && validId(model.at) && Number.isFinite(model.draw) &&
          Number.isFinite(model.loss) && Number.isSafeInteger(model.count) && model.count >= 0,
      );
    }
  }
  if (data.info.lockouts !== undefined) checkLockouts(data.info.lockouts);
  if (data.info.retired !== undefined) {
    checkSettings({ rules: [], presets: [], homes: [], historical: data.info.retired }, names);
  }
  const sources = new Map(notes);
  const folderSources = new Map<number, Deck>();
  for (const state of fits.values()) check(notes.has(state.nid));
  for (const d of decks.values()) {
    check(
      validId(d.id) && typeof d.name === "string" && (d.parentId === null || decks.has(d.parentId)),
    );
    check(checkParameters(d, names, data.info.root));
    const meta = d.metadata;
    if (meta === undefined) continue;
    check(!sources.has(meta.id));
    check(
      meta.schedules.length === 1 && homeDeck(meta.schedules[0], decks, data.info.root) === d.id,
    );
    sources.set(meta.id, meta);
    folderSources.set(meta.id, d);
    check(Array.isArray(meta.states));
    for (const state of meta.states) {
      check(state.nid === meta.id && !fits.has(state.id));
      fits.set(state.id, state);
    }
  }
  check(sources.size > 0 || data.decks.some((d) => d.name === data.info.root));
  for (const n of sources.values()) {
    check(!("scheduling" in n) && Array.isArray(n.schedules) && n.schedules.length > 0);
    for (const s of n.schedules) {
      check(
        !("id" in s) && !("nid" in s) && decks.has(s.did) && (s.odid === 0 || decks.has(s.odid)),
      );
      check(typeof s.template === "string" && Number.isFinite(s.mod) && Array.isArray(s.reviews));
      check(s.reviews.every((review) => validId(review.id) && !("cid" in review)));
    }
    check(validId(n.id) && typeof n.title === "string" && typeof n.typeName === "string");
    check(n.body === undefined || typeof n.body === "string");
    check(Array.isArray(n.tags) && n.tags.every((t) => typeof t === "string"));
    check(typeof n.recurring === "boolean");
    const folder = folderSources.has(n.id);
    for (const tag of n.tags) {
      const key = tag.toLowerCase();
      check(key !== "rec" && !naFields.has(key));
      check(folder ? key !== "allrec" && key !== "allrec::priority" : key !== "rep");
    }
    check(!Object.hasOwn(n.fields, "ShowAfter"));
    check(
      Object.values(n.fields).every((v) => typeof v === "string") &&
        typeof n.fields.Title === "string",
    );
    check(Array.isArray(n.touches) && n.touches.every(validId));
    check(names.length === Object.keys(n.ratings).length);
    for (const field of names) {
      const rating = n.ratings[field];
      check(rating.source === null || sources.has(rating.source));
      check(rating.localNA === undefined || (rating.localNA === true && rating.source !== null));
      check(
        rating.atExport === null ||
          (Number.isFinite(rating.atExport) && fits.has(field + "/" + rating.source)),
      );
    }
  }
  for (const fit of fits.values()) {
    const s = fit.state;
    check(
      sources.has(fit.nid) && names.includes(fit.field) && fit.id === fit.field + "/" + fit.nid,
    );
    check(Number.isFinite(s.baseline_mean) && typeof s.freshness_independent === "boolean");
    if (!s.freshness_independent) {
      check(s.decay_weights_mean?.length === 5 && s.decay_weights_mean.every(Number.isFinite));
      check(
        s.decay_timescales_days?.length === 5 &&
          s.decay_timescales_days.every((v) => Number.isFinite(v) && v > 0),
      );
    }
  }
  return { notes, decks, fits, sources, folderSources, ...history, data };
}

export type Index = ReturnType<typeof indexLibrary>;

export function indexLibrary(data: Library | PreviousLibrary) {
  const index = validate(data?.format === "xado-cards-v8" ? migrateLockouts(data) : data);
  const tree = buildTree(index);
  const layouts = new Map(
    Object.keys(index.data.info.fields).map(
      (field) => [field, parameterLayout(tree.root, index.decks, field)],
    ),
  );
  return {
    ...index,
    tree,
    layouts,
    decayShapes: decayShapes(layouts.get("Priority"), tree, index.decks, index.fits),
  };
}

export function readBackup(text: string): Index {
  return indexLibrary(JSON.parse(text));
}

export function updateParameters(library: Index, id: number, parameters: Parameters): Index {
  const deck = library.decks.get(id);
  if (!deck || deck.name === library.data.info.root) {
    throw new Error("Cannot change the root tournament.");
  }
  return indexLibrary({
    ...library.data,
    decks: library.data.decks.map((d) => d.id === id ? { ...d, parameters } : d),
  });
}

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
  // A format-only upload can yield to a newer server copy without a conflict.
  upgrade?: boolean;
  checked: number;
}

export interface Local {
  library: Index | null;
  link: Link | null;
  stamp: string;
  // Diff against the actual rows on disk on the first save after conversion.
  storedData?: Library | PreviousLibrary;
}

const stores = ["sync", "info", ...tables];

export function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("xado-cards", 9);
    req.onupgradeneeded = (event) => {
      // Only initialise new installations. Leave unsupported databases untouched.
      if (event.oldVersion !== 0) {
        req.transaction!.abort();
        reject(new DOMException("Unsupported xado database version.", "VersionError"));
        return;
      }
      for (const name of stores) req.result.createObjectStore(name, { keyPath: "id" });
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
          const records = Object.fromEntries(rows.map(([name, req]) => [name, req.result]));
          const { format, ...details } = info.result[0];
          const data = { ...records, format, info: details } as Library | PreviousLibrary;
          local.library = indexLibrary(data);
          if (local.library.data !== data) local.storedData = data;
          if (format !== currentFormat) {
            const link = local.link && { ...local.link, upgrade: true };
            resolve(writeLocal(db, local, local.library, link));
          } else resolve(local);
        } catch (error) {
          reject(error);
        }
      };
    };
    tx.onabort = () => reject(tx.error);
  });
}

// Commit the library and its sync checkpoint together, or neither. A response
// that arrives after another window's restore or disconnect must not replace it.
export function writeLocal(
  db: IDBDatabase,
  previous: Local,
  library: Index | null,
  link: Link | null,
): Promise<Local> {
  return new Promise((resolve, reject) => {
    const changed = library !== previous.library || !!previous.storedData;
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
      // All editor operations replace immutable records. Diff by ID to avoid
      // rewriting thousands of history rows for a single touch or answer.
      const before = previous.storedData ?? previous.library?.data;
      const info = tx.objectStore("info");
      if (!library || library.data.info !== before?.info) {
        info.clear();
        if (library) info.add({ ...library.data.info, format: library.data.format });
      }
      for (const name of tables) {
        const oldRows = before?.[name];
        if (library && library.data[name] === oldRows) continue;
        const table = tx.objectStore(name);
        if (!library || !oldRows) {
          table.clear();
          if (library) { for (const row of library.data[name]) table.add(row); }
          continue;
        }
        const previousRows = new Map<string | number, unknown>(
          oldRows.map((row) => [row.id, row]),
        );
        for (const row of library.data[name]) {
          if (previousRows.get(row.id) !== row) table.put(row);
          previousRows.delete(row.id);
        }
        for (const id of previousRows.keys()) table.delete(id);
      }
    };
    tx.onabort = () => reject(tx.error ?? new Error("Library changed. Reopen xado and retry."));
    tx.oncomplete = () => resolve({ library, link, stamp });
  });
}
