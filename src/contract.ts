import { score } from "./storage.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { branchMode, type Mint, mintOwner, resolvePriority } from "./parameters.ts";
import { context, qualifiedRule, ruleMatcher } from "./rules.ts";
import { cardFolder, itemTitle } from "./tree.ts";
import type { FolderNode } from "./tree.ts";
import type { Context, Preset } from "./rules.ts";

export type Item = {
  note: Note;
  folder: Folder;
  isFolder: boolean;
  mint: Mint;
  priority: number | undefined;
  needs: string[];
};
export class MissingPriority extends Error {
  constructor(inactive = false) {
    super(
      inactive
        ? "Priority is missing. Make the item active, then open Rate to fit missing parameters."
        : "Priority is missing. Open Rate to fit missing parameters.",
    );
  }
}

type RatedItem = Item & { priority: number };
function rated(item: Item): RatedItem {
  if (item.priority === undefined) throw new MissingPriority();
  return item as RatedItem;
}

type Entry = { item: RatedItem; child?: Table; log: number };
export type Table = { folder: Folder; entries: Entry[] };
export interface Session {
  overrides: Context;
  laptop: boolean;
  nearHome?: boolean;
}
export function baselineEntropy(index: Index) {
  return index.data.info.scoreEntropy ?? 4;
}

export function contractOptions(index: Index) {
  return index.data.info.contractOptions ?? 1;
}

export const defaultPresets: Preset[] = [1.3, 4].map((entropy, i) => ({
  label: i ? "Weak priority" : "Strong priority",
  entropy,
  available: [],
  unavailable: [],
  bounds: [],
}));

export function activeLockouts(index: Index, now = Date.now()) {
  return (index.data.info.lockouts ?? []).filter((entry) => entry.until > now);
}

// The library is immutable between saves. Cache deadlines, never a time-dependent
// boolean, so a long list can be drawn without scanning every lockout per row.
const deadlines = new WeakMap<
  Index,
  { folders: Map<number, number>; notes: Map<number, number>; paused: Set<number> }
>();

function deadline(index: Index, item: Folder | Note, includeLive: boolean) {
  const card = "schedules" in item ? item : undefined;
  if (includeLive && card && index.pendingClaims.has(card.id)) return Infinity;
  if (!index.data.info.lockouts?.length && !index.pendingClaims.size) return 0;
  let times = deadlines.get(index);
  if (!times) {
    const folders = new Map<number, number>(), notes = new Map<number, number>();
    for (const { kind, id, until } of index.data.info.lockouts ?? []) {
      const map = kind === "folder" ? folders : notes;
      map.set(id, Math.max(until, map.get(id) ?? 0));
    }
    // A pending branch pauses draws through that branch. Only the item
    // actually touched has a bounty. Keep timed lockouts separate for Home.
    const paused = new Set<number>();
    for (const nid of index.pendingClaims.keys()) {
      const folder = index.folderSources.get(nid);
      if (folder && branchMode(index, folder)) paused.add(folder.id);
    }
    // Parents precede their children in the tree index.
    for (const folder of index.tree.byId.values()) {
      if (!folder.parent) continue;
      const inherited = folders.get(folder.parent.id);
      if (inherited) folders.set(folder.id, Math.max(inherited, folders.get(folder.id) ?? 0));
      if (paused.has(folder.parent.id)) paused.add(folder.id);
    }
    times = { folders, notes, paused };
    deadlines.set(index, times);
  }
  const representative = card && index.folderSources.get(card.id);
  const folderId = card ? (representative ?? cardFolder(index.tree, card)).id : item.id;
  if (includeLive && times.paused.has(folderId)) return Infinity;
  return Math.max(
    card && !representative ? times.notes.get(card.id) ?? 0 : 0,
    times.folders.get(folderId) ?? 0,
  );
}

export function lockedUntil(index: Index, item: Folder | Note) {
  return deadline(index, item, false);
}

export function inactiveUntil(index: Index, item: Folder | Note) {
  return deadline(index, item, true);
}

// Count each card once, including Live cards only if a timed lockout applies.
export function lockedCardCount(index: Index, now: number) {
  let count = 0;
  for (const note of index.data.notes) {
    if (lockedUntil(index, note) > now) count++;
  }
  return count;
}

export function nextUnlockAt(index: Index, now: number) {
  let next = Infinity;
  for (const { until } of index.data.info.lockouts ?? []) {
    if (until > now && until < next) next = until;
  }
  return next;
}

// A folder can be locked even if it has no metadata or Priority entry.
// Rate may supply its representative note, which has a different ID.
export function lockoutScope(index: Index, item: Note | Folder) {
  const target = "schedules" in item ? index.folderSources.get(item.id) ?? item : item;
  const card = "schedules" in target ? target : undefined;
  const folder = card ? cardFolder(index.tree, card) : index.tree.byId.get(target.id)!;
  const folders = new Set<number>();
  for (let f: FolderNode | null = folder; f; f = f.parent) folders.add(f.id);
  return { card, folder, folders };
}

export function itemLockouts(index: Index, item: Note | Folder, now = Date.now()) {
  const { card, folders } = lockoutScope(index, item);
  return activeLockouts(index, now)
    .filter((l) => l.kind === "note" ? l.id === card?.id : folders.has(l.id))
    .sort((a, b) => b.until - a.until);
}

export function prepare(index: Index, now = Date.now()) {
  const rules = index.data.info.settings?.rules.map((rule) => qualifiedRule(index, rule)) ?? [];
  const items = new Map<number, Item>();
  const inactive = new Set<number>();
  const folders = new Map<number, Item>();
  const rootBranches = new Map<number, Item>();
  function add(folder: Folder, note: Note, isFolder = false, mint = note.mint) {
    const { fit, source } = resolvePriority(index, folder, isFolder ? undefined : note);
    const priority = fit && source ? score(fit, source, now) : undefined;
    const item = {
      folder,
      note,
      isFolder,
      mint,
      priority,
      needs: rules.filter(ruleMatcher(index, folder, isFolder ? undefined : note)).map((r) =>
        r.name
      ),
    };
    items.set(note.id, item);
    if (inactiveUntil(index, note) > now) inactive.add(note.id);
    if (isFolder) folders.set(folder.id, item);
  }
  for (const node of index.tree.byId.values()) {
    const folder = index.folders.get(node.id);
    if (!folder) continue;
    if (node.parent) {
      if (folder.metadata) add(folder, folder.metadata, true);
      // The tree is indexed parent first. Resolve the outermost branch before
      // filtering so locked and Live cards can still be scored on their pages.
      const branch = rootBranches.get(node.parent.id) ??
        (branchMode(index, folder) && folders.get(folder.id));
      if (branch) rootBranches.set(node.id, branch);
    }
    const owner = mintOwner(index, folder);
    const sharedMint = owner ? owner.metadata?.mint ?? 0 : undefined;
    for (const note of node.cards) add(folder, note, false, sharedMint);
  }
  return {
    index,
    items,
    folders,
    rootBranches,
    rules,
    inactive,
    locked: activeLockouts(index, now),
    now,
  };
}
export type Selection = ReturnType<typeof prepare>;

function evaluate(root: Table, beta: number) {
  // Accumulating conditional log probabilities avoids underflow in deep trees.
  let entropy = 0;
  function visit(table: Table, base: number) {
    const entries = table.entries;
    let max = -Infinity;
    for (const e of entries) max = Math.max(max, e.item.priority);
    let total = 0;
    for (const e of entries) {
      e.log = beta * (e.item.priority - max);
      total += Math.exp(e.log);
    }
    const normalizer = Math.log(total);
    for (const e of entries) {
      e.log = base + (e.log - normalizer);
      if (e.child) visit(e.child, e.log);
      else if (Number.isFinite(e.log)) entropy -= Math.exp(e.log) * e.log;
    }
  }
  visit(root, 0);
  return Math.max(0, entropy / Math.LN2);
}

export function fitBeta(root: Table, tables: Table[], target: number) {
  // Leaf entropy can increase if the most likely branch has many descendants.
  const test = (beta: number) => ({ beta, entropy: evaluate(root, beta) });
  const error = (p: ReturnType<typeof test>) => Math.abs(p.entropy - target);
  let best = test(0);
  let min = Infinity, max = 0;
  for (const t of tables) {
    let top = -Infinity;
    for (const { item } of t.entries) top = Math.max(top, item.priority);
    for (const { item } of t.entries) {
      const gap = top - item.priority;
      if (gap > 0) {
        min = Math.min(min, gap);
        max = Math.max(max, gap);
      }
    }
  }
  if (!max || error(best) <= 0.001) return best;
  const points = [best];
  const bound = Math.min(50 / min, Number.MAX_VALUE);
  for (let b = 0.0625 / max;; b *= Math.SQRT2) {
    let high = test(Math.min(b, bound));
    if (error(high) < error(best)) best = high;
    if (error(best) <= 0.001) return test(best.beta);
    let low = points[points.length - 1];
    if ((low.entropy - target) * (high.entropy - target) < 0) {
      for (let i = 0; i < 50; i++) {
        const middle = test((low.beta + high.beta) / 2);
        if (error(middle) < error(best)) best = middle;
        if (error(best) <= 0.001) break;
        if ((low.entropy - target) * (middle.entropy - target) <= 0) high = middle;
        else low = middle;
      }
      return test(best.beta);
    }
    points.push(high);
    if (b >= bound) break;
  }
  const i = points.indexOf(best);
  let a = points[Math.max(0, i - 1)].beta, b = points[Math.min(i + 1, points.length - 1)].beta;
  for (let n = 0; n < 50; n++) {
    const l = test(a + (b - a) / 3), r = test(b - (b - a) / 3);
    if (error(l) < error(best)) best = l;
    if (error(r) < error(best)) best = r;
    if (error(best) <= 0.001) break;
    if (error(l) <= error(r)) b = r.beta;
    else a = l.beta;
  }
  return test(best.beta);
}

export function requirementStates(s: Selection, session: Session, preset?: Preset) {
  return context(
    s.rules,
    preset,
    session.overrides,
    new Date(s.now),
    session.laptop,
    session.nearHome,
  );
}

export function distribution(
  s: Selection,
  preset: Preset,
  session: Session,
  excluded = new Set<number>(),
) {
  const { index, items } = s;
  const states = requirementStates(s, session, preset);
  const bounds = preset.bounds.map((b) => {
    if ("minutes" in b) return { ...b, value: b.minutes };
    const ref = items.get(b.nid);
    if (!ref) {
      throw new Error(
        "Missing Priority reference note " + b.nid +
          ". Update this preset in Settings → Contract → Presets.",
      );
    }
    if (ref.priority === undefined && s.inactive.has(ref.note.id)) {
      // A bad reference affects just this preset, not the other draws.
      throw new Error(
        "This preset needs an inactive item's Priority. Make it active, then open Rate.",
      );
    }
    if (
      ref.priority === undefined && ref.isFolder &&
      !index.priority.tournamentForFolder.has(ref.folder.id)
    ) {
      throw new Error("Choose a preset reference with its own Priority in Settings → Contract.");
    }
    return { ...b, value: rated(ref).priority, title: itemTitle(index, ref.note) };
  });
  function allows(item: Item) {
    if (item.needs.some((n) => states.get(n) === false)) return false;
    const competes = !item.isFolder || index.priority.tournamentForFolder.has(item.folder.id);
    for (const b of bounds) {
      // Mint applies at the card, even when a folder supplies its duration.
      const duration = "minutes" in b;
      if (duration ? item.isFolder : !competes) continue;
      const v = duration ? item.mint : rated(item).priority;
      if (b.op === "<=" ? v > b.value : v < b.value) return false;
    }
    return true;
  }
  return { ...priorityDistribution(s, preset.entropy, allows, excluded), states, bounds };
}

function priorityDistribution(
  s: Selection,
  target: number,
  allows: (item: Item) => boolean = () => true,
  excluded?: ReadonlySet<number>,
) {
  const { index, items, folders, inactive } = s;
  const tables: Table[] = [], leaves: Entry[] = [];
  function walk(node: typeof index.tree.root, parent?: Table) {
    const folder = index.folders.get(node.id)!;
    if (folder && inactiveUntil(index, folder) > s.now) return;
    const folderItem = folders.get(node.id);
    if (parent && folderItem && !allows(folderItem)) return;
    // A Uniform folder draws all its descendants together, including those
    // inside a subfolder whose own Branch preference is inactive.
    const group = !!parent && !!folderItem && !!branchMode(index, folder);
    const t: Table = !parent || group ? { folder, entries: [] } : parent;
    if (t !== parent) tables.push(t);
    for (const note of node.cards) {
      if (inactive.has(note.id) || excluded?.has(note.id)) continue;
      const item = items.get(note.id)!;
      if (!allows(item)) continue;
      const entry = { item: rated(item), log: 0 };
      t.entries.push(entry);
      leaves.push(entry);
    }
    for (const child of node.children) walk(child, t);
    if (group && t.entries.length) {
      parent!.entries.push({ item: rated(folderItem!), child: t, log: 0 });
    }
  }
  walk(index.tree.root);
  const result = tables.length ? fitBeta(tables[0], tables, target) : { beta: 0, entropy: 0 };
  return { ...result, leaves, tables };
}
export type Distribution = ReturnType<typeof distribution>;

// A root entry already carries the combined probability of all its descendants.
function expectedRootPriority(root: Table) {
  return root.entries.reduce(
    (sum, { item, log }) => sum + Math.exp(log) * item.priority,
    0,
  );
}

function scoreAgainstBaseline(s: Selection) {
  const baseline = priorityDistribution(s, baselineEntropy(s.index));
  // An empty baseline has zero beta, giving a neutral Score.
  const reference = baseline.leaves.length ? expectedRootPriority(baseline.tables[0]) : 0;
  return (priority: number) => {
    const value = Math.exp(baseline.beta * (priority - reference));
    // Keep extreme results representable in a JSON backup.
    return Math.max(Number.MIN_VALUE, Math.min(Number.MAX_VALUE, value));
  };
}

// Both cards and branch folders use their root entry and the unrestricted baseline.
// All choices share the same baseline calculation.
export function itemScorer(s: Selection) {
  const evaluateScore = scoreAgainstBaseline(s);
  return (item: Item) => {
    const root = s.rootBranches.get(item.folder.id) ?? item;
    if (root.priority === undefined && s.inactive.has(item.note.id)) {
      throw new MissingPriority(true);
    }
    return evaluateScore(rated(root).priority);
  };
}

export function itemScore(index: Index, note: Note, now = Date.now()) {
  const s = prepare(index, now);
  return itemScorer(s)(s.items.get(note.id)!);
}

// Browsing and unscored claims remain available even when a scored touch
// would fail. Keep the strict check in itemScore at the point of recording.
export function scorePreview(index: Index, note: Note) {
  try {
    return itemScore(index, note);
  } catch (error) {
    if (error instanceof MissingPriority) return error;
    throw error;
  }
}

export function presetScores(s: Selection, distributions: ReadonlyMap<string, Distribution>) {
  const evaluateScore = scoreAgainstBaseline(s);
  const scores = new Map<string, number>();
  for (const [label, { leaves, tables }] of distributions) {
    if (leaves.length) scores.set(label, evaluateScore(expectedRootPriority(tables[0])));
  }
  return scores;
}

export function offer(
  s: Selection,
  preset: Preset,
  session: Session,
  keep: number[] = [],
  random = Math.random,
) {
  const base = distribution(s, preset, session);
  const count = Math.min(contractOptions(s.index), base.leaves.length);
  // Reserve every still-eligible choice before drawing into the vacant slots.
  const eligible = new Set(base.leaves.map((e) => e.item.note.id));
  const chosen = new Set<number>();
  const slots: (RatedItem | undefined)[] = [];
  for (const id of keep) {
    if (chosen.size === count) break;
    if (eligible.has(id) && !chosen.has(id)) {
      chosen.add(id);
      slots.push(rated(s.items.get(id)!));
    } else slots.push(undefined);
  }
  const betas: number[] = [];
  let slot = 0;
  while (chosen.size < count) {
    const draw = chosen.size ? distribution(s, preset, session, chosen) : base;
    if (!draw.leaves.length) break;
    betas.push(draw.beta);
    let u = random();
    const entry = draw.leaves.find((e) => (u -= Math.exp(e.log)) < 0) ??
      draw.leaves[draw.leaves.length - 1];
    chosen.add(entry.item.note.id);
    while (slots[slot]) slot++;
    slots[slot++] = entry.item;
  }
  const items = slots.filter((item) => item !== undefined);
  return { base, betas, items, scores: items.length ? items.map(itemScorer(s)) : [] };
}
