import { home } from "./editor.ts";
import { itemTouchTimes } from "./history.ts";
import { gapOwner, itemRecurrence } from "./parameters.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderBranch, folderLabel, itemTitle } from "./tree.ts";

const halfLifeInGaps = 6;
const decay = 2 ** (-1 / halfLifeInGaps);

// All intervals are elapsed milliseconds. Only completed intervals contribute
// to the mean. Normalise over the available history, even for a single gap.
function gapsFromTimes(times: number[]) {
  times.sort((a, b) => b - a);
  let average = 0, total = 0, weight = 1;
  for (let i = 1; i < times.length; i++) {
    const interval = times[i - 1] - times[i];
    total += weight;
    average += (interval - average) * (weight / total);
    weight *= decay;
  }
  return { last: times.at(0), avgGap: total ? average : undefined };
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

type Gaps = ReturnType<typeof gapsFromTimes>;

export function gapAt(stats: Gaps, now: number) {
  if (stats.last === undefined || stats.avgGap === undefined) return;
  return now - stats.last - stats.avgGap;
}

type GapEntry = ({ note: Note; folder?: never } | { folder: Folder; note?: never }) & {
  title: string;
  stats: Gaps;
  gap: number | undefined;
};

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
      const stats = folderGaps(index, folder);
      entries.push({ folder, title, stats, gap: gapAt(stats, now) });
      continue;
    }
    const title = note.title || "Untitled";
    if (!matches(title)) continue;
    const stats = cardGaps(index, note);
    if (stats) entries.push({ note, title, stats, gap: gapAt(stats, now) });
  }
  return entries.sort((a, b) => {
    if (a.gap === undefined && b.gap !== undefined) return 1;
    if (b.gap === undefined && a.gap !== undefined) return -1;
    const diff = (a.gap ?? 0) - (b.gap ?? 0);
    return (descending ? -diff : diff) || a.title.localeCompare(b.title) ||
      (a.note ?? a.folder).id - (b.note ?? b.folder).id;
  });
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
