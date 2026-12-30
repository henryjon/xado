import {
  checkParameters,
  decayShapes,
  gapOwner,
  isMint,
  mintOwner,
  modeFor,
  parameterLayout,
} from "./parameters.ts";
import type { Mint, Parameters } from "./parameters.ts";
import { checkHistory } from "./history.ts";
import type { HistoryData } from "./history.ts";
import { checkSettings } from "./rules.ts";
import type { Historical, Lockout, Settings } from "./rules.ts";
import { buildTree, folderKeySeparator } from "./tree.ts";
import { features, labels, mixed, touchAgeDays } from "./model.ts";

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
  mint: Mint;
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
    tournament?: string;
    title?: string;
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
  // An explicit title stays literal even if it happens to match a name or path.
  titleMode?: "name" | "path" | "custom";
}

export const currentFormat = "xado-cards-v11";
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
    contractOptions?: number;
    ratingsPerRound?: number;
    ratingPower?: number;
    variancePerCard?: number;
    comparisonHalfLifeDays?: number;
    scoreEntropy?: number;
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
  return original && (original.name === root || original.name.startsWith(root + folderKeySeparator))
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
  // Discard the retired preference when opening an existing copy.
  if ("ratingLockoutWindowDays" in data.info) {
    const { ratingLockoutWindowDays: _unused, ...info } = data.info;
    data = { ...data, info };
  }
  // Accept copies where a previously live card still carries a saved draw Score.
  // Scores now belong only to touch events.
  if (data.notes.some((n) => "score" in n)) {
    const cards = data.notes.map((note) => {
      if (!("score" in note)) return note;
      const { score, ...card } = note;
      check(card.live && typeof score === "number" && Number.isFinite(score) && score > 0);
      return card;
    });
    data = { ...data, notes: cards };
  }
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  const folders = new Map(data.folders.map((d) => [d.id, d]));
  const fits = new Map(data.states.map((s) => [s.id, s]));
  check(
    notes.size === data.notes.length &&
      folders.size === data.folders.length && fits.size === data.states.length,
  );
  const names = Object.keys(data.info.fields);
  check(names.length > 0 && !names.includes("Mint"));
  check(!data.comparisons.some((c) => c.field === "Mint"));
  if (data.info.settings !== undefined) checkSettings(data.info.settings, names);
  check(data.info.theme === undefined || data.info.theme === "light" || data.info.theme === "dark");
  const {
    contractOptions,
    ratingsPerRound,
    ratingPower,
    variancePerCard,
    comparisonHalfLifeDays,
    scoreEntropy,
  } = data.info;
  if (
    contractOptions !== undefined && (!Number.isSafeInteger(contractOptions) || contractOptions < 1)
  ) {
    throw new Error("Number of options must be a whole number of at least 1.");
  }
  if (
    ratingsPerRound !== undefined && (!Number.isSafeInteger(ratingsPerRound) || ratingsPerRound < 1)
  ) {
    throw new Error("Ratings per round must be a whole number of at least 1.");
  }
  if (ratingPower !== undefined && (!Number.isFinite(ratingPower) || ratingPower < 1)) {
    throw new Error("Rating power p must be at least 1.");
  }
  if (
    variancePerCard !== undefined &&
    (!Number.isFinite(variancePerCard) || variancePerCard < 0)
  ) {
    throw new Error("Variance per card must be zero or a positive number.");
  }
  if (
    comparisonHalfLifeDays !== undefined &&
    (!Number.isFinite(comparisonHalfLifeDays) || comparisonHalfLifeDays <= 0)
  ) {
    throw new Error("Comparison half-life must be a positive number of days.");
  }
  if (scoreEntropy !== undefined && (!Number.isFinite(scoreEntropy) || scoreEntropy < 0)) {
    throw new Error("Baseline entropy must be a number of at least 0 bits.");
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
    check(meta.titleMode === undefined || ["name", "path", "custom"].includes(meta.titleMode));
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
    check(isMint(n.mint));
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

// Older backups, sync and device copies used null for a duration awaiting a
// choice. Normalize only on read, keeping new edits strictly numeric.
function storedLibrary(data: Library) {
  if (data?.format === currentFormat && Array.isArray(data.notes) && Array.isArray(data.folders)) {
    if (data.notes.some((n) => n.mint === null)) {
      data = { ...data, notes: data.notes.map((n) => n.mint === null ? { ...n, mint: 0 } : n) };
    }
    if (data.folders.some((f) => f.metadata?.mint === null)) {
      data = {
        ...data,
        folders: data.folders.map((f) =>
          f.metadata?.mint === null ? { ...f, metadata: { ...f.metadata, mint: 0 } } : f
        ),
      };
    }
  }
  return indexLibrary(data);
}

// Only external copies need the strict record shape check. Custom fields and
// review details can have arbitrary keys, including names used by older apps.
const itemKeys = new Set([
  "id",
  "schedules",
  "title",
  "body",
  "fields",
  "tags",
  "recurring",
  "mint",
  "live",
  "touches",
  "ratings",
]);
const scheduleKeys = new Set(["folderId", "originalFolderId", "template", "mod", "reviews"]);
const fieldKeys = new Set(["question", "selected_is_lower", "time_dependent"]);

export function readLibrary(data: Library): Index {
  const index = storedLibrary(data);
  for (const field of Object.values(data.info.fields)) {
    check(Object.keys(field).every((key) => fieldKeys.has(key)));
  }
  for (const item of index.sources.values()) {
    check(
      Object.keys(item).every((key) =>
        itemKeys.has(key) ||
        ((key === "states" || key === "titleMode") && index.folderSources.has(item.id))
      ),
    );
    for (const s of item.schedules) check(Object.keys(s).every((key) => scheduleKeys.has(key)));
    for (const rating of Object.values(item.ratings)) {
      check(Object.keys(rating).every((key) => key === "source" || key === "atExport"));
    }
  }
  return index;
}

export function readBackup(text: string): Index {
  return readLibrary(JSON.parse(text));
}

export function updateParameters(library: Index, id: number, parameters: Parameters): Index {
  const folder = library.folders.get(id);
  if (!folder || folder.name === library.data.info.root) {
    throw new Error("Cannot change the root tournament.");
  }
  const saved = folder.parameters;
  const mint = mintOwner(library, folder);
  if (mint && mint.id !== id && !!parameters.oneMint !== !!saved.oneMint) {
    throw new Error("Mint is inherited and cannot be changed here.");
  }
  const owner = gapOwner(library, folder);
  if (owner && owner.id !== id && !!parameters.oneGap !== !!saved.oneGap) {
    throw new Error("One gap is inherited and cannot be changed here.");
  }
  for (const field of library.layouts.keys()) {
    if (modeFor(library, folder, field) !== null) continue;
    const changed = field === "Priority"
      ? parameters.branch !== saved.branch
      : parameters.one[field] !== saved.one[field];
    if (changed) throw new Error(field + " is inherited and cannot be changed here.");
  }
  return indexLibrary({
    ...library.data,
    folders: library.data.folders.map((d) => d.id === id ? { ...d, parameters } : d),
  });
}

// Inherited scores use the source's touches. Untouched items use a seven-day estimate.
export function score(fit: Fit, source: Note, now: number): number {
  return meanAtAge(fit.state, touchAgeDays(source.touches[0], now));
}

function meanAtAge(state: Fit["state"], age: number) {
  if (state.freshness_independent) return state.baseline_mean;
  return state.baseline_mean - state.decay_weights_mean!.reduce(
    (sum, weight, i) => sum + weight * Math.exp(-age / state.decay_timescales_days![i]),
    0,
  );
}

// Evaluate a saved fit at one touch age. Project the whole covariance matrix
// onto that rating, including correlations between the baseline and weights.
// Contract only needs the mean and can skip this work for the full library.
export function estimate(fit: Fit, days: number) {
  const state = fit.state;
  const mean = meanAtAge(state, days);
  const cov = state.covariance_by_parameter;
  if (!cov) return { mean, sigma: null };
  const f = features(days, !state.freshness_independent, state.decay_timescales_days);
  const keys = labels.slice(0, f.length);
  const matrix = keys.map((row) => keys.map((col) => cov[row]?.[col]));
  if (!matrix.every((row) => row.every(Number.isFinite))) return { mean, sigma: null };
  const variance = mixed(f, matrix, f);
  return { mean, sigma: Math.sqrt(Math.max(0, variance)) };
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
export const databaseVersion = 11;

interface Recovery {
  version: number;
  stamp: string;
  library: Index;
  link: Link;
}

function openDatabase(
  version?: number,
  recovery?: Recovery,
  blocked?: () => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = version === undefined
      ? indexedDB.open("xado-cards")
      : indexedDB.open("xado-cards", version);
    let mismatch = false;
    req.onblocked = () => blocked?.();
    req.onupgradeneeded = (event) => {
      const tx = req.transaction!;
      const db = req.result;
      if (version === undefined || event.oldVersion !== (recovery?.version ?? 0)) {
        mismatch = true;
        tx.abort();
        return;
      }
      function createStores() {
        for (const name of stores) db.createObjectStore(name, { keyPath: "id" });
      }
      if (!recovery) return createStores();

      // Recheck the checkpoint under the exclusive upgrade transaction.
      // Schema, rows and sync state all commit together or all roll back.
      const read = tx.objectStore("sync").get("current");
      read.onsuccess = () => {
        const { stamp, link } = read.result ?? {};
        if (
          stamp !== recovery.stamp || link?.pending !== false ||
          link.secret !== recovery.link.secret || !(link.revision <= recovery.link.revision)
        ) {
          tx.abort();
          return;
        }
        for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name);
        createStores();
        tx.objectStore("sync").add({
          id: "current",
          stamp: crypto.randomUUID(),
          link: recovery.link,
        });
        writeRows(tx, recovery.library);
      };
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () =>
      reject(
        mismatch
          ? new DOMException("Unsupported xado database version.", "VersionError")
          : req.error,
      );
  });
}

export function openLibrary(recovery?: Recovery, blocked?: () => void) {
  return openDatabase(databaseVersion, recovery, blocked);
}

// Inspect only the sync checkpoint and library identity. Never interpret old
// card records, and never write to a database newer than the running app.
export async function inspectDatabase() {
  const db = await openDatabase();
  const version = db.version;
  try {
    if (
      version >= databaseVersion || !db.objectStoreNames.contains("sync") ||
      !db.objectStoreNames.contains("info")
    ) return { version };
    const tx = db.transaction(["sync", "info"]);
    const current = tx.objectStore("sync").get("current");
    const info = tx.objectStore("info").getAll();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const { stamp, link } = current.result ?? {};
    const identity = info.result.length === 1 ? info.result[0] : undefined;
    return {
      version,
      stamp: stamp as string | undefined,
      link: link as Link | undefined,
      identity: identity && { id: identity.id, profile: identity.profile },
    };
  } finally {
    db.close();
  }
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
          const library = storedLibrary({ ...records, format, info: details } as Library);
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
      if (changed) writeRows(tx, library, previous.library?.data);
    };
    tx.onabort = () => reject(tx.error ?? new Error("Library changed. Reopen xado and retry."));
    tx.oncomplete = () => resolve({ library, link, stamp });
  });
}

// All editor operations replace immutable records. Diff by ID to avoid
// rewriting thousands of history rows for a single touch or answer.
function writeRows(tx: IDBTransaction, library: Index | null, before?: Library) {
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
}
