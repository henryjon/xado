import assert from "node:assert/strict";
import { rankTournaments, uncertaintyPower } from "../dist/competitions.js";
import { fitModel } from "../dist/model.js";
import { fit } from "../dist/actions.js";

function player(nid, tournament, recurring = false, shared = "") {
  return { nid, tournament, recurring, shared, folder: "Pool", initial: [] };
}
function model(...players) {
  return fitModel({ players, answers: [], draw: 0 });
}
function close(value, expected) {
  assert.ok(Math.abs(value - expected) < 1e-8, value + " vs " + expected);
}

Deno.test("the exponent follows local calendar days and stops at zero", () => {
  close(uncertaintyPower(new Date(2026, 10, 3)), 1);
  close(uncertaintyPower(new Date(2026, 11, 12, 0, 0)), .805);
  close(uncertaintyPower(new Date(2026, 11, 12, 23, 59)), .805);
  close(uncertaintyPower(new Date(2026, 11, 13)), .8);
  close(uncertaintyPower(new Date(2026, 11, 16)), .785);
  close(uncertaintyPower(new Date(2027, 6, 3)), 0);
});

function ranked(result, now = 0) {
  return rankTournaments(new Map([["Priority", result.summaries]]), .785, now);
}

Deno.test("rank all fields by total current rating variance normalized by entry count", () => {
  const entries = (n, v) => Array(n).fill({ recurring: false, cov: [[v]] });
  const fields = new Map([
    ["Priority", [
      { tournament: "A", entries: entries(10, 5) },
      { tournament: "B", entries: entries(2, 10) },
    ]],
    ["Mint", [{ tournament: "A", entries: entries(4, 7.5) }]],
  ]);
  const rows = rankTournaments(fields, .805);
  assert.deepEqual(rows.map((t) => [t.field, t.tournament]), [["Priority", "B"], ["Mint", "A"], [
    "Priority",
    "A",
  ]]);
  close(rows[0].score, 20 / 2 ** .805);
  assert.equal(rankTournaments(fields, 0)[0].variance, 50);
});

Deno.test("count centred ratings once and omit the draw, singletons and past participants", () => {
  const rows = ranked(model(
    player(1, "A"),
    player(2, "A"),
    player(3, "A"),
    player(4, "B"),
    player(5, ""),
  ));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tournament, "A");
  assert.equal(rows[0].cards, 3);
  // Three centred baselines have two independent directions of variance 1 / .02.
  close(rows[0].variance, 100);
  close(rows[0].score, 100 / 3 ** .785);
});

Deno.test("a cached tournament follows current touch age and includes baseline/decay covariance", () => {
  const day = 86400000;
  // Baseline and one-day weight have the same uncertainty, perfectly correlated.
  const v = [1, 0, 1, 0, 0, 0];
  const cov = v.map((x) => v.map((y) => x * y));
  const entries = [
    { recurring: true, cov, lastTouch: day },
    { recurring: true, cov },
    { recurring: false, cov: [[3]], lastTouch: day },
  ];
  const result = { summaries: [{ tournament: "A", entries }] };
  const expected = 3 + (1 - Math.exp(-7)) ** 2;
  close(ranked(result, day)[0].variance, expected);
  close(ranked(result, 2 * day)[0].variance, expected + (1 - Math.exp(-1)) ** 2);
});

Deno.test("pooling and shared decay each yield one current rating per active participant", () => {
  for (const shared of ["", "A"]) {
    const fit = model(
      player(1, "A", true, shared),
      player(2, "A", true, shared),
      player(3, "", true, shared),
    );
    const [row] = ranked(fit);
    assert.equal(row.cards, 2);
    const f = [1, ...[1 / 24, 1, 7, 30, 365].map((t) => -Math.exp(-7 / t))];
    const expected = fit.curves.slice(0, 2).reduce((sum, c) => {
      const projection = c.vectors[0].map((_, j) =>
        f.reduce((s, x, k) => s + x * c.vectors[k][j], 0)
      );
      return sum + projection.reduce((s, x) => s + x * x, 0);
    }, 0);
    close(row.variance, expected);
  }
});

Deno.test("two half-weight observations equal one full observation for fitting and uncertainty", () => {
  const players = [player(1, "A"), player(2, "A")];
  const compare = (outcome, weights) =>
    fitModel({
      players,
      draw: 0,
      answers: weights.map((weight) => ({
        a: 1,
        b: 2,
        ageA: null,
        ageB: null,
        date: "2026-01-01",
        outcome,
        weight,
      })),
    });
  for (const outcome of ["first", "second", "draw"]) {
    const full = compare(outcome, [1]);
    const halves = compare(outcome, [.5, .5]);
    const old = compare(outcome, [.5]);
    close(full.loss, halves.loss);
    close(full.draw, halves.draw);
    close(full.curves[0].mean[0], halves.curves[0].mean[0]);
    close(full.curves[0].cov[0][0], halves.curves[0].cov[0][0]);
    close(ranked(full)[0].variance, ranked(halves)[0].variance);
    assert.ok(ranked(old)[0].variance > ranked(full)[0].variance);
    assert.equal(halves.count, 2);
  }
});

Deno.test("selection, skip, answer and exhaustion stay in one tournament while the full field refits", async () => {
  const players = [player(1, "A"), player(2, "A"), player(3, "B"), player(4, "B"), player(5, "B")];
  const request = {
    field: "Priority",
    input: { players, answers: [], draw: 0 },
    tournament: "B",
    exclude: [],
    ask: true,
  };
  const before = await fit(request);
  const q = before.question;
  assert.equal(q.tournament, "B");
  const skip = await fit({ ...request, exclude: [q.key] });
  assert.equal(skip.question.tournament, "B");
  assert.notEqual(skip.question.key, q.key);
  const answer = {
    a: q.first.nid,
    b: q.second.nid,
    ageA: null,
    ageB: null,
    outcome: "first",
    weight: 1,
    date: "2026-12-12",
  };
  const after = await fit({
    ...request,
    previous: q,
    input: { ...request.input, answers: [answer] },
    exclude: [q.key, skip.question.key],
  });
  assert.equal(after.fits.length, 5);
  assert.equal(after.summaries.length, 2);
  assert.equal(after.question.tournament, "B");
  assert.ok(
    ranked(after).find((t) => t.tournament === "B").variance <
      ranked(before).find((t) => t.tournament === "B").variance,
  );
  const exhausted = await fit({
    ...request,
    exclude: [q.key, skip.question.key, after.question.key],
  });
  assert.equal(exhausted.question, null);
  assert.equal((await fit({ ...request, tournament: "gone" })).question, null);
});

Deno.test("a required participant restricts only pair selection, including after skips and exhaustion", async () => {
  const players = [
    player(1, "A"),
    player(2, "A"),
    player(3, "B"),
    player(4, "B"),
    player(5, "B"),
    player(6, ""),
  ];
  const request = {
    field: "Priority",
    input: { players, answers: [], draw: 0 },
    tournament: "B",
    requiredNid: 4,
    exclude: [],
    ask: true,
  };
  const first = await fit(request);
  const second = await fit({ ...request, exclude: [first.question.key] });
  const pairs = [first, second].map((r) => [r.question.first.nid, r.question.second.nid]);
  assert.deepEqual(pairs.sort(), [[4, 3], [5, 4]]);
  const exclude = [first.question.key, second.question.key];
  assert.equal((await fit({ ...request, exclude })).question, null);
  const normal = await fit({ ...request, requiredNid: undefined, exclude });
  assert.deepEqual([normal.question.first.nid, normal.question.second.nid], [5, 3]);
  assert.deepEqual(first.fits, normal.fits);
  assert.deepEqual(first.summaries, normal.summaries);
  for (const requiredNid of [1, 6, 99]) {
    assert.equal((await fit({ ...request, requiredNid })).question, null);
  }
});
