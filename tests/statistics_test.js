import assert from "node:assert/strict";
import { scoreHistory, todayScoreLabel } from "../dist/statistics.js";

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

Deno.test("Home matches today's Statistics total and resets at local midnight", () => {
  for (const date of [new Date(2026, 2, 29), new Date(2026, 9, 25)]) {
    const start = date.getTime();
    const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
    const log = [
      { at: start - 1, score: 50 },
      { at: start, score: 1.25 },
      { at: start + hour },
      { at: tomorrow - 1, score: 1.5 },
      { at: tomorrow + 1, score: 20 },
    ];
    assert.equal(todayScoreLabel(log, start), "1.2500");
    assert.equal(todayScoreLabel(log, tomorrow - 1), "2.7500");
    assert.equal(todayScoreLabel(log, tomorrow), "0.0000");
    for (const now of [start, tomorrow - 1, tomorrow, tomorrow + 1]) {
      const { days, recent, start: from } = scoreHistory(log, now);
      assert.equal(from, now < tomorrow ? start : tomorrow);
      assert.equal(Number(todayScoreLabel(log, now)), days.at(-1).score);
      assert.equal(recent.at(-1)?.score ?? 0, days.at(-1).score);
    }
  }
});

Deno.test("Home rounds the total once to exactly four decimal places", () => {
  const at = new Date(2026, 11, 18, 12).getTime();
  assert.equal(todayScoreLabel([], at), "0.0000");
  assert.equal(todayScoreLabel([{ at, score: 12.12344 }, { at, score: .00004 }], at), "12.1235");
  assert.equal(todayScoreLabel([{ at, score: 1e-8 }], at), "0.0000");
  assert.match(todayScoreLabel([{ at, score: Number.MAX_VALUE }], at), /^\d+\.0000$/);
});

Deno.test("daily fit estimates an intercept and slope per calendar day from all 30 totals", () => {
  const at = (i) => new Date(2026, 2, 20 + i, 12).getTime();
  const fit = (score) =>
    scoreHistory(
      Array.from({ length: 30 }, (_, i) => ({ at: at(i), score: score(i) })),
      at(29),
    ).trend;
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10);
  // These residuals sum to zero and have zero covariance with day number.
  const rising = fit((i) => 4 + .5 * i + ([1, -2, 1][i] ?? 0));
  close(rising.intercept, 4);
  close(rising.slope, .5);
  close(rising.last, 18.5);
  const falling = fit((i) => 29 - i);
  close(falling.intercept, 29);
  close(falling.slope, -1);
  assert.equal(falling.last, 0);
  const sparse = fit((i) => i === 29 ? 1 : undefined);
  close(sparse.slope, 14.5 / 2247.5);
  close(sparse.intercept, 1 / 30 - 14.5 * sparse.slope);
  assert.deepEqual(fit(() => undefined), { intercept: 0, slope: 0, last: 0 });
  assert.deepEqual(fit(() => 3), { intercept: 3, slope: 0, last: 3 });
  assert.ok(Object.values(fit(() => Number.MAX_VALUE)).every(Number.isFinite));
});

Deno.test("cumulative periods include the start, exclude future touches and keep the same daily fit", () => {
  const now = new Date(2026, 0, 31, 11, 45).getTime();
  const starts = {
    today: new Date(2026, 0, 31).getTime(),
    "2d": now - 48 * hour,
    "7d": now - 168 * hour,
    "1m": new Date(2025, 11, 31, 11, 45).getTime(),
  };
  const log = Object.values(starts).flatMap((at) => [{ at: at - 1, score: 2 }, { at, score: 1 }]);
  log.push({ at: now, score: 5 }, { at: now + 1, score: 99 });
  const today = scoreHistory(log, now);
  assert.equal(today.period, "today");
  assert.equal(today.recent.at(-1).score, 6);
  for (const [period, start] of Object.entries(starts)) {
    const data = scoreHistory(log, now, period);
    assert.equal(data.start, start);
    assert.equal(data.recent[0].touch.at, start);
    assert.equal(data.recent.at(-1).score, { today: 6, "2d": 9, "7d": 12, "1m": 15 }[period]);
    assert.deepEqual(data.days, today.days);
    assert.deepEqual(data.trend, today.trend);
  }
  for (const [year, lastDay] of [[2024, 29], [2026, 28]]) {
    const march = new Date(year, 2, 31, 12, 34, 56).getTime();
    const february = new Date(year, 1, lastDay, 12, 34, 56).getTime();
    assert.equal(scoreHistory([], march, "1m").start, february);
  }
});

Deno.test("2d starts 48 elapsed hours ago and steps at each scored touch", () => {
  const now = new Date(2026, 9, 26, 13).getTime(), start = now - 48 * hour;
  const touches = [
    { at: now, score: .75, title: "Latest" },
    { at: start - 1, score: 100 },
    { at: start, score: 2, title: "First" },
    { at: start + hour, score: 1.5, title: "Second" },
    { at: start + hour, score: .25, title: "Third" },
    { at: now - 1 },
    { at: now + 1, score: 8 },
  ];
  const before = structuredClone(touches);
  const data = scoreHistory(touches, now, "2d");
  assert.equal(data.start, start);
  assert.deepEqual(data.recent, [
    { touch: touches[2], score: 2 },
    { touch: touches[3], score: 3.5 },
    { touch: touches[4], score: 3.75 },
    { touch: touches[0], score: 4.5 },
  ]);
  assert.deepEqual(touches, before);
});
