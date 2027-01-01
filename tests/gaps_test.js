import assert from "node:assert/strict";
import {
  cardGapHistory,
  folderGapHistory,
  gapCountLabel,
  gapLabel,
  gapPercentileLabel,
  gapsAt,
  rankedGaps,
  refreshGapRanking,
  zScoreLabel,
} from "../dist/gaps.js";
import { indexLibrary, readBackup, updateParameters } from "../dist/storage.js";
import { changeTouch, editCard, touchAndClaim } from "../dist/editor.js";
import { relocateFolder } from "../dist/folders.js";
import { addPending, fixture, fixtureFolder } from "./fixture.js";

const day = 86400000;
const now = day * 100;

function libraryWithIntervals(intervals, elapsed = 3) {
  const data = fixture();
  data.touches = [];
  const card = data.notes[0];
  card.recurring = true;
  card.touches = [now - elapsed * day];
  for (const days of intervals) card.touches.push(card.touches.at(-1) - days * day);
  return indexLibrary(data);
}

function cardStats(index, at = now) {
  return gapsAt(cardGapHistory(index, index.notes.get(1)), at);
}

// Independent two-pass calculation from the whole sample in days.
function checkStats(stats, elapsed, intervals) {
  const weights = intervals.map((_, i) => 2 ** (-i / 6));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const mean = intervals.reduce((sum, x, i) => sum + weights[i] * x, 0) / total;
  const variance = intervals.reduce((sum, x, i) => sum + weights[i] * (x - mean) ** 2, 0) / total;
  assert.ok(Math.abs(stats.avgGap / day - mean) < 1e-12);
  assert.ok(Math.abs(stats.stdGap / day - Math.sqrt(variance)) < 1e-12);
  assert.equal(stats.gap, elapsed * day);
  assert.ok(Math.abs(stats.zScore - (elapsed - mean) / Math.sqrt(variance)) < 1e-12);
}

Deno.test("the doubled wait is the newest observation with a six-gap half-life", () => {
  const intervals = [2, 1, 5, 6, 3, 5, 12, 4];
  const index = libraryWithIntervals(intervals);
  const history = cardGapHistory(index, index.notes.get(1));
  checkStats(gapsAt(history, now), 3, [6, ...intervals]);
  checkStats(gapsAt(history, now + 2 * day), 5, [10, ...intervals]);
  checkStats(gapsAt(history, now), 3, [6, ...intervals]);
  const recent = cardStats(libraryWithIntervals([1, 1, 1, 1, 1, 1], 1)).avgGap / day - 1;
  const older = cardStats(libraryWithIntervals([1, 1, 1, 1, 1, 2], .5)).avgGap / day - 1;
  assert.ok(Math.abs(recent / older - 2) < 1e-12);
});

Deno.test("gap variation remains accurate for long intervals differing by a millisecond", () => {
  const close = libraryWithIntervals([30, 30], 15);
  close.notes.get(1).touches[2] -= 1;
  const sd = cardStats(close).stdGap;
  assert.ok(sd > .45 && sd < .47);
});

Deno.test("a new touch replaces the estimate with the completed interval and starts a fresh wait", () => {
  const index = libraryWithIntervals([4, 8]);
  checkStats(cardStats(index), 3, [6, 4, 8]);
  const updated = touchAndClaim(index, 1, { noBounty: true }, now);
  checkStats(cardStats(updated), 0, [0, 3, 4, 8]);
  checkStats(cardStats(updated, now + 2 * day), 2, [4, 3, 4, 8]);
  assert.equal(updated.data.touches.length, 1);
  assert.deepEqual(updated.notes.get(1).touches, [now, ...index.notes.get(1).touches]);
});

Deno.test("one touch sets the average and two can give a z-score, including right at a touch", () => {
  const single = libraryWithIntervals([]);
  assert.deepEqual(cardStats(single), {
    last: now - 3 * day,
    avgGap: 6 * day,
    stdGap: undefined,
    gap: 3 * day,
    zScore: undefined,
  });
  checkStats(cardStats(libraryWithIntervals([5])), 3, [6, 5]);
  checkStats(cardStats(libraryWithIntervals([5], 0)), 0, [0, 5]);
  for (const intervals of [[6], [6, 6, 6]]) {
    const stats = cardStats(libraryWithIntervals(intervals));
    assert.equal(stats.stdGap, 0);
    assert.equal(stats.zScore, undefined);
  }
  const empty = fixture();
  empty.notes[1].recurring = true;
  const untouched = gapsAt(cardGapHistory(indexLibrary(empty), empty.notes[1]), now);
  assert.ok(Object.values(untouched).every((v) => v === undefined));
  assert.equal(zScoreLabel(2), "+2.00");
  assert.equal(zScoreLabel(-1.238), "−1.24");
  assert.equal(zScoreLabel(-.0001), "0.00");
  assert.equal(zScoreLabel(untouched.zScore), "—");
});

Deno.test("Gaps displays standard normal percentiles, including negative and missing z-scores", () => {
  assert.equal(gapPercentileLabel(undefined), "—");
  assert.equal(gapPercentileLabel(-100), "0.0%");
  assert.equal(gapPercentileLabel(-2), "2.3%");
  assert.equal(gapPercentileLabel(-1), "15.9%");
  assert.equal(gapPercentileLabel(0), "50.0%");
  assert.equal(gapPercentileLabel(1), "84.1%");
  assert.equal(gapPercentileLabel(1.96), "97.5%");
  assert.equal(gapPercentileLabel(2), "97.7%");
  assert.equal(gapPercentileLabel(100), "100.0%");
});

Deno.test("Gap uses the card's combined history once, including backdates and unscored touches", () => {
  const data = fixture();
  const card = data.notes[0];
  card.recurring = true;
  card.touches = [day, 3 * day, day, 3 * day];
  const logged = (nid, at) => ({ id: nid + "/" + at, nid, at, title: "Same", source: "Library" });
  data.touches.push(logged(1, 5 * day), logged(2, 8 * day), logged(99, 9 * day));
  const before = structuredClone(data);
  const index = indexLibrary(data);
  const history = cardGapHistory(index, card);
  assert.equal(history.last, 5 * day);
  checkStats(gapsAt(history, 5 * day), 0, [0, 2, 2]);
  checkStats(gapsAt(history, 7 * day), 2, [4, 2, 2]);
  checkStats(gapsAt(history, 10 * day), 5, [10, 2, 2]);
  const next = touchAndClaim(index, 1, { noBounty: true }, 4 * day);
  const revised = cardStats(next, 7 * day);
  assert.equal(revised.last, history.last);
  checkStats(revised, 2, [4, 1, 1, 2]);
  assert.deepEqual(index.data, before);
  assert.deepEqual(cardGapHistory(index, card), history);
});

Deno.test("Gaps ranks recurring cards by signed z-score and keeps missing values last", () => {
  const data = fixture();
  data.touches = [];
  data.folders[1].parameters.allRecurring = true;
  data.folders.push(fixtureFolder(3, 1, "xado::Other"));
  const card = (id, ages, folderId = 2, recurring = false) => {
    const note = structuredClone(data.notes[1]);
    note.id = id;
    note.title = "Task " + id;
    note.schedules[0].folderId = folderId;
    note.touches = ages.map((age) => now - age * day);
    note.recurring = recurring;
    return note;
  };
  data.notes = [
    card(1, [10, 11, 20]),
    card(2, [5, 7, 10]),
    card(3, [1, 4, 9], 3, true),
    card(4, [12, 13, 16], 3),
    card(5, []),
    card(6, [50]),
    card(7, [20, 21]),
    card(8, [1, 3, 5]),
  ];
  data.info.count = data.notes.length;
  addPending(data, 2, data.notes[1].touches[0]);
  data.info.lockouts = [{ kind: "note", id: 1, until: now + day }];
  const index = indexLibrary(data);
  const entries = rankedGaps(index, data.notes, true, now);
  const order = () => entries.map(({ note }) => note.id);
  assert.deepEqual(order(), [1, 2, 7, 3, 5, 6, 8]);
  assert.equal(gapCountLabel(entries), "4 of 7 ranked");
  const [first, , third] = entries.map((e) => e.stats);
  assert.ok(first.gap < third.gap && first.zScore > third.zScore);
  assert.ok(entries[3].stats.zScore < 0);
  assert.ok(entries.slice(4).every((e) => e.stats.zScore === undefined));
  refreshGapRanking(entries, false, now);
  assert.deepEqual(order(), [3, 7, 2, 1, 5, 6, 8]);
  assert.equal(cardGapHistory(index, index.notes.get(4)), undefined);
  assert.deepEqual(data.notes.map((note) => note.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  // Card 8 gains a z-score as its current interval diverges from its history.
  refreshGapRanking(entries, true, now + 8 * day);
  assert.deepEqual(order(), [2, 8, 1, 3, 7, 5, 6]);
  assert.equal(gapCountLabel(entries), "5 of 7 ranked");
  assert.deepEqual(entries, rankedGaps(index, data.notes, true, now + 8 * day));
});

function group(index, id, oneGap) {
  return updateParameters(index, id, { ...index.folders.get(id).parameters, oneGap });
}

function groupedLibrary() {
  const data = fixture();
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::Inside"),
    fixtureFolder(4, 3, "xado::Child::Inside::Deep"),
    fixtureFolder(5, 1, "xado::Other"),
  );
  data.folders[2].parameters.branch = "recursive";
  const [first, second] = data.notes;
  first.title = "Morning";
  first.recurring = true;
  first.touches = [9 * day, day, day];
  second.title = "Evening";
  second.schedules[0].folderId = 5;
  second.schedules[0].originalFolderId = 4;
  second.touches = [5 * day];
  data.touches.push({
    nid: 2,
    at: 10 * day,
    id: "2/" + 10 * day,
    title: "Evening",
    source: "Xado",
  });
  const outside = structuredClone(first);
  outside.id = 3;
  outside.schedules[0].folderId = 5;
  outside.touches = [96 * day, 94 * day];
  data.notes.push(outside);
  data.info.count = data.notes.length;
  return indexLibrary(data);
}

const rank = (index, query = "") =>
  rankedGaps(index, index.data.notes, true, now, (name) => name.includes(query));

Deno.test("One gap pools intervals across all descendants before weighting, sorting or search", () => {
  const original = groupedLibrary();
  const index = group(original, 2, true);
  assert.equal(index.data.touches, original.data.touches);
  assert.equal(index.data.notes, original.data.notes);
  assert.equal(index.data.states, original.data.states);
  const [row, card] = rank(index);
  assert.equal(row.folder.id, 2);
  assert.equal(row.title, "Child");
  assert.equal(card.note.id, 3);
  checkStats(card.stats, 4, [8, 2]);
  // The entire folder has just one open interval, starting on day 10.
  assert.equal(row.stats.last, 10 * day);
  checkStats(row.stats, 90, [180, 1, 4, 4]);
  assert.deepEqual(gapsAt(folderGapHistory(index, row.folder), now), row.stats);
  assert.deepEqual(rank(index, "Child"), [row]);
  assert.deepEqual(rank(index, "Evening"), [row]);
  assert.equal(gapCountLabel(rank(index, "Evening")), "1 of 1 ranked");
  assert.equal(gapCountLabel(rank(index, "missing")), "0 of 0 ranked");
  assert.deepEqual(rank(index, "missing"), []);
  checkStats(cardStats(index), 91, [182, 8]);
  assert.equal(cardGapHistory(index, index.notes.get(2)), undefined);
  assert.deepEqual(rank(group(index, 2, false)), rank(original));
});

Deno.test("outer gap groups cover nested groups until disabled or moved", () => {
  const inner = group(groupedLibrary(), 3, true);
  const both = group(inner, 2, true);
  assert.deepEqual(rank(both).map((r) => r.title), ["Child", "Morning"]);
  assert.throws(() => group(both, 3, false), /inherited/);
  assert.throws(() => group(both, 4, true), /inherited/);
  assert.throws(() => group(inner, 1, true), /root/);
  assert.throws(() => group(inner, 2, "yes"), /Invalid/);
  const restored = readBackup(JSON.stringify(both.data));
  assert.deepEqual(rank(group(restored, 2, false)), rank(inner));
  const moved = indexLibrary(relocateFolder(both, 3, { parentId: 5, name: "Moved" }));
  assert.deepEqual(rank(moved).map((r) => r.title), ["Other/Moved", "Child", "Morning"]);
  checkStats(rank(moved)[0].stats, 90, [180, 5]);
  const changed = editCard(moved, 1, {
    title: "Morning",
    folder: 3,
    recurring: true,
    tags: [],
    url: "",
    notes: "",
  });
  assert.deepEqual(rank(changed).map((r) => r.title), ["Other/Moved", "Morning"]);
  assert.deepEqual(rank(changed)[0].stats, rank(both)[0].stats);
});

Deno.test("One gap updates on earlier touches, time corrections and deletion, even for one-off cards", () => {
  const data = fixture();
  data.folders[1].parameters.oneGap = true;
  const base = indexLibrary(data);
  assert.equal(rank(base).length, 1);
  assert.equal(rank(base)[0].stats.avgGap, 198 * day);
  assert.equal(rank(base)[0].stats.zScore, undefined);
  const added = touchAndClaim(base, 2, { noBounty: true }, 4 * day);
  checkStats(rank(added)[0].stats, 96, [192, 3]);
  const changed = changeTouch(added, added.data.touches.at(-1), { at: day });
  checkStats(rank(changed)[0].stats, 99, [198, 0]);
  const deleted = changeTouch(changed, changed.data.touches.at(-1), { delete: true });
  assert.deepEqual(rank(deleted), rank(base));
});

Deno.test("gap labels show elapsed durations without a sign", () => {
  assert.equal(gapLabel(cardStats(libraryWithIntervals([])).gap), "3 days");
  assert.equal(gapLabel(day), "1 day");
  assert.equal(gapLabel(2.5 * day), "2.5 days");
  assert.equal(gapLabel(day / 12), "2 hours");
  assert.equal(gapLabel(30 * 60000), "30 min");
  assert.equal(gapLabel(30000), "30 sec");
  assert.equal(gapLabel(0), "0 min");
  assert.equal(gapLabel(undefined), "—");
});
