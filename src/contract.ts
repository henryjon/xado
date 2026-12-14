import { isSuspended, score } from "./storage.ts";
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
export type Table = { folder: Folder; entries: Entry[] };
export interface Session {
  overrides: Context;
  limits: Map<string, number>;
  laptop: boolean;
  nearHome?: boolean;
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
  const blocked = new Set<number>(), snoozed = new Set<number>();
  const locked = activeLockouts(index, now);
  for (const l of locked) (l.kind === "note" ? snoozed : blocked).add(l.id);
  const available = new Set<number>();
  function add(folder: Folder, note: Note, isFolder = false) {
    const values: Record<string, number> = {};
    for (const field of fields) {
      const { fit, source } = resolveParameter(index, folder, field, isFolder ? undefined : note);
      values[field] = fit && source ? score(fit, source, now) : 0;
    }
    const item = { folder, note, isFolder, values, needs: requirements(rules, folder, note) };
    items.set(note.id, item);
    if (isFolder) folders.set(folder.id, item);
    else if (!isSuspended(note) && !snoozed.has(note.id)) available.add(note.id);
  }
  for (const node of index.tree.byId.values()) {
    const folder = index.folders.get(node.id);
    if (!folder) continue;
    if (node.parent && folder.metadata) add(folder, folder.metadata, true);
    for (const note of node.cards) add(folder, note);
  }
  return { index, items, folders, rules, blocked, available, locked, now };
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
  const { index, rules, items, folders, available } = s;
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
    const applies = (f: string) => !item.isFolder || modeFor(item.folder, f);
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
  const tables: Table[] = [], leaves: Entry[] = [];
  function walk(node: typeof index.tree.root, parent?: Table) {
    if (s.blocked.has(node.id)) return;
    const folder = index.folders.get(node.id)!;
    const folderItem = folders.get(node.id);
    if (parent && folderItem && !allows(folderItem)) return;
    // Uniform keeps a local draw. Descendants share the same Priority
    // score, even through another branch.
    const group = !!parent && !!folderItem && !!folder.parameters.branch;
    const t: Table = !parent || group ? { folder, entries: [] } : parent;
    if (t !== parent) tables.push(t);
    for (const note of node.cards) {
      if (!available.has(note.id) || excluded.has(note.id)) continue;
      const item = items.get(note.id)!;
      if (!allows(item)) continue;
      const entry = { item, log: 0 };
      t.entries.push(entry);
      leaves.push(entry);
    }
    for (const child of node.children) walk(child, t);
    if (group && t.entries.length) parent!.entries.push({ item: folderItem!, child: t, log: 0 });
  }
  walk(index.tree.root);
  const result = tables.length
    ? fitBeta(tables[0], tables, preset.entropy)
    : { beta: 0, entropy: 0 };
  return { ...result, states, bounds, leaves, tables };
}
export type Distribution = ReturnType<typeof distribution>;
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
  return {
    base,
    betas,
    items: ordered.flatMap((nid) => nid === undefined ? [] : [s.items.get(nid)!]),
  };
}
