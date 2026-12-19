import { home } from "./editor.ts";
import { itemTouchTimes } from "./history.ts";
import { gapOwner, itemRecurrence } from "./parameters.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderBranch, folderLabel, itemTitle } from "./tree.ts";

const halfLifeInGaps = 6;
const decay = 2 ** (-1 / halfLifeInGaps);

// Summarise the completed intervals once. Their weights start one step
// back because the current interval always occupies the newest position.
function gapHistory(times: number[]) {
  times.sort((a, b) => b - a);
  let average = 0, squaredDeviations = 0, total = 0, weight = decay;
  for (let i = 1; i < times.length; i++) {
    const interval = times[i - 1] - times[i];
    const delta = interval - average;
    total += weight;
    average += delta * (weight / total);
    squaredDeviations += weight * delta * (interval - average);
    weight *= decay;
  }
  return { last: times.at(0), average, squaredDeviations, total };
}

export type GapHistory = ReturnType<typeof gapHistory>;

export function cardGapHistory(index: Index, note: Note) {
  if (!itemRecurrence(index, home(index, note), note).recurring) return;
  return gapHistory(itemTouchTimes(index, note.id));
}

export function folderGapHistory(index: Index, folder: Folder) {
  // Deduplicate within each item. Two different items touched at exactly the
  // same instant contribute two events and one zero-length interval.
  const { nodes } = folderBranch(index, folder.id);
  return gapHistory(
    nodes.flatMap((node) => {
      const metadata = index.folders.get(node.id)?.metadata;
      const times = node.cards.flatMap((note) => itemTouchTimes(index, note.id));
      return metadata ? times.concat(itemTouchTimes(index, metadata.id)) : times;
    }),
  );
}

// Add the Lindy estimate as one observation of weight 1. Reusing the
// completed moments makes each clock refresh independent of earlier ones.
export function gapsAt(history: GapHistory, now: number) {
  const { last, average, squaredDeviations, total } = history;
  if (last === undefined) {
    return { last, avgGap: undefined, stdGap: undefined, gap: undefined, zScore: undefined };
  }
  const gap = Math.max(0, now - last);
  const delta = 2 * gap - average;
  const weight = total + 1;
  const avgGap = average + delta / weight;
  const variance = (squaredDeviations + delta * delta * total / weight) / weight;
  const stdGap = total ? Math.sqrt(variance) : undefined;
  const zScore = stdGap ? (gap - avgGap) / stdGap : undefined;
  return { last, avgGap, stdGap, gap, zScore };
}

export function zScoreLabel(value: number | undefined) {
  if (value === undefined) return "—";
  const magnitude = Math.abs(value).toFixed(2);
  if (magnitude === "0.00") return magnitude;
  return (value < 0 ? "−" : "+") + magnitude;
}

export function gapPercentileLabel(z: number | undefined) {
  if (z === undefined) return "—";
  // Beyond four standard deviations the percentage rounds to an endpoint.
  if (z <= -4) return "0.0%";
  if (z >= 4) return "100.0%";
  // Standard normal CDF: Φ(z) = ½ + φ(z) (z + z³/3 + z⁵/(3·5) + …).
  let term = z, sum = z;
  for (let k = 3; Math.abs(term) > Number.EPSILON; k += 2) {
    term *= z * z / k;
    sum += term;
  }
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  return (100 * (.5 + density * sum)).toFixed(1) + "%";
}

type GapEntry = ({ note: Note; folder?: never } | { folder: Folder; note?: never }) & {
  title: string;
  history: GapHistory;
  stats: ReturnType<typeof gapsAt>;
};

export function gapCountLabel(entries: GapEntry[]) {
  const ranked = entries.reduce((n, entry) => n + Number(entry.stats.zScore !== undefined), 0);
  return ranked.toLocaleString() + " of " + entries.length.toLocaleString() + " ranked";
}

function compareGaps(descending: boolean) {
  return (a: GapEntry, b: GapEntry) => {
    const left = a.stats.zScore, right = b.stats.zScore;
    if (left === undefined && right !== undefined) return 1;
    if (right === undefined && left !== undefined) return -1;
    const diff = (left ?? 0) - (right ?? 0);
    return (descending ? -diff : diff) || a.title.localeCompare(b.title) ||
      (a.note ?? a.folder).id - (b.note ?? b.folder).id;
  };
}

export function refreshGapRanking(entries: GapEntry[], descending: boolean, now: number) {
  for (const entry of entries) entry.stats = gapsAt(entry.history, now);
  entries.sort(compareGaps(descending));
}

export function rankedGaps(
  index: Index,
  cards: Note[],
  descending: boolean,
  now: number,
  matches: (name: string) => boolean = () => true,
) {
  const entries: GapEntry[] = [];
  const shown = new Set<number>();
  for (const note of cards) {
    const folder = gapOwner(index, home(index, note));
    if (folder) {
      if (shown.has(folder.id)) continue;
      const title = folderLabel(index, folder);
      if (
        !matches(title) && !matches(note.title) &&
        !(folder.metadata && matches(itemTitle(index, folder.metadata)))
      ) continue;
      shown.add(folder.id);
      // Search selects a row, never a subset of the folder's history.
      const history = folderGapHistory(index, folder);
      entries.push({ folder, title, history, stats: gapsAt(history, now) });
      continue;
    }
    const title = note.title || "Untitled";
    if (!matches(title)) continue;
    const history = cardGapHistory(index, note);
    if (history) entries.push({ note, title, history, stats: gapsAt(history, now) });
  }
  return entries.sort(compareGaps(descending));
}

export function gapLabel(ms: number | undefined) {
  if (ms === undefined) return "—";
  const magnitude = Math.round(ms);
  if (!magnitude) return "0 min";
  if (magnitude < 60000) return Math.max(1, Math.round(magnitude / 1000)) + " sec";
  const [unit, name] = magnitude >= 86400000
    ? [86400000, "day"]
    : magnitude >= 3600000
    ? [3600000, "hour"]
    : [60000, "min"];
  const amount = Number((magnitude / unit).toFixed(2));
  return amount + " " + name + (amount === 1 || name === "min" ? "" : "s");
}
