import { home } from "./editor.ts";
import { itemTouchTimes } from "./history.ts";
import { itemRecurrence } from "./parameters.ts";
import type { Index, Note } from "./storage.ts";

const halfLifeInGaps = 6;
const decay = 2 ** (-1 / halfLifeInGaps);

// All intervals are elapsed milliseconds. Only completed intervals contribute
// to the mean. Normalise over the available history, even for a single gap.
export function cardGaps(index: Index, note: Note) {
  if (!itemRecurrence(index, home(index, note), note).recurring) return;
  const times = itemTouchTimes(index, note.id).sort((a, b) => b - a);
  let average = 0, total = 0, weight = 1;
  for (let i = 1; i < times.length; i++) {
    const interval = times[i - 1] - times[i];
    total += weight;
    average += (interval - average) * (weight / total);
    weight *= decay;
  }
  return { last: times.at(0), avgGap: total ? average : undefined };
}

type Gaps = NonNullable<ReturnType<typeof cardGaps>>;

export function gapAt(stats: Gaps, now: number) {
  if (stats.last === undefined || stats.avgGap === undefined) return;
  return now - stats.last - stats.avgGap;
}

export function rankedGaps(index: Index, cards: Note[], descending: boolean, now: number) {
  const entries = [];
  for (const note of cards) {
    const stats = cardGaps(index, note);
    if (stats) entries.push({ note, stats, gap: gapAt(stats, now) });
  }
  return entries.sort((a, b) => {
    if (a.gap === undefined && b.gap !== undefined) return 1;
    if (b.gap === undefined && a.gap !== undefined) return -1;
    const diff = (a.gap ?? 0) - (b.gap ?? 0);
    return (descending ? -diff : diff) || a.note.title.localeCompare(b.note.title) ||
      a.note.id - b.note.id;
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
