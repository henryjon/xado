import {
  checkParameters,
  decayShapes,
  initialParameters,
  isAllRec,
  parameterLayout,
} from "./parameters.ts";
import type { Parameters } from "./parameters.ts";
import { checkHistory, initialTouches } from "./history.ts";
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
  parameters?: Parameters;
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

const currentFormat = "xado-cards-v8";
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
    lockouts?: Lockout[];
    retired?: Historical[];
    models?: Record<string, { draw: number; loss: number; count: number; at: number }>;
  };
  notes: Note[];
  decks: Deck[];
  states: Fit[];
}

// Only old imports and backups have a separate table for Anki scheduling.
interface LegacySchedule extends Schedule {
  id: number;
  nid: number;
  reviews: { id: number; cid?: number }[];
}
type LegacyNote = Omit<Note, "schedules">;
interface LegacyLibrary extends Omit<Library, "format" | "notes" | "decks"> {
  format: `xado-cards-v${1 | 2 | 3 | 4 | 5 | 6 | 7}`;
  cards: LegacySchedule[];
  notes: LegacyNote[];
  decks: (Omit<Deck, "metadata"> & {
    metadata?: LegacyNote & { scheduling: LegacySchedule; states: Fit[] };
  })[];
}

const baseTables = ["notes", "decks", "states"] as const;
const tables = [...baseTables, "touches", "comparisons"] as const;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid or incomplete xado backup.");
}

function validId(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
}

export class RepError extends Error {}

function isRep(note: Note) {
  return note.tags.some((tag) => tag.toLowerCase() === "rep");
}

// Tags such as rec::Priority and allrec::Priority configure ratings separately.
function isRecTag(tag: string) {
  return tag.toLowerCase() === "rec";
}

function naTags(fields: string[]) {
  return new Map(fields.map((field) => ["na::" + field.toLowerCase(), field]));
}

// Only consume exact tags for configured fields. An ancestor can supply a
// score even when this folder does not participate in that field itself.
function upgradeMetadata<T extends Note>(
  note: T,
  fields: Map<string, string>,
  readRecurringTag: boolean,
): T {
  const recurring = readRecurringTag ? note.tags.some(isRecTag) : note.recurring;
  const ratings = { ...note.ratings };
  const tags: string[] = [];
  for (const tag of note.tags) {
    if (isRecTag(tag)) continue;
    const field = fields.get(tag.toLowerCase());
    if (field === undefined) {
      tags.push(tag);
    } else if (ratings[field].source !== null) {
      ratings[field] = { ...ratings[field], localNA: true };
    }
  }
  return { ...note, tags, recurring, ratings };
}

function homeDeck(schedule: Schedule, decks: Map<number, Deck>, root: string) {
  const original = decks.get(schedule.odid);
  return original && (original.name === root || original.name.startsWith(root + "::"))
    ? original.id
    : schedule.did;
}

function validate(
  data: Library,
  format: Library["format"] | LegacyLibrary["format"] = data.format,
) {
  const full = format === "xado-cards-v6" || format === "xado-cards-v7" || format === currentFormat;
  check(data.format === currentFormat && !("cards" in data));
  check(typeof data.info?.id === "string" && data.info.id.length > 0);
  check(typeof data.info.profile === "string" && Number.isFinite(Date.parse(data.info.created)));
  check(baseTables.every((name) => Array.isArray(data[name])));
  check(data.notes.length === data.info.count);
  const history = checkHistory(
    full ? data : { touches: [], comparisons: [] },
  );
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  const decks = new Map(data.decks.map((d) => [d.id, d]));
  const fits = new Map(data.states.map((s) => [s.id, s]));
  check(
    notes.size === data.notes.length &&
      decks.size === data.decks.length && fits.size === data.states.length,
  );
  const names = Object.keys(data.info.fields);
  const naFields = naTags(names);
  check(names.length > 0);
  if (data.info.settings !== undefined) checkSettings(data.info.settings, names);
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
  if (data.info.lockouts !== undefined) {
    check(
      Array.isArray(data.info.lockouts) &&
        data.info.lockouts.every((x) =>
          ["note", "deck"].includes(x.kind) && validId(x.id) && validId(x.until)
        ),
    );
  }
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
    if (full || format === "xado-cards-v5") {
      check(checkParameters(d, names, data.info.root, format === "xado-cards-v5"));
    }
    const meta = d.metadata;
    if (meta === undefined) continue;
    if (full) check(!meta.tags.some(isAllRec));
    check(format !== "xado-cards-v1" && !sources.has(meta.id));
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
  check(sources.size > 0 || (full && data.decks.some((d) => d.name === data.info.root)));
  for (const n of sources.values()) {
    check(format === "xado-cards-v1" || folderSources.has(n.id) || !isRep(n));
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
    if (format !== "xado-cards-v1" && format !== "xado-cards-v2") {
      check(typeof n.recurring === "boolean" && !n.tags.some(isRecTag));
    }
    if (
      format === "xado-cards-v4" || format === "xado-cards-v5" || full
    ) {
      check(!n.tags.some((tag) => naFields.has(tag.toLowerCase())));
    }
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

export function indexLibrary(data: Library | LegacyLibrary) {
  const index = validate(data.format === currentFormat ? data : upgradeLibrary(data));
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

// Older on-device and synced copies still upgrade automatically. A file
// restore must include both history tables so a card-only file cannot erase them.
export function readBackup(text: string): Index {
  const data = JSON.parse(text);
  if (
    data?.format !== currentFormat && data?.format !== "xado-cards-v7" &&
    data?.format !== "xado-cards-v6"
  ) {
    throw new Error("Expected a complete xado backup.");
  }
  return indexLibrary(data);
}

function upgradeLibrary(legacy: LegacyLibrary): Library {
  const { format, cards, notes, decks, ...rest } = legacy;
  check(
    /^xado-cards-v[1-7]$/.test(format) && Array.isArray(cards) && cards.length === rest.info.count,
  );
  const seen = new Set<number>();
  function schedule(row: LegacySchedule, noteId: number): Schedule {
    const { id, nid, reviews, ...fields } = row;
    check(validId(id) && !seen.has(id) && nid === noteId);
    seen.add(id);
    return {
      ...fields,
      reviews: reviews.map(({ cid: _cid, ...event }) => event),
    };
  }
  const byNote = new Map(notes.map((n) => [n.id, [] as Schedule[]]));
  for (const row of cards) {
    const group = byNote.get(row.nid);
    check(group);
    group.push(schedule(row, row.nid));
  }
  const data: Library = {
    ...rest,
    format: currentFormat,
    info: { ...rest.info, count: notes.length },
    notes: notes.map((n) => {
      const schedules = byNote.get(n.id)!;
      schedules.sort((a, b) => Number(a.queue === -1) - Number(b.queue === -1));
      return { ...n, schedules };
    }),
    decks: decks.map(({ metadata, ...deck }) => {
      if (!metadata) return deck;
      const { scheduling, ...note } = metadata;
      return { ...deck, metadata: { ...note, schedules: [schedule(scheduling, note.id)] } };
    }),
  };
  if (format === "xado-cards-v6" || format === "xado-cards-v7") return data;
  const original = validate(data, format);
  const previous = format === "xado-cards-v1" ? moveRepresentatives(original) : data;
  const names = Object.keys(previous.info.fields);
  const fields = naTags(names);
  const upgrade = <T extends Note>(note: T) =>
    format === "xado-cards-v4" || format === "xado-cards-v5"
      ? note
      : upgradeMetadata(note, fields, format === "xado-cards-v1" || format === "xado-cards-v2");
  return {
    ...previous,
    format: currentFormat,
    touches: initialTouches(previous),
    comparisons: [],
    notes: previous.notes.map(upgrade),
    decks: previous.decks.map((deck) => {
      const next = deck.metadata ? { ...deck, metadata: upgrade(deck.metadata) } : deck;
      const parameters = initialParameters(
        next,
        names,
        previous.info.root,
        format === "xado-cards-v5",
      );
      if (next.metadata) {
        return {
          ...next,
          parameters,
          metadata: { ...next.metadata, tags: next.metadata.tags.filter((t) => !isAllRec(t)) },
        };
      }
      return { ...next, parameters };
    }),
  };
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

// Validate before moving anything so a failed migration cannot partially
// delete a representative or its fitted history.
function moveRepresentatives(original: ReturnType<typeof validate>): Library {
  const { data } = original;
  const metadata = new Map<number, FolderMetadata>();
  const moved = new Set<number>();
  const byNote = new Map<number, Fit[]>();
  for (const fit of data.states) {
    const group = byNote.get(fit.nid) ?? [];
    group.push(fit);
    byNote.set(fit.nid, group);
  }
  for (const note of data.notes) {
    if (!isRep(note)) continue;
    const deck = homeDeck(note.schedules[0], original.decks, data.info.root);
    if (metadata.has(deck) || note.schedules.length !== 1) {
      throw new RepError(
        "Ambiguous REP cards. Check that each folder has at most one REP and that no REP is shared across folders. Your data is unchanged.",
      );
    }
    const states = byNote.get(note.id) ?? [];
    states.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    metadata.set(deck, { ...note, states });
    moved.add(note.id);
  }
  return {
    ...data,
    info: { ...data.info, count: data.notes.length - moved.size },
    decks: data.decks.map((deck) =>
      metadata.has(deck.id) ? { ...deck, metadata: metadata.get(deck.id)! } : deck
    ),
    notes: data.notes.filter((note) => !moved.has(note.id)),
    states: data.states.filter((state) => !moved.has(state.nid)),
  };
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
  // A format upgrade must yield to newer remote data, unlike an offline edit.
  upgrade?: boolean;
  checked: number;
}

export interface Local {
  library: Index | null;
  link: Link | null;
  stamp: string;
}

const stores = ["sync", "info", ...tables];

// Run the conversion inside the version-change transaction. A failed validation
// or write rolls back the data, schema and sync checkpoint together.
function migrateLocal(db: IDBDatabase, tx: IDBTransaction, fail: (error: unknown) => void) {
  const info = tx.objectStore("info").getAll();
  const rows = ["cards", ...tables].map((name) => [name, tx.objectStore(name).getAll()] as const);
  const sync = tx.objectStore("sync");
  // IndexedDB executes these requests in order. The final callback can still
  // issue writes and schema changes before the upgrade transaction commits.
  const read = sync.get("current");
  read.onsuccess = () => {
    try {
      if (info.result.length) {
        check(info.result.length === 1);
        const { format = "xado-cards-v1", ...details } = info.result[0];
        const records = Object.fromEntries(rows.map(([name, req]) => [name, req.result]));
        const { data } = indexLibrary({ ...records, format, info: details } as LegacyLibrary);
        tx.objectStore("info").put({ ...data.info, format: data.format });
        for (const name of tables) {
          if (data[name] === records[name]) continue;
          const table = tx.objectStore(name);
          table.clear();
          for (const row of data[name]) table.add(row);
        }
        const link = read.result?.link;
        sync.put({
          id: "current",
          stamp: crypto.randomUUID(),
          link: link ? { ...link, upgrade: true } : null,
        });
      } else {
        check(rows.every(([, req]) => req.result.length === 0));
      }
      db.deleteObjectStore("cards");
    } catch (error) {
      fail(error);
      tx.abort();
    }
  };
}

export function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("xado-cards", 9);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of stores) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" });
      }
      if (db.objectStoreNames.contains("cards")) migrateLocal(db, req.transaction!, reject);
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
          const { format, ...details } = info.result[0];
          check(format === currentFormat);
          const library = indexLibrary({ ...data, format, info: details } as Library);
          resolve({ ...local, library });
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
      // All editor operations replace immutable records. Diff by ID to avoid
      // rewriting thousands of history rows for a single touch or answer.
      const before = previous.library?.data;
      const info = tx.objectStore("info");
      if (
        !library || library.data.info !== before?.info || library.data.format !== before?.format
      ) {
        info.clear();
        if (library) info.add({ ...library.data.info, format: library.data.format });
      }
      for (const name of tables) {
        if (library && before && library.data[name] === before[name]) continue;
        const table = tx.objectStore(name);
        if (!library || !before) {
          table.clear();
          if (library) { for (const row of library.data[name]) table.add(row); }
          continue;
        }
        const previousRows = new Map<string | number, unknown>(
          before[name].map((row) => [row.id, row]),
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
