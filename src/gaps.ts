import { home } from "./editor.ts";
import { itemTouchTimes } from "./history.ts";
import { gapOwner, itemRecurrence } from "./parameters.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderBranch, folderLabel, itemTitle } from "./tree.ts";

const halfLifeInGaps = 6;
const decay = 2 ** (-1 / halfLifeInGaps);

// Only completed intervals contribute. Weighted Welford updates keep the
// variance accurate even when long intervals differ by just milliseconds.
function gapsFromTimes(times: number[]) {
  times.sort((a, b) => b - a);
  let average = 0, squaredDeviations = 0, total = 0, weight = 1;
  for (let i = 1; i < times.length; i++) {
    const interval = times[i - 1] - times[i];
    const delta = interval - average;
    total += weight;
    average += delta * (weight / total);
    squaredDeviations += weight * delta * (interval - average);
    weight *= decay;
  }
  return {
    last: times.at(0),
    avgGap: total ? average : undefined,
    stdGap: times.length >= 3 ? Math.sqrt(squaredDeviations / total) : undefined,
  };
}

export function cardGaps(index: Index, note: Note) {
  if (!itemRecurrence(index, home(index, note), note).recurring) return;
  return gapsFromTimes(itemTouchTimes(index, note.id));
}

export function folderGaps(index: Index, folder: Folder) {
  // Deduplicate within each card. Two different cards touched at exactly the
  // same instant contribute two events and one zero-length interval.
  const { nodes } = folderBranch(index, folder.id);
  return gapsFromTimes(
    nodes.flatMap((node) => node.cards.flatMap((note) => itemTouchTimes(index, note.id))),
  );
}

export type Gaps = ReturnType<typeof gapsFromTimes>;

export function gapAt(stats: Gaps, now: number) {
  if (stats.last === undefined || stats.avgGap === undefined) return;
  return now - stats.last - stats.avgGap;
}

export function zScoreAt(stats: Gaps, now: number) {
  const gap = gapAt(stats, now);
  if (gap === undefined || !stats.stdGap) return;
  return gap / stats.stdGap;
}

export function zScoreLabel(value: number | undefined) {
  if (value === undefined) return "—";
  const magnitude = Math.abs(value).toFixed(2);
  if (magnitude === "0.00") return magnitude;
  return (value < 0 ? "−" : "+") + magnitude;
}

type GapEntry = ({ note: Note; folder?: never } | { folder: Folder; note?: never }) & {
  title: string;
  stats: Gaps;
  gap?: number;
  zScore?: number;
};

// Each z-score grows at a different rate. Reuse the completed intervals
// while the list is open, updating the values and the order in place.
export function refreshGapRanking(entries: GapEntry[], descending: boolean, now: number) {
  for (const entry of entries) {
    entry.gap = gapAt(entry.stats, now);
    entry.zScore = zScoreAt(entry.stats, now);
  }
  entries.sort((a, b) => {
    if (a.zScore === undefined && b.zScore !== undefined) return 1;
    if (b.zScore === undefined && a.zScore !== undefined) return -1;
    const diff = (a.zScore ?? 0) - (b.zScore ?? 0);
    return (descending ? -diff : diff) || a.title.localeCompare(b.title) ||
      (a.note ?? a.folder).id - (b.note ?? b.folder).id;
  });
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
      entries.push({ folder, title, stats: folderGaps(index, folder) });
      continue;
    }
    const title = note.title || "Untitled";
    if (!matches(title)) continue;
    const stats = cardGaps(index, note);
    if (stats) entries.push({ note, title, stats });
  }
  refreshGapRanking(entries, descending, now);
  return entries;
}

export function gapLabel(ms: number | undefined, signed = true) {
  if (ms === undefined) return "—";
  const magnitude = Math.round(Math.abs(ms));
  if (!magnitude) return "0 min";
  const sign = ms < 0 ? "−" : signed ? "+" : "";
  if (magnitude < 60000) return sign + Math.max(1, Math.round(magnitude / 1000)) + " sec";
  const [unit, name] = magnitude >= 86400000
    ? [86400000, "day"]
    : magnitude >= 3600000
    ? [3600000, "hour"]
    : [60000, "min"];
  const amount = Number((magnitude / unit).toFixed(2));
  return sign + amount + " " + name + (amount === 1 || name === "min" ? "" : "s");
}
