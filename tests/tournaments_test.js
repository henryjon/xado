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
  close(uncertaintyPower(new Date(2027, 6, 3)), 0);
});

Deno.test("rank tournaments from all fields by descending normalized parameter variance", () => {
  const fields = new Map([
    ["Priority", [
      { tournament: "A", variance: 50, parameters: 10 },
      { tournament: "B", variance: 20, parameters: 2 },
    ]],
    ["Mint", [{ tournament: "A", variance: 30, parameters: 4 }]],
  ]);
  const rows = rankTournaments(fields, .805);
  assert.deepEqual(rows.map((t) => [t.field, t.tournament]), [["Priority", "B"], ["Mint", "A"], [
    "Priority",
    "A",
  ]]);
  close(rows[0].score, 20 / 2 ** .805);
  assert.equal(rankTournaments(fields, 0)[0].variance, 50);
});

Deno.test("constant tournaments count the draw plus independent contrasts and omit singletons", () => {
  const { summaries } = model(
    player(1, "A"),
    player(2, "A"),
    player(3, "A"),
    player(4, "B"),
    player(5, ""),
  );
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].tournament, "A");
  assert.equal(summaries[0].parameters, 3);
  // With no observations each independent coordinate has variance 1 / .02.
  close(summaries[0].variance, 150);
});

Deno.test("ordinary decay includes folder pooling variance once and omits derived baselines", () => {
  const fit = model(player(1, "A", true), player(2, "A"));
  const [summary] = fit.summaries;
  // One draw, one free constant baseline, five weights and five pool targets.
  // The joint precision for each weight and its target is [[.22,-.2],[-.2,.22]].
  assert.equal(summary.parameters, 12);
  close(summary.variance, 50 + 25 + 10 * .22 / (.22 ** 2 - .2 ** 2));
  const pooled = model(player(1, "A", true), player(2, "A", true), player(3, "", true));
  assert.equal(pooled.summaries[0].parameters, 16);
});

Deno.test("shared decay counts one amplitude per member and four shape coordinates once", () => {
  const [summary] =
    model(player(1, "A", true, "A"), player(2, "A", true, "A"), player(3, "", true, "A")).summaries;
  assert.equal(summary.parameters, 7);
  // Draw and four orthogonal shape directions, then the two amplitude
  // directions. The amplitude contrast also affects the centred baselines.
  close(summary.variance, 50 + 4 * 50 + 50 + 1 / .12);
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
    close(full.summaries[0].variance, halves.summaries[0].variance);
    assert.ok(old.summaries[0].variance > full.summaries[0].variance);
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
    after.summaries.find((t) => t.tournament === "B").variance <
      before.summaries.find((t) => t.tournament === "B").variance,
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
