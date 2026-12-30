import type { Fit, Index, Note } from "./storage.ts";
import { indexLibrary } from "./storage.ts";
import type { Comparison } from "./history.ts";
import type { Answer, Player, Problem, TournamentSummary } from "./model.ts";
import { currentFeatures, defaultRatingPower, mixed } from "./model.ts";
import type { Question } from "./questions.ts";
import { inactiveUntil, nextUnlockAt } from "./contract.ts";
import { home } from "./editor.ts";
import { resolvePriority } from "./parameters.ts";
import { itemTitle } from "./tree.ts";
import type { FolderNode } from "./tree.ts";

export function ratingsPerRound(index: Index) {
  return index.data.info.ratingsPerRound ?? 5;
}

export function ratingPower(index: Index) {
  return index.data.info.ratingPower ?? defaultRatingPower;
}

export function variancePerCard(index: Index) {
  return index.data.info.variancePerCard ?? 1;
}

export function comparisonHalfLifeDays(index: Index) {
  return index.data.info.comparisonHalfLifeDays ?? 50;
}

// A shared parameter stays eligible while any descendant can be rated.
export function ratingPool(index: Index, now = Date.now()) {
  const eligible = new Set<number>();
  function visit(node: FolderNode): boolean {
    const folder = index.folders.get(node.id);
    if (folder && inactiveUntil(index, folder) > now) return false;
    let hasCard = false;
    for (const note of node.cards) {
      if (inactiveUntil(index, note) > now) continue;
      eligible.add(note.id);
      hasCard = true;
    }
    for (const child of node.children) {
      if (visit(child)) hasCard = true;
    }
    const metadata = folder?.metadata;
    if (metadata && (hasCard || !node.total)) eligible.add(metadata.id);
    return hasCard;
  }
  visit(index.tree.root);
  return eligible;
}

// The tables, card ratings and fitting share one definition of a participant.
// Historical participants stay in the model but cannot be offered as opponents.
export function* participants(index: Index, eligible: Set<number>) {
  const layout = index.priority;
  for (const note of index.data.notes) {
    if (!eligible.has(note.id)) continue;
    const folder = home(index, note);
    const tournament = layout.tournamentForCards.get(folder.id);
    if (tournament !== undefined) yield { nid: note.id, folder, tournament };
  }
  for (const [id, tournament] of layout.tournamentForFolder) {
    const folder = index.folders.get(id)!;
    if (folder.metadata && eligible.has(folder.metadata.id)) {
      yield { nid: folder.metadata.id, folder, tournament };
    }
  }
}

export function cardTournament(
  index: Index,
  note: Note,
  eligible = ratingPool(index),
) {
  if (!eligible.has(note.id)) return;
  const { owner, tournament: id } = resolvePriority(index, home(index, note), note);
  if (owner) return { owner };
  if (id === undefined) return;
  for (const player of participants(index, eligible)) {
    if (player.tournament === id && player.nid !== note.id) {
      return { tournament: index.folders.get(id)! };
    }
  }
}

export function problem(
  index: Index,
  extra?: Comparison,
  now = Date.now(),
): Problem {
  const info = index.data.info;
  const halfLife = comparisonHalfLifeDays(index);
  const players = new Map<number, Player>();
  // Keep earlier participants for historical observations. Only current
  // tournament members are centred together or offered in new pairs.
  for (const old of [...info.settings?.historical ?? [], ...info.retired ?? []]) {
    players.set(old.nid, { ...old, initial: [], tournament: "" });
  }
  for (const { id: nid, state } of index.fits.values()) {
    players.set(nid, {
      nid,
      tournament: "",
      folder: state.folder ?? "",
      shared: state.shared_freshness_tournament ?? "",
      recurring: !state.freshness_independent,
      initial: [state.baseline_mean, ...state.decay_weights_mean ?? []],
    });
  }
  for (
    const { nid, folder, tournament: id } of participants(index, ratingPool(index, now))
  ) {
    const r = resolvePriority(index, folder, index.notes.get(nid));
    const tournament = index.folders.get(id)?.name ?? info.root;
    players.set(nid, {
      nid,
      folder: folder.name,
      tournament,
      shared: r.decayGroup?.name ?? "",
      recurring: r.sourceRecurring,
      lastTouch: r.source?.touches[0],
      initial: players.get(nid)?.initial ?? [],
    });
  }
  const answers: Answer[] = [];
  for (const c of extra ? [...index.data.comparisons, extra] : index.data.comparisons) {
    if (c.archived) continue;
    for (const side of [c.first, c.second]) {
      if (!players.has(side.nid)) {
        // A temporarily ineligible item may have history before its first
        // saved fit. Only missing sources need external participant details.
        if (!info.settings && !index.sources.has(side.nid)) {
          throw new Error(
            "Sync or restore a full backup with your settings to recover historical Priority participants.",
          );
        }
        players.set(side.nid, {
          nid: side.nid,
          initial: [],
          tournament: "",
          shared: "",
          folder: "",
          recurring: side.days !== null,
        });
      }
    }
    // The comparison's age controls its influence on this fit. The touch
    // ages on either side still describe the question that was answered.
    const ageDays = Math.max(0, now - c.at) / 86400000;
    answers.push({
      a: c.first.nid,
      b: c.second.nid,
      ageA: c.first.days,
      ageB: c.second.days,
      outcome: c.outcome,
      weight: 2 ** (-ageDays / halfLife),
      date: c.timestamp.slice(0, 10),
    });
  }
  return {
    players: [...players.values()].sort((a, b) => a.nid - b.nid),
    answers,
    draw: info.model?.draw ?? 0,
    now,
    ratingPower: ratingPower(index),
  };
}
export function answer(
  index: Index,
  q: Question,
  choice: "first" | "second" | "draw",
  at = Date.now(),
): Comparison {
  function side(v: Question["first"]) {
    const note = index.sources.get(v.nid)!;
    return { nid: v.nid, title: itemTitle(index, note), days: v.days };
  }
  const first = side(q.first), second = side(q.second);
  const id = () => [at, first.nid, second.nid].join("/");
  while (index.comparisons.has(id())) at++;
  return {
    id: id(),
    at,
    timestamp: new Date(at).toISOString(),
    first,
    second,
    outcome: choice,
    archived: false,
  };
}

export type RankedTournament = {
  tournament: string;
  cards: number;
  score: number;
};

export type TournamentTotals = {
  variance: number;
  cards: number;
  threshold: number;
};

// Count each competing card or folder once, at its actual touch age.
export function totalVariance(entries: TournamentSummary["entries"], now: number) {
  return entries.reduce((sum, entry) => {
    const f = currentFeatures(entry, now);
    return sum + Math.max(0, mixed(f, entry.cov, f));
  }, 0);
}

export function rankTournaments(
  tournaments: TournamentSummary[],
  now = Date.now(),
): RankedTournament[] {
  return tournaments.map(({ tournament, entries }) => ({
    tournament,
    cards: entries.length,
    score: totalVariance(entries, now),
  })).sort((a, b) => b.score - a.score || a.tournament.localeCompare(b.tournament));
}

// Home and Rate cache fits only. Re-evaluate the current touch ages
// each time the list or badge is requested.
type RankingCache = {
  until: number;
  summaries?: Promise<TournamentSummary[]>;
};
const rankings = new WeakMap<Index, RankingCache>();

export function tournamentCache(index: Index, now: number) {
  const cached = rankings.get(index);
  if (cached && now < cached.until) return cached;
  // Refresh ageing comparison weights daily and eligibility at the next cutoff.
  const until = Math.min(now + 86400000, nextUnlockAt(index, now));
  const fresh: RankingCache = { until };
  rankings.set(index, fresh);
  return fresh;
}

// Ranking and question preferences can reuse the same fitted model.
export function setRatePreference(
  index: Index,
  key: "ratingPower" | "variancePerCard",
  value: number,
) {
  const { data } = index;
  const next = indexLibrary({ ...data, info: { ...data.info, [key]: value } });
  const cached = rankings.get(index);
  if (cached) rankings.set(next, cached);
  return next;
}

export interface Result {
  summaries: TournamentSummary[];
  fits: Fit[];
  draw: number;
  count: number;
  loss: number;
  gradient: number;
  question: Question | null;
  updated?: Question;
}
export interface Request {
  input: Problem;
  exclude: string[];
  ask: boolean;
  tournament?: string;
  requiredNid?: number;
  previous?: Question;
}
export function applyFit(
  index: Index,
  result: Result,
  entry?: Comparison,
  at = entry?.at ?? Date.now(),
) {
  const { data } = index;
  const { draw, count, loss } = result;
  const model = { draw, count, loss, at: Date.now() };
  const fits = new Map(index.fits);
  for (const fit of result.fits) fits.set(fit.id, fit);
  const next = indexLibrary({
    ...data,
    info: { ...data.info, model },
    states: [...fits.values()],
    comparisons: entry ? [...data.comparisons, entry] : data.comparisons,
  });
  tournamentCache(next, at).summaries = Promise.resolve(result.summaries);
  return next;
}
