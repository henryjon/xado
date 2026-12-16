import assert from "node:assert/strict";
import { cardGaps, folderGaps, gapAt, gapLabel, rankedGaps } from "../dist/gaps.js";
import { indexLibrary, readBackup, updateParameters } from "../dist/storage.js";
import { changeTouch, editCard, touch } from "../dist/editor.js";
import { relocateFolder } from "../dist/folders.js";
import { fixture, fixtureFolder } from "./fixture.js";

const day = 86400000;
const now = day * 100;

function libraryWithIntervals(intervals) {
  const data = fixture();
  data.touches = [];
  const card = data.notes[0];
  card.recurring = true;
  card.touches = [now - 3 * day];
  for (const days of intervals) card.touches.push(card.touches.at(-1) - days * day);
  return indexLibrary(data);
}

Deno.test("Avg gap halves the weight every six completed intervals, including short histories", () => {
  const average = (intervals) => {
    const index = libraryWithIntervals(intervals);
    return cardGaps(index, index.notes.get(1)).avgGap / day;
  };
  assert.equal(average([4]), 4);
  assert.equal(average([2, 2, 2]), 2);
  const expected = (1 + 4 * 2 ** (-1 / 6)) / (1 + 2 ** (-1 / 6));
  assert.ok(Math.abs(average([1, 4]) - expected) < 1e-12);
  const recent = average([2, 1, 1, 1, 1, 1, 1]) - 1;
  const older = average([1, 1, 1, 1, 1, 1, 2]) - 1;
  assert.ok(Math.abs(recent / older - 2) < 1e-12);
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
  const gaps = cardGaps(index, card);
  assert.equal(gaps.last, 5 * day);
  assert.equal(gaps.avgGap, 2 * day);
  assert.equal(gapAt(gaps, 5 * day), -2 * day);
  assert.equal(gapAt(gaps, 7 * day), 0);
  assert.equal(gapAt(gaps, 10 * day), 3 * day);
  const next = touch(index, 1, 4 * day, 1);
  const revised = cardGaps(next, next.notes.get(1));
  assert.equal(revised.last, gaps.last);
  assert.ok(revised.avgGap > day && revised.avgGap < 4 / 3 * day);
  assert.deepEqual(index.data, before);
  assert.deepEqual(cardGaps(index, card), gaps);
});

Deno.test("Gaps ranks only recurring cards by signed difference and keeps missing values last", () => {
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
    card(1, [9, 17]),
    card(2, [6, 8]),
    card(3, [1, 4], 3, true),
    card(4, [12, 13], 3),
    card(5, []),
    card(6, [50]),
  ];
  data.info.count = data.notes.length;
  data.notes[1].live = true;
  data.info.lockouts = [{ kind: "note", id: 1, until: now + day }];
  const index = indexLibrary(data);
  const ranking = (descending) =>
    rankedGaps(index, data.notes, descending, now).map(({ note, gap }) => [note.id, gap]);
  const missing = [[5, undefined], [6, undefined]];
  assert.deepEqual(ranking(true), [[2, 4 * day], [1, day], [3, -2 * day], ...missing]);
  assert.deepEqual(ranking(false), [[3, -2 * day], [1, day], [2, 4 * day], ...missing]);
  assert.equal(cardGaps(index, index.notes.get(4)), undefined);
  assert.deepEqual(data.notes.map((note) => note.id), [1, 2, 3, 4, 5, 6]);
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
  assert.equal(card.gap, 2 * day);
  // Combined times are days 10, 9, 5 and 1, giving gaps of 1, 4 and 4.
  const w = 2 ** (-1 / 6);
  const avg = (1 + 4 * w + 4 * w * w) / (1 + w + w * w);
  assert.equal(row.stats.last, 10 * day);
  assert.ok(Math.abs(row.stats.avgGap / day - avg) < 1e-12);
  assert.equal(row.gap, now - 10 * day - row.stats.avgGap);
  assert.deepEqual(folderGaps(index, row.folder), row.stats);
  assert.deepEqual(rank(index, "Child"), [row]);
  assert.deepEqual(rank(index, "Evening"), [row]);
  assert.deepEqual(rank(index, "missing"), []);
  assert.equal(cardGaps(index, index.notes.get(1)).avgGap, 8 * day);
  assert.equal(cardGaps(index, index.notes.get(2)), undefined);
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
  assert.deepEqual(rank(moved).map((r) => r.title), ["Other::Moved", "Child", "Morning"]);
  assert.equal(rank(moved)[0].stats.avgGap, 5 * day);
  const changed = editCard(moved, 1, {
    title: "Morning",
    folder: 3,
    recurring: true,
    tags: [],
    url: "",
    notes: "",
  });
  assert.deepEqual(rank(changed).map((r) => r.title), ["Other::Moved", "Morning"]);
  assert.deepEqual(rank(changed)[0].stats, rank(both)[0].stats);
});

Deno.test("One gap updates on backdating, time corrections and deletion, even for one-off cards", () => {
  const data = fixture();
  data.folders[1].parameters.oneGap = true;
  const base = indexLibrary(data);
  assert.equal(rank(base).length, 1);
  assert.equal(rank(base)[0].gap, undefined);
  const added = touch(base, 2, 4 * day);
  assert.equal(rank(added)[0].stats.avgGap, 3 * day);
  const changed = changeTouch(added, added.data.touches.at(-1), { at: day });
  assert.equal(rank(changed)[0].stats.avgGap, 0);
  const deleted = changeTouch(changed, changed.data.touches.at(-1), { delete: true });
  assert.deepEqual(rank(deleted), rank(base));
});

Deno.test("gap labels distinguish the average, positive, negative, zero and missing values", () => {
  assert.equal(gapLabel(day, false), "1 day");
  assert.equal(gapLabel(2.5 * day), "+2.5 days");
  assert.equal(gapLabel(-day / 12), "−2 hours");
  assert.equal(gapLabel(30 * 60000), "+30 min");
  assert.equal(gapLabel(-30000), "−30 sec");
  assert.equal(gapLabel(0), "0 min");
  assert.equal(gapLabel(undefined), "—");
});
