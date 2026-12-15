import assert from "node:assert/strict";
import { scoreHistory } from "../dist/statistics.js";

const hour = 3600000;

Deno.test("daily totals include today and the previous 29 local dates, including empty days", () => {
  const day = (offset) => new Date(2026, 3, 5 + offset).getTime();
  const now = day(0) + 10 * hour;
  const touches = [
    { at: day(-29) - 1, score: 200 },
    { at: day(-29), score: .125 },
    { at: day(-1) - 1, score: .5 },
    { at: day(-1), score: 1.5 },
    { at: day(0) - 1, score: 2 },
    { at: day(0) },
    { at: now, score: 2.75 },
    { at: now + 1, score: 100 },
  ];
  const { days } = scoreHistory(touches, now);
  assert.equal(days.length, 30);
  assert.deepEqual(days.map((day) => day.at), Array.from({ length: 30 }, (_, i) => day(i - 29)));
  assert.equal(days[0].score, .125);
  assert.ok(days.slice(1, -3).every((day) => day.score === 0));
  assert.deepEqual(days.slice(-3).map((day) => day.score), [.5, 3.5, 2.75]);
});

Deno.test("the cumulative line starts 48 elapsed hours ago and steps at each scored touch", () => {
  const now = new Date(2026, 9, 26, 13).getTime(), start = now - 48 * hour;
  const touches = [
    { at: now, score: .75 },
    { at: start - 1, score: 100 },
    { at: start, score: 2 },
    { at: start + hour, score: 1.5 },
    { at: start + hour, score: .25 },
    { at: now - 1 },
    { at: now + 1, score: 8 },
  ];
  const before = structuredClone(touches);
  const data = scoreHistory(touches, now);
  assert.equal(data.start, start);
  assert.deepEqual(data.recent, [
    { at: start, score: 2 },
    { at: start + hour, score: 3.5 },
    { at: start + hour, score: 3.75 },
    { at: now, score: 4.5 },
  ]);
  assert.deepEqual(touches, before);
});
