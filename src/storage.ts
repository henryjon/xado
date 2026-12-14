import { checkParameters, decayShapes, parameterLayout } from "./parameters.ts";
import type { Parameters } from "./parameters.ts";
import { checkHistory } from "./history.ts";
import type { HistoryData } from "./history.ts";
import { checkSettings } from "./rules.ts";
import type { Historical, Lockout, Settings } from "./rules.ts";
import { buildTree } from "./tree.ts";

export interface Schedule {
  folderId: number;
  originalFolderId: number;
  template: string;
  mod: number;
  reviews: { id: number }[];
}
export interface Folder {
  id: number;
  name: string;
  parentId: number | null;
  metadata?: FolderMetadata;
  parameters: Parameters;
}
export interface Rating {
  source: number | null;
  atExport: number | null;
}

export interface Note {
  id: number;
  // The first schedule sets the active folder.
  schedules: Schedule[];
  title: string;
  body?: string;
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
    folder?: string;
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

export const currentFormat = "xado-cards-v10";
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
  folders: Folder[];
  states: Fit[];
}

const tables = ["notes", "folders", "states", "touches", "comparisons"] as const;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid or incomplete xado backup.");
}

function validId(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
}

function checkLockouts(entries: Lockout[]) {
  check(
    Array.isArray(entries) &&
      entries.every((x) =>
        ["note", "folder"].includes(x.kind) && validId(x.id) && validId(x.until)
      ),
  );
}

function homeFolder(schedule: Schedule, folders: Map<number, Folder>, root: string) {
  const original = folders.get(schedule.originalFolderId);
  return original && (original.name === root || original.name.startsWith(root + "::"))
    ? original.id
    : schedule.folderId;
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
  const history = checkHistory(data);
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  const folders = new Map(data.folders.map((d) => [d.id, d]));
  const fits = new Map(data.states.map((s) => [s.id, s]));
  check(
    notes.size === data.notes.length &&
      folders.size === data.folders.length && fits.size === data.states.length,
  );
  const names = Object.keys(data.info.fields);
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
  const folderSources = new Map<number, Folder>();
  for (const state of fits.values()) check(notes.has(state.nid));
  for (const d of folders.values()) {
    check(
      validId(d.id) && typeof d.name === "string" &&
        (d.parentId === null || folders.has(d.parentId)),
    );
    check(checkParameters(d, names, data.info.root));
    const meta = d.metadata;
    if (meta === undefined) continue;
    check(!sources.has(meta.id));
    check(
      meta.schedules.length === 1 &&
        homeFolder(meta.schedules[0], folders, data.info.root) === d.id,
    );
    sources.set(meta.id, meta);
    folderSources.set(meta.id, d);
    check(Array.isArray(meta.states));
    for (const state of meta.states) {
      check(state.nid === meta.id && !fits.has(state.id));
      fits.set(state.id, state);
    }
  }
  check(sources.size > 0 || data.folders.some((d) => d.name === data.info.root));
  for (const n of sources.values()) {
    check(!("scheduling" in n) && Array.isArray(n.schedules) && n.schedules.length > 0);
    for (const s of n.schedules) {
      check(!("id" in s) && !("nid" in s) && !("queue" in s));
      check(
        folders.has(s.folderId) && (s.originalFolderId === 0 || folders.has(s.originalFolderId)),
      );
      check(typeof s.template === "string" && Number.isFinite(s.mod) && Array.isArray(s.reviews));
      check(s.reviews.every((review) => validId(review.id) && !("cid" in review)));
    }
    check(validId(n.id) && typeof n.title === "string");
    check(n.body === undefined || typeof n.body === "string");
    check(Array.isArray(n.tags) && n.tags.every((t) => typeof t === "string"));
    check(typeof n.recurring === "boolean");
    check(typeof n.live === "boolean" || (folderSources.has(n.id) && n.live === undefined));
    check(
      Object.values(n.fields).every((v) => typeof v === "string") &&
        typeof n.fields.Title === "string",
    );
    check(Array.isArray(n.touches) && n.touches.every(validId));
    check(names.length === Object.keys(n.ratings).length);
    for (const field of names) {
      const rating = n.ratings[field];
      check(rating.source === null || sources.has(rating.source));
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
  return { notes, folders, fits, sources, folderSources, ...history, data };
}

export type Index = ReturnType<typeof indexLibrary>;

export function indexLibrary(data: Library) {
  const index = validate(data);
  const tree = buildTree(index);
  const layouts = new Map(
    Object.keys(index.data.info.fields).map(
      (field) => [field, parameterLayout(tree.root, index.folders, field)],
    ),
  );
  return {
    ...index,
    tree,
    layouts,
    decayShapes: decayShapes(layouts.get("Priority"), tree, index.folders, index.fits),
  };
}

// Temporary cleanup on open, restore and download. Only remove keys on their
// original records. User fields and individual review entries can share names.
export function removeObsoleteFields(index: Index): Index {
  const noteKeys = ["sfld", "mid", "guid", "csum", "mod", "flags", "data", "usn"];
  const scheduleKeys = [
    "data",
    "due",
    "factor",
    "lapses",
    "usn",
    "flags",
    "type",
    "reps",
    "left",
    "odue",
    "ord",
    "ivl",
  ];
  function without<T extends object>(row: T, keys: string[]): T {
    if (!keys.some((key) => Object.hasOwn(row, key))) return row;
    const copy = { ...row };
    for (const key of keys) Reflect.deleteProperty(copy, key);
    return copy;
  }
  function cleanValues<T extends object>(rows: Record<string, T>, key: string) {
    if (!Object.values(rows).some((row) => Object.hasOwn(row, key))) return rows;
    return Object.fromEntries(
      Object.entries(rows).map(([field, row]) => [field, without(row, [key])]),
    );
  }
  const { data } = index;
  const fields = cleanValues(data.info.fields, "deck");
  const info = fields === data.info.fields ? data.info : { ...data.info, fields };
  let changed = info !== data.info;
  function clean<T extends Note>(note: T): T {
    const row = without(note, noteKeys);
    const ratings = cleanValues(note.ratings, "localNA");
    const schedules = note.schedules.map((s) => without(s, scheduleKeys));
    if (
      row === note && ratings === note.ratings &&
      schedules.every((s, j) => s === note.schedules[j])
    ) return note;
    changed = true;
    return { ...row, schedules, ratings };
  }
  const notes = data.notes.map(clean);
  const folders = data.folders.map((folder) => {
    if (!folder.metadata) return folder;
    const metadata = clean(folder.metadata);
    return metadata === folder.metadata ? folder : { ...folder, metadata };
  });
  return changed ? indexLibrary({ ...data, info, notes, folders }) : index;
}

export function readBackup(text: string): Index {
  return removeObsoleteFields(indexLibrary(JSON.parse(text)));
}

export function updateParameters(library: Index, id: number, parameters: Parameters): Index {
  const folder = library.folders.get(id);
  if (!folder || folder.name === library.data.info.root) {
    throw new Error("Cannot change the root tournament.");
  }
  return indexLibrary({
    ...library.data,
    folders: library.data.folders.map((d) => d.id === id ? { ...d, parameters } : d),
  });
}

// Inherited scores use the source's touches. Untouched items use a seven-day estimate.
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
  // Cleanup alone can yield to newer edits on another device.
  cleanup?: boolean;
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
    const req = indexedDB.open("xado-cards", 10);
    req.onupgradeneeded = (event) => {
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
          local.library = indexLibrary({ ...records, format, info: details } as Library);
          const cleaned = removeObsoleteFields(local.library);
          if (cleaned === local.library) return resolve(local);
          const link = local.link && { ...local.link, cleanup: true };
          resolve(writeLocal(db, local, cleaned, link));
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
