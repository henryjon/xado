export interface Touch {
  id: string;
  nid: number;
  at: number;
  score?: number;
  title: string;
  source: "Review" | "Pythonista" | "Library" | "Xado";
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
  field: string;
  first: Participant;
  second: Participant;
  outcome: "first" | "second" | "draw";
  archived: boolean;
  originalRatings?: Record<string, string>;
}

export interface HistoryData {
  touches: Touch[];
  comparisons: Comparison[];
}

function validNumber(n: number) {
  return Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000;
}

function participant(p: Participant) {
  return p && validNumber(p.nid) && typeof p.title === "string" &&
    (p.days === null || (Number.isFinite(p.days) && p.days >= 0));
}

export function checkHistory(data: HistoryData) {
  const touches = new Map<string, Touch>();
  const comparisons = new Map<string, Comparison>();
  if (!Array.isArray(data.touches) || !Array.isArray(data.comparisons)) {
    throw new Error("Missing history tables.");
  }
  for (const t of data.touches) {
    if (
      !validNumber(t.nid) || !validNumber(t.at) || typeof t.title !== "string" ||
      (t.score !== undefined && (!Number.isFinite(t.score) || t.score <= 0)) ||
      !["Review", "Pythonista", "Library", "Xado"].includes(t.source) ||
      t.id !== t.nid + "/" + t.at || touches.has(t.id)
    ) {
      throw new Error("Invalid or duplicate touch.");
    }
    touches.set(t.id, t);
  }
  for (const c of data.comparisons) {
    if (
      !validNumber(c.at) || typeof c.timestamp !== "string" ||
      !/(Z|[+-]\d\d:\d\d)$/.test(c.timestamp) || Date.parse(c.timestamp) !== c.at ||
      typeof c.field !== "string" || !c.field || !participant(c.first) || !participant(c.second) ||
      !["first", "second", "draw"].includes(c.outcome) || typeof c.archived !== "boolean" ||
      c.id !== [c.field, c.at, c.first.nid, c.second.nid].join("/") || comparisons.has(c.id) ||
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
  return { touches, comparisons };
}
