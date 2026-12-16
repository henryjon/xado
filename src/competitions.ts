import type { Fit, Index, Note } from "./storage.ts";
import { indexLibrary } from "./storage.ts";
import type { Comparison } from "./history.ts";
import type { Answer, Player, Problem, TournamentSummary } from "./model.ts";
import { currentFeatures, defaultRatingPower, mixed } from "./model.ts";
import type { Question } from "./questions.ts";
import { lockoutScopes, nextUnlockAt } from "./contract.ts";
import { home } from "./editor.ts";
import { resolveParameter } from "./parameters.ts";
import { itemTitle } from "./tree.ts";
import type { FolderNode } from "./tree.ts";

export function ratingsPerRound(index: Index) {
  return index.data.info.ratingsPerRound ?? 5;
}

export function ratingPower(index: Index) {
  return index.data.info.ratingPower ?? defaultRatingPower;
}

export function rateBadgeThreshold(index: Index) {
  return index.data.info.rateBadgeThreshold ?? 20;
}

export function comparisonHalfLifeDays(index: Index) {
  return index.data.info.comparisonHalfLifeDays ?? 50;
}

export function ratingLockoutWindowDays(index: Index) {
  return index.data.info.ratingLockoutWindowDays ?? 7;
}

export function ratingWindowMs(index: Index) {
  return Math.round(ratingLockoutWindowDays(index) * 86400000);
}

// Only Rate looks ahead. Every applicable lockout must have ended by the
// cutoff. A shared parameter stays eligible while any descendant can be rated.
export function ratingPool(index: Index, now = Date.now()) {
  const { lockedFolders, lockedCards } = lockoutScopes(index, now + ratingWindowMs(index));
  const eligible = new Set<number>();
  function visit(node: FolderNode): boolean {
    if (lockedFolders.has(node.id)) return false;
    let hasCard = false;
    for (const note of node.cards) {
      if (note.live || lockedCards.has(note.id)) continue;
      eligible.add(note.id);
      hasCard = true;
    }
    for (const child of node.children) {
      if (visit(child)) hasCard = true;
    }
    const metadata = index.folders.get(node.id)?.metadata;
    if (metadata && (hasCard || !node.total)) eligible.add(metadata.id);
    return hasCard;
  }
  visit(index.tree.root);
  return eligible;
}

// Use the same current membership for the card field picker and model fitting.
// Historical participants stay in the model but cannot be offered as opponents.
function* participants(index: Index, field: string, eligible: Set<number>) {
  const layout = index.layouts.get(field)!;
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
  field: string,
  eligible = ratingPool(index),
) {
  if (!eligible.has(note.id) || !index.layouts.has(field)) return;
  const { owner, tournament: id } = resolveParameter(index, home(index, note), field, note);
  if (owner) return { owner };
  if (id === undefined) return;
  let opponents = 0;
  for (const player of participants(index, field, eligible)) {
    if (player.tournament === id && player.nid !== note.id) opponents++;
  }
  return { tournament: index.folders.get(id)!, opponents };
}

export function problem(
  index: Index,
  field: string,
  extra?: Comparison,
  now = Date.now(),
): Problem {
  const info = index.data.info;
  const halfLife = comparisonHalfLifeDays(index);
  const players = new Map<number, Player>();
  const time = field === "Priority" && info.fields[field].time_dependent !== false;
  // Keep earlier participants for historical observations. Only current
  // tournament members are centred together or offered in new pairs.
  for (const old of [...info.settings?.historical ?? [], ...info.retired ?? []]) {
    if (old.field === field) players.set(old.nid, { ...old, initial: [], tournament: "" });
  }
  for (const { nid, state, field: name } of index.fits.values()) {
    if (name !== field) continue;
    players.set(nid, {
      nid,
      tournament: "",
      folder: state.folder ?? "",
      shared: state.shared_freshness_tournament ?? "",
      recurring: time && !state.freshness_independent,
      initial: [state.baseline_mean, ...state.decay_weights_mean ?? []],
    });
  }
  for (
    const { nid, folder, tournament: id } of participants(index, field, ratingPool(index, now))
  ) {
    const r = resolveParameter(index, folder, field, index.notes.get(nid));
    const tournament = index.folders.get(id)?.name ?? info.root;
    players.set(nid, {
      nid,
      folder: folder.name,
      tournament,
      shared: r.decayGroup?.name ?? "",
      recurring: time && r.sourceRecurring,
      lastTouch: r.source?.touches[0],
      initial: players.get(nid)?.initial ?? [],
    });
  }
  const answers: Answer[] = [];
  for (const c of extra ? [...index.data.comparisons, extra] : index.data.comparisons) {
    if (c.archived || c.field !== field) continue;
    for (const side of [c.first, c.second]) {
      if (!players.has(side.nid)) {
        // A temporarily ineligible item may have history before its first
        // saved fit. Only missing sources need external participant details.
        if (time && !info.settings && !index.sources.has(side.nid)) {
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
          recurring: time && side.days !== null,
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
    draw: info.models?.[field]?.draw ?? 0,
    now,
    ratingPower: ratingPower(index),
  };
}
export function answer(
  index: Index,
  field: string,
  q: Question,
  choice: "first" | "second" | "draw",
  at = Date.now(),
): Comparison {
  const outcome = choice === "draw" || !index.data.info.fields[field].selected_is_lower
    ? choice
    : choice === "first"
    ? "second"
    : "first";
  function side(v: Question["first"]) {
    const note = index.sources.get(v.nid)!;
    return { nid: v.nid, title: itemTitle(index, note), days: v.days };
  }
  const first = side(q.first), second = side(q.second);
  const id = () => [field, at, first.nid, second.nid].join("/");
  while (index.comparisons.has(id())) at++;
  return {
    id: id(),
    at,
    timestamp: new Date(at).toISOString(),
    field,
    first,
    second,
    outcome,
    archived: false,
  };
}

export type RankedTournament = {
  field: string;
  tournament: string;
  cards: number;
  score: number;
};

function tournamentUncertainty(entries: TournamentSummary["entries"], p: number, now: number) {
  const variances = entries.map((entry) => {
    const f = currentFeatures(entry, now);
    return Math.max(0, mixed(f, entry.cov, f));
  });
  if (p === 1) return variances.reduce((sum, v) => sum + v, 0);

  // Factor out the largest term and restore it after taking the root.
  // This keeps large powers finite even when individual v^p would overflow.
  const largest = variances.reduce((max, v) => Math.max(max, v), 0);
  if (!largest) return 0;
  const sum = variances.reduce((total, v) => total + (v / largest) ** p, 0);
  return largest * sum ** (1 / p);
}

export function rankTournaments(
  fields: Map<string, TournamentSummary[]>,
  p: number,
  now = Date.now(),
) {
  const rows: RankedTournament[] = [];
  for (const [field, tournaments] of fields) {
    // Exact ties keep the field order and then the folder name.
    const ordered = [...tournaments].sort((a, b) =>
      a.tournament < b.tournament ? -1 : a.tournament > b.tournament ? 1 : 0
    );
    for (const { tournament, entries } of ordered) {
      const score = tournamentUncertainty(entries, p, now);
      rows.push({ field, tournament, cards: entries.length, score });
    }
  }
  return rows.sort((a, b) => b.score - a.score);
}

// Home and Rate cache fits only. Re-evaluate the current touch ages and
// the selected power each time the list or badge is requested.
type RankingCache = {
  until: number;
  fields: Map<string, Promise<TournamentSummary[]>>;
};
const rankings = new WeakMap<Index, RankingCache>();

export function tournamentCache(index: Index, now: number) {
  const cached = rankings.get(index);
  if (cached && now < cached.until) return cached;
  // Refresh ageing comparison weights daily and eligibility at the next cutoff.
  const until = Math.min(now + 86400000, nextUnlockAt(index, now, ratingWindowMs(index)));
  const fresh: RankingCache = { until, fields: new Map() };
  rankings.set(index, fresh);
  return fresh;
}

// Ranking and question preferences can reuse the same fitted model.
export function setRatePreference(
  index: Index,
  key: "ratingPower" | "rateBadgeThreshold",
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
  field: string;
  fits: Fit[];
  draw: number;
  count: number;
  loss: number;
  gradient: number;
  question: Question | null;
  updated?: Question;
}
export interface Request {
  field: string;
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
  const { field, draw, count, loss } = result;
  const models = { ...data.info.models, [field]: { draw, count, loss, at: Date.now() } };
  const states = new Map(data.states.map((f) => [f.id, f]));
  const folderFits = new Map<number, Fit>();
  for (const fit of result.fits) {
    const folder = index.folderSources.get(fit.nid);
    if (folder) folderFits.set(folder.id, fit);
    else if (index.notes.has(fit.nid)) states.set(fit.id, fit);
  }
  const folders = data.folders.map((d) => {
    const fit = folderFits.get(d.id);
    if (!fit || !d.metadata) return d;
    return {
      ...d,
      metadata: {
        ...d.metadata,
        states: [...d.metadata.states.filter((f) => f.field !== field), fit],
      },
    };
  });
  const next = indexLibrary({
    ...data,
    info: { ...data.info, models },
    states: [...states.values()],
    folders,
    comparisons: entry ? [...data.comparisons, entry] : data.comparisons,
  });
  // An answer or refit updates just this field. Keep the others and avoid
  // fitting the same field again when returning to the list or Home.
  const cached = tournamentCache(index, at);
  const fields = new Map(cached.fields);
  fields.set(field, Promise.resolve(result.summaries));
  rankings.set(next, { until: cached.until, fields });
  return next;
}
