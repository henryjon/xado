import type { Index } from "./storage.ts";

export interface Touch {
  id: string;
  nid: number;
  at: number;
  score?: number;
  note?: string;
  bounty?: number | null;
  claimedAt?: number;
  claimNote?: string;
  title: string;
  source: "Review" | "Pythonista" | "Library" | "Xado";
}

// Vienna midnight is one instant on all devices, even when travelling.
// Touches from an earlier app version can fall on either side of the cutoff.
const claimsStart = Date.parse("2026-12-19T00:00:00+01:00");

export function bountyOf(touch: Touch) {
  if (touch.score === undefined) return undefined;
  // Explicitly pending touches stay pending even if their time is corrected.
  if (touch.bounty !== undefined) return touch.bounty;
  return touch.at < claimsStart ? 1 : null;
}

export function earnedScore(touch: Touch) {
  const bounty = bountyOf(touch);
  return bounty == null || touch.score === undefined ? undefined : touch.score * bounty;
}

export type PendingTouch = Touch & { score: number };

export function needsClaim(touch: Touch): touch is PendingTouch {
  return bountyOf(touch) === null;
}

export function latestPending(index: Index, nid: number) {
  return index.pendingClaims.get(nid)?.reduce((a, b) => a.at > b.at ? a : b);
}

export function validBounty(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

export interface Participant {
  nid: number;
  title: string;
  days: number | null;
}

export interface Comparison {
  id: string;
  at: number;
  timestamp: string;
  first: Participant;
  second: Participant;
  outcome: "first" | "second" | "draw";
  archived: boolean;
  totalVariance?: { before: number; after: number };
  originalRatings?: Record<string, string>;
}

export interface HistoryData {
  touches: Touch[];
  comparisons: Comparison[];
}

// Index the log on first use so listing every card only scans the history once.
const loggedTimes = new WeakMap<Index, Map<number, number[]>>();

export function itemTouchTimes(index: Index, nid: number) {
  let groups = loggedTimes.get(index);
  if (!groups) {
    groups = new Map<number, number[]>();
    for (const touch of index.data.touches) {
      const group = groups.get(touch.nid);
      if (group) group.push(touch.at);
      else groups.set(touch.nid, [touch.at]);
    }
    loggedTimes.set(index, groups);
  }
  // Either source can have additional times. A matching timestamp is one touch.
  const times = new Set(index.sources.get(nid)?.touches);
  for (const at of groups.get(nid) ?? []) times.add(at);
  return [...times];
}

function validNumber(n: number) {
  return Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000;
}

function validVariance(n: number) {
  return Number.isFinite(n) && n >= 0;
}

function validClaim(t: Touch) {
  if (t.claimedAt === undefined) return t.bounty == null && t.claimNote === undefined;
  if (!validNumber(t.claimedAt) || (t.claimNote !== undefined && typeof t.claimNote !== "string")) {
    return false;
  }
  if (t.score === undefined) return t.bounty === undefined;
  return t.bounty != null && validBounty(t.bounty);
}

function participant(p: Participant) {
  return p && validNumber(p.nid) && typeof p.title === "string" &&
    (p.days === null || (Number.isFinite(p.days) && p.days >= 0));
}

export function checkHistory(data: HistoryData) {
  const touches = new Map<string, Touch>();
  // Older libraries can have several outstanding bounties for the same item.
  const pendingClaims = new Map<number, PendingTouch[]>();
  const comparisons = new Map<string, Comparison>();
  if (!Array.isArray(data.touches) || !Array.isArray(data.comparisons)) {
    throw new Error("Missing history tables.");
  }
  for (const t of data.touches) {
    if (
      !validNumber(t.nid) || !validNumber(t.at) || typeof t.title !== "string" ||
      (t.note !== undefined && typeof t.note !== "string") ||
      (t.score !== undefined && (!Number.isFinite(t.score) || t.score <= 0)) ||
      !validClaim(t) ||
      !["Review", "Pythonista", "Library", "Xado"].includes(t.source) ||
      t.id !== t.nid + "/" + t.at || touches.has(t.id)
    ) {
      throw new Error("Invalid or duplicate touch.");
    }
    touches.set(t.id, t);
    if (needsClaim(t)) {
      const pending = pendingClaims.get(t.nid);
      if (pending) pending.push(t);
      else pendingClaims.set(t.nid, [t]);
    }
  }
  for (const c of data.comparisons) {
    if (
      !validNumber(c.at) || typeof c.timestamp !== "string" ||
      !/(Z|[+-]\d\d:\d\d)$/.test(c.timestamp) || Date.parse(c.timestamp) !== c.at ||
      !participant(c.first) || !participant(c.second) ||
      !["first", "second", "draw"].includes(c.outcome) || typeof c.archived !== "boolean" ||
      c.id !== [c.at, c.first.nid, c.second.nid].join("/") || comparisons.has(c.id) ||
      (c.totalVariance !== undefined &&
        (!validVariance(c.totalVariance?.before) || !validVariance(c.totalVariance?.after))) ||
      (c.originalRatings !== undefined &&
        (!c.originalRatings || typeof c.originalRatings !== "object" ||
          Array.isArray(c.originalRatings) || Object.values(c.originalRatings).some((v) =>
            typeof v !== "string"
          )))
    ) {
      throw new Error("Invalid or duplicate comparison.");
    }
    comparisons.set(c.id, c);
  }
  return { touches, comparisons, pendingClaims };
}
