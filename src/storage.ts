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
  scheduling: Card;
  states: Fit[];
}

const currentFormat = "xado-cards-v7";
export interface Library extends HistoryData {
  format:
    | "xado-cards-v1"
    | "xado-cards-v2"
    | "xado-cards-v3"
    | "xado-cards-v4"
    | "xado-cards-v5"
    | "xado-cards-v6"
    | typeof currentFormat;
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
  cards: Card[];
  notes: Note[];
  decks: Deck[];
  states: Fit[];
}

const baseTables = ["cards", "notes", "decks", "states"] as const;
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

function homeDeck(card: Card, decks: Map<number, Deck>, root: string) {
  const original = decks.get(card.odid);
  return original && (original.name === root || original.name.startsWith(root + "::"))
    ? original.id
    : card.did;
}

function validate(data: Library) {
  const full = data?.format === "xado-cards-v6" || data?.format === currentFormat;
  check(
    (data?.format === "xado-cards-v1" || data?.format === "xado-cards-v2" ||
      data?.format === "xado-cards-v3" || data?.format === "xado-cards-v4" ||
      data?.format === "xado-cards-v5" || full) &&
      typeof data.info?.id === "string" &&
      data.info.id.length > 0,
  );
  check(typeof data.info.profile === "string" && Number.isFinite(Date.parse(data.info.created)));
  check(baseTables.every((name) => Array.isArray(data[name])));
  check(data.cards.length === data.info.count);
  const history = checkHistory(
    full ? data : { touches: [], comparisons: [] },
  );
  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  const decks = new Map(data.decks.map((d) => [d.id, d]));
  const fits = new Map(data.states.map((s) => [s.id, s]));
  check(
    cards.size === data.cards.length && notes.size === data.notes.length &&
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
  const cardIds = new Set(cards.keys());
  function checkCard(c: Card) {
    check(validId(c.id) && decks.has(c.did) && (c.odid === 0 || decks.has(c.odid)));
    check(typeof c.template === "string" && Number.isFinite(c.mod) && Array.isArray(c.reviews));
  }
  for (const state of fits.values()) check(notes.has(state.nid));
  for (const d of decks.values()) {
    check(
      validId(d.id) && typeof d.name === "string" && (d.parentId === null || decks.has(d.parentId)),
    );
    if (full || data.format === "xado-cards-v5") {
      check(checkParameters(d, names, data.info.root, data.format === "xado-cards-v5"));
    }
    const meta = d.metadata;
    if (meta === undefined) continue;
    if (full) check(!meta.tags.some(isAllRec));
    check(data.format !== "xado-cards-v1" && !sources.has(meta.id));
    checkCard(meta.scheduling);
    check(meta.scheduling.nid === meta.id && !cardIds.has(meta.scheduling.id));
    check(homeDeck(meta.scheduling, decks, data.info.root) === d.id);
    cardIds.add(meta.scheduling.id);
    sources.set(meta.id, meta);
    folderSources.set(meta.id, d);
    check(Array.isArray(meta.states));
    for (const state of meta.states) {
      check(state.nid === meta.id && !fits.has(state.id));
      fits.set(state.id, state);
    }
  }
  check(cardIds.size > 0 || (full && data.decks.some((d) => d.name === data.info.root)));
  for (const c of cards.values()) {
    checkCard(c);
    check(notes.has(c.nid));
    check(data.format === "xado-cards-v1" || !isRep(notes.get(c.nid)!));
  }
  for (const n of sources.values()) {
    check(validId(n.id) && typeof n.title === "string" && typeof n.typeName === "string");
    check(n.body === undefined || typeof n.body === "string");
    check(Array.isArray(n.tags) && n.tags.every((t) => typeof t === "string"));
    if (data.format !== "xado-cards-v1" && data.format !== "xado-cards-v2") {
      check(typeof n.recurring === "boolean" && !n.tags.some(isRecTag));
    }
    if (
      data.format === "xado-cards-v4" || data.format === "xado-cards-v5" || full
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
  return { cards, notes, decks, fits, sources, folderSources, ...history, data };
}

export type Index = ReturnType<typeof indexLibrary>;

export function indexLibrary(data: Library) {
  const original = validate(data);
  const index = data.format === currentFormat ? original : validate(upgradeLibrary(original));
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
    decayShapes: decayShapes(layouts.get("Priority"), tree, index.notes, index.decks, index.fits),
  };
}

// Older on-device and synced copies still upgrade automatically. A file
// restore must include both history tables so a card-only file cannot erase them.
export function readBackup(text: string): Index {
  const data = JSON.parse(text);
  if (data?.format !== currentFormat && data?.format !== "xado-cards-v6") {
    throw new Error("Expected a complete xado backup.");
  }
  return indexLibrary(data);
}

function upgradeLibrary(original: ReturnType<typeof validate>): Library {
  if (original.data.format === "xado-cards-v6") return { ...original.data, format: currentFormat };
  const previous = original.data.format === "xado-cards-v1"
    ? moveRepresentatives(original)
    : original.data;
  const names = Object.keys(previous.info.fields);
  const fields = naTags(names);
  const upgrade = <T extends Note>(note: T) =>
    previous.format === "xado-cards-v4" || previous.format === "xado-cards-v5"
      ? note
      : upgradeMetadata(note, fields, previous.format === "xado-cards-v2");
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
        previous.format === "xado-cards-v5",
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
  const cards: Card[] = [];
  for (const card of data.cards) {
    const note = original.notes.get(card.nid)!;
    if (!isRep(note)) {
      cards.push(card);
      continue;
    }
    const deck = homeDeck(card, original.decks, data.info.root);
    if (metadata.has(deck) || moved.has(note.id)) {
      throw new RepError(
        "Ambiguous REP cards. Check that each folder has at most one REP and that no REP is shared across folders. Your data is unchanged.",
      );
    }
    const states = byNote.get(note.id) ?? [];
    states.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    metadata.set(deck, { ...note, scheduling: card, states });
    moved.add(note.id);
  }
  return {
    ...data,
    format: "xado-cards-v2",
    info: { ...data.info, count: cards.length },
    decks: data.decks.map((deck) =>
      metadata.has(deck.id) ? { ...deck, metadata: metadata.get(deck.id)! } : deck
    ),
    cards,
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

export function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("xado-cards", 8);
    req.onupgradeneeded = () => {
      // Keep existing stores. The first read validates and upgrades old data.
      // This version prevents an older tab from reopening the converted database.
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
          const { format = "xado-cards-v1", ...details } = info.result[0];
          const library = indexLibrary({ ...data, format, info: details } as Library);
          if (format !== library.data.format) {
            const link = local.link && { ...local.link, upgrade: true };
            resolve(writeLocal(db, local, library, link));
          } else {
            resolve({ ...local, library });
          }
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
