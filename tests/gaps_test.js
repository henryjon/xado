import assert from "node:assert/strict";
import { cardGaps, gapAt, gapLabel, rankedGaps } from "../dist/gaps.js";
import { indexLibrary } from "../dist/storage.js";
import { touch } from "../dist/editor.js";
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

Deno.test("gap labels distinguish the average, positive, negative, zero and missing values", () => {
  assert.equal(gapLabel(day, false), "1 day");
  assert.equal(gapLabel(2.5 * day), "+2.5 days");
  assert.equal(gapLabel(-day / 12), "−2 hours");
  assert.equal(gapLabel(30 * 60000), "+30 min");
  assert.equal(gapLabel(-30000), "−30 sec");
  assert.equal(gapLabel(0), "0 min");
  assert.equal(gapLabel(undefined), "—");
});
