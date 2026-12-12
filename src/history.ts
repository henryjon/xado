import type { Library, Note } from "./storage.ts";

export interface Touch {
  id: string;
  nid: number;
  at: number;
  title: string;
  source: "Anki" | "Pythonista" | "Library" | "Xado";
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
  legacy?: Record<string, string>;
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
      !["Anki", "Pythonista", "Library", "Xado"].includes(t.source) ||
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
      (c.legacy !== undefined && (!c.legacy || typeof c.legacy !== "object" ||
        Array.isArray(c.legacy) || Object.values(c.legacy).some((v) => typeof v !== "string")))
    ) {
      throw new Error("Invalid or duplicate comparison.");
    }
    comparisons.set(c.id, c);
  }
  return { touches, comparisons };
}

// Older libraries have touch timestamps on surviving notes and folder REPs.
// The separate log can also keep events for participants that no longer exist.
export function initialTouches(data: Library): Touch[] {
  const touches = new Map<string, Touch>();
  const add = (n: Note, at: number, source: Touch["source"]) => {
    const id = n.id + "/" + at;
    touches.set(id, { id, nid: n.id, at, title: n.title, source });
  };
  const notes = new Map(data.notes.map((n) => [n.id, n]));
  for (const note of data.notes) {
    for (const at of note.touches) add(note, at, "Library");
  }
  for (const card of data.cards) {
    for (const review of card.reviews) add(notes.get(card.nid)!, review.id, "Anki");
  }
  for (const { metadata } of data.decks) {
    if (!metadata) continue;
    for (const at of metadata.touches) add(metadata, at, "Library");
    for (const review of metadata.scheduling.reviews) add(metadata, review.id, "Anki");
  }
  return [...touches.values()];
}
