import { score } from "./storage.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { modeFor, resolveParameter } from "./parameters.ts";
import { context, matches, qualifiedRule } from "./rules.ts";
import { cardFolder, itemTitle } from "./tree.ts";
import type { FolderNode } from "./tree.ts";
import type { Context, Preset, Rule } from "./rules.ts";

export type Item = {
  note: Note;
  folder: Folder;
  isFolder: boolean;
  values: Record<string, number>;
  needs: string[];
};
type Entry = { item: Item; child?: Table; log: number };
type Leaf = Entry & { root: Item };
export type Table = { folder: Folder; entries: Entry[] };
export interface Session {
  overrides: Context;
  limits: Map<string, number>;
  laptop: boolean;
  nearHome?: boolean;
}
export function baselineEntropy(index: Index) {
  return index.data.info.scoreEntropy ?? 4;
}

export const defaultPresets: Preset[] = [1.3, 4].map((entropy, i) => ({
  label: i ? "Weak priority" : "Strong priority",
  entropy,
  available: [],
  unavailable: [],
  bounds: [],
}));

export function requirements(rules: Rule[], folder: Folder, note: Note) {
  return rules.filter((r) => matches(r, folder.name, note.tags, note.live)).map((r) => r.name);
}

export function activeLockouts(index: Index, now = Date.now()) {
  return (index.data.info.lockouts ?? []).filter((entry) => entry.until > now);
}

export function nextUnlockAt(index: Index, now: number, earlyBy = 0) {
  let next = Infinity;
  for (const { until } of index.data.info.lockouts ?? []) {
    const at = until - earlyBy;
    if (at > now && at < next) next = at;
  }
  return next;
}

export function lockoutScopes(index: Index, now: number) {
  const lockedFolders = new Set<number>(), lockedCards = new Set<number>();
  const locked = activeLockouts(index, now);
  for (const l of locked) (l.kind === "note" ? lockedCards : lockedFolders).add(l.id);
  return { lockedFolders, lockedCards, locked };
}

export function cardLockouts(index: Index, note: Note, now = Date.now()) {
  const folders = new Set<number>();
  for (let f: FolderNode | null = cardFolder(index.tree, note); f; f = f.parent) folders.add(f.id);
  return activeLockouts(index, now)
    .filter((l) => l.kind === "note" ? l.id === note.id : folders.has(l.id))
    .sort((a, b) => b.until - a.until);
}

export function prepare(index: Index, now = Date.now()) {
  const rules = index.data.info.settings?.rules.map((rule) => qualifiedRule(index, rule)) ?? [];
  const fields = Object.keys(index.data.info.fields);
  const items = new Map<number, Item>();
  const folders = new Map<number, Item>();
  const rootBranches = new Map<number, Item>();
  function add(folder: Folder, note: Note, isFolder = false) {
    const values: Record<string, number> = {};
    for (const field of fields) {
      const { fit, source } = resolveParameter(index, folder, field, isFolder ? undefined : note);
      values[field] = fit && source ? score(fit, source, now) : 0;
    }
    const item = { folder, note, isFolder, values, needs: requirements(rules, folder, note) };
    items.set(note.id, item);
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
        (modeFor(index, folder, "Priority") && folders.get(folder.id));
      if (branch) rootBranches.set(node.id, branch);
    }
    for (const note of node.cards) add(folder, note);
  }
  return { index, items, folders, rootBranches, rules, ...lockoutScopes(index, now), now };
}
export type Selection = ReturnType<typeof prepare>;

function evaluate(root: Table, beta: number) {
  // Accumulating conditional log probabilities avoids underflow in deep trees.
  let entropy = 0;
  function visit(table: Table, base: number) {
    const entries = table.entries;
    let max = -Infinity;
    for (const e of entries) max = Math.max(max, e.item.values.Priority ?? 0);
    let total = 0;
    for (const e of entries) {
      e.log = beta * ((e.item.values.Priority ?? 0) - max);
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
    for (const { item } of t.entries) top = Math.max(top, item.values.Priority ?? 0);
    for (const { item } of t.entries) {
      const gap = top - (item.values.Priority ?? 0);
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

export function distribution(
  s: Selection,
  preset: Preset,
  session: Session,
  excluded = new Set<number>(),
) {
  const { index, rules, items } = s;
  const states = context(
    rules,
    preset,
    session.overrides,
    new Date(s.now),
    session.laptop,
    session.nearHome,
  );
  const bounds = preset.bounds.map((b) => {
    const ref = items.get(b.nid);
    if (!ref) {
      throw new Error(
        "Missing " + b.field + " reference note " + b.nid +
          ". Update this preset in Settings → Contract presets.",
      );
    }
    return { ...b, value: ref.values[b.field], title: itemTitle(index, ref.note) };
  });
  function allows(item: Item) {
    if (item.needs.some((n) => states.get(n) === false)) return false;
    const applies = (f: string) => !item.isFolder || modeFor(index, item.folder, f);
    for (const [field, limit] of session.limits) {
      if (applies(field) && item.values[field] >= limit) return false;
    }
    for (const b of bounds) {
      if (!applies(b.field)) continue;
      const v = item.values[b.field];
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
  const { index, items, folders, lockedFolders, lockedCards } = s;
  const tables: Table[] = [], leaves: Leaf[] = [], live: Item[] = [];
  function walk(node: typeof index.tree.root, parent?: Table) {
    if (lockedFolders.has(node.id)) return;
    const folder = index.folders.get(node.id)!;
    const folderItem = folders.get(node.id);
    if (parent && folderItem && !allows(folderItem)) return;
    // A Uniform folder draws all its descendants together, including those
    // inside a subfolder whose own Branch preference is inactive.
    const group = !!parent && !!folderItem && !!modeFor(index, folder, "Priority");
    const t: Table = !parent || group ? { folder, entries: [] } : parent;
    if (t !== parent) tables.push(t);
    const root = s.rootBranches.get(node.id);
    for (const note of node.cards) {
      if (lockedCards.has(note.id) || excluded?.has(note.id)) continue;
      const item = items.get(note.id)!;
      if (!allows(item)) continue;
      // Keep the Live panel subject to the same locks and filters, but keep
      // these cards out of both the draw and the Score baseline before fitting β.
      if (note.live) {
        live.push(item);
        continue;
      }
      const entry = { item, root: root ?? item, log: 0 };
      t.entries.push(entry);
      leaves.push(entry);
    }
    for (const child of node.children) walk(child, t);
    if (group && t.entries.length) parent!.entries.push({ item: folderItem!, child: t, log: 0 });
  }
  walk(index.tree.root);
  const result = tables.length ? fitBeta(tables[0], tables, target) : { beta: 0, entropy: 0 };
  return { ...result, leaves, tables, live };
}
export type Distribution = ReturnType<typeof distribution>;

// Use each card's joint probability but only its root participant's Priority.
// Shift the logs after dropping the other choice. This also handles a rejected
// card so dominant that subtracting its probability from 1 would give zero.
function expectedRootPriority(leaves: Leaf[], rejected?: number) {
  let max = -Infinity, center = 0;
  for (const { item, root, log } of leaves) {
    if (item.note.id !== rejected && log > max) {
      max = log;
      center = root.values.Priority ?? 0;
    }
  }
  let total = 0, offset = 0;
  for (const { item, root, log } of leaves) {
    if (item.note.id === rejected) continue;
    const weight = Math.exp(log - max);
    total += weight;
    offset += weight * ((root.values.Priority ?? 0) - center);
  }
  return center + offset / total;
}

function scoreAgainstBaseline(s: Selection) {
  const baseline = priorityDistribution(s, baselineEntropy(s.index));
  // An empty baseline has zero beta, giving a neutral Score.
  const reference = baseline.leaves.length ? expectedRootPriority(baseline.leaves) : 0;
  return (expected: number) => {
    const value = Math.exp(baseline.beta * (expected - reference));
    // Keep extreme results representable in a JSON backup.
    return Math.max(Number.MIN_VALUE, Math.min(Number.MAX_VALUE, value));
  };
}

export function cardScore(index: Index, note: Note, now = Date.now()) {
  const s = prepare(index, now);
  const card = s.items.get(note.id)!;
  const root = s.rootBranches.get(card.folder.id) ?? card;
  return scoreAgainstBaseline(s)(root.values.Priority ?? 0);
}

// All presets share one baseline at the same instant. Before the draw there
// is no rejected alternative, and an empty pool has no expected Priority.
export function presetScores(s: Selection, distributions: ReadonlyMap<string, Distribution>) {
  const evaluateScore = scoreAgainstBaseline(s);
  const scores = new Map<string, number>();
  for (const [label, { leaves }] of distributions) {
    if (leaves.length) scores.set(label, evaluateScore(expectedRootPriority(leaves)));
  }
  return scores;
}

function choiceScores(s: Selection, actual: Distribution, items: Item[]) {
  if (!items.length) return [];
  const evaluateScore = scoreAgainstBaseline(s);
  return items.map((_, k) => {
    // Condition the full filtered draw, keeping its fitted beta fixed.
    const expected = expectedRootPriority(actual.leaves, items[1 - k]?.note.id);
    return evaluateScore(expected);
  });
}

export function offer(
  s: Selection,
  preset: Preset,
  session: Session,
  keep: number[] = [],
  random = Math.random,
) {
  const base = distribution(s, preset, session);
  const chosen = new Set(
    keep.filter((n) => base.leaves.some((e) => e.item.note.id === n)).slice(0, 2),
  );
  const betas: number[] = [];
  while (chosen.size < 2 && chosen.size < base.leaves.length) {
    const draw = chosen.size ? distribution(s, preset, session, chosen) : base;
    if (!draw.leaves.length) break;
    betas.push(draw.beta);
    let u = random();
    const entry = draw.leaves.find((e) => (u -= Math.exp(e.log)) < 0) ??
      draw.leaves[draw.leaves.length - 1];
    chosen.add(entry.item.note.id);
  }
  // A filtered-out candidate is replaced in its own slot.
  const spare = [...chosen].filter((n) => !keep.includes(n));
  const ordered = keep.slice(0, 2).map((n) => chosen.has(n) ? n : spare.shift()).concat(spare);
  const items = ordered.flatMap((nid) => nid === undefined ? [] : [s.items.get(nid)!]);
  return { base, betas, items, scores: choiceScores(s, base, items) };
}
