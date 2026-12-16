import assert from "node:assert/strict";
import { problem, rankTournaments } from "../dist/competitions.js";
import { fitModel } from "../dist/model.js";
import { afterAnswer, selectQuestion } from "../dist/questions.js";
import { indexLibrary } from "../dist/storage.js";
import { fixture } from "./fixture.js";

const day = 86400000;

// Each row is a rating's loadings on independent standard normals.
// This lets us exercise arbitrary joint covariance without training on answers.
function curve(nid, rows, tournament = "T") {
  const vectors = rows.map((row) => Float64Array.from(row));
  return {
    nid,
    tournament,
    vectors,
    recurring: rows.length > 1,
    mean: rows.map(() => 0),
    cov: rows.map((a) => rows.map((b) => a.reduce((s, x, i) => s + x * b[i], 0))),
  };
}
function example(curves, ratingPower = 2, draw = [0, 0, 0]) {
  return { curves, now: 10 * day, ratingPower, drawVector: Float64Array.from(draw), draw: 0 };
}
function question(model, first = 1, second = 2, days = null) {
  return afterAnswer(model, { first: { nid: first, days }, second: { nid: second, days: null } });
}
function close(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) < tolerance, actual + " vs " + expected);
}

Deno.test("the powered sum reproduces the newcomer example and can change the winning pair", () => {
  const curves = [curve(1, [[4, 0, 0]]), curve(2, [[0, 4, 0]]), curve(3, [[0, 0, .5]])];
  const linear = example(curves, 1), squared = example(curves, 2);
  // Reference values from direct integration over two independent normal
  // ratings with the A/B/Draw likelihood and a fixed zero draw logit.
  close(question(linear).gain, 10.40251, .06);
  close(question(linear, 1, 3).gain, 10.00464, .06);
  const individual = question(linear).gain / 2;
  for (const p of [1, 1.5, 2, 3]) {
    close(question(example(curves, p)).gain, 2 * individual ** p);
  }
  assert.equal(selectQuestion(linear, []).key, "1@null/2@null");
  assert.ok(selectQuestion(squared, []).key.includes("3@null"));
  // Both unscaled sums overflow at this power. The larger one must still win.
  assert.ok(selectQuestion(example(curves, 1000), []).key.includes("3@null"));
  const pair = selectQuestion(squared, [], "T", 1);
  assert.equal(pair.key, "1@null/3@null");
  close(pair.gain, question(squared, 1, 3).gain);
  assert.equal(selectQuestion(squared, [pair.key], "T", 1).key, "1@null/2@null");
});

Deno.test("score includes correlated third parties once each and only in this tournament", () => {
  const a = curve(1, [[1, 0, 0]]), b = curve(2, [[0, 1, 0]]);
  const original = question(example([a, b])).gain;
  assert.ok(original > 0);
  // A third rating with twice A's loading has four times its variance
  // reduction. With p=2 the ratio of the two objectives is (1+1+16)/2.
  const related = curve(3, [[2, 0, 0]]);
  close(question(example([a, b, related])).gain, 9 * original);
  for (const name of ["", "other"]) {
    close(question(example([a, b, { ...related, tournament: name }])).gain, original);
  }
  // Pure common uncertainty cancels out of the comparison.
  const shared = example([curve(1, [[1, 0, 0]]), curve(2, [[1, 0, 0]])]);
  close(question(shared).gain, 0);
});

Deno.test("the draw can inform another entry, and reversing A and B preserves the gain", () => {
  const a = curve(1, [[1, 0, 0]]), b = curve(2, [[0, 1, 0]]);
  a.mean[0] = 1;
  const draw = [.1, .3, 1];
  const model = example([a, b, curve(3, [[0, 0, 2]])], 2, draw);
  const q = question(model);
  assert.ok(q.gain > question(example([a, b], 2, draw)).gain);
  const reversed = question(model, 2, 1);
  close(q.gain, reversed.gain);
  close(q.probabilities[0], reversed.probabilities[1]);
  close(q.probabilities[2], reversed.probabilities[2]);
});

Deno.test("question touch ages are free while the objective uses each actual age", () => {
  // The recurring rating equals (1 - exp(-t)) Z, where t is in days.
  const zero = [0, 0, 0], v = [1, 0, 0];
  const a = curve(1, [v, zero, v, zero, zero, zero]), b = curve(2, [zero]);
  a.lastTouch = 10 * day;
  const model = example([a, b]);
  const just = question(model, 1, 2, 30);
  close(just.gain, 0);
  const later = question({ ...model, now: 11 * day }, 1, 2, 30);
  assert.ok(later.gain > 0);
  assert.deepEqual(just.probabilities, later.probabilities);
  delete a.lastTouch;
  close(
    question(model, 1, 2, 30).gain,
    later.gain * ((1 - Math.exp(-7)) / (1 - Math.exp(-1))) ** 4,
  );
  const pair = selectQuestion(model, []);
  assert.equal(pair.first.days, null);
  assert.ok(pair.second.days > 0);
  assert.notEqual(pair.second.days, 7);
});

Deno.test("changing p updates tournament scores without changing the fit", () => {
  const data = fixture();
  data.notes[0].recurring = true;
  const now = 2 * day;
  const before = problem(indexLibrary(data), "Priority", undefined, now);
  assert.equal(before.ratingPower, 2);
  assert.equal(before.players[0].lastTouch, day);
  data.info.ratingPower = 1.5;
  const after = problem(indexLibrary(data), "Priority", undefined, now);
  const base = fitModel(before), updated = fitModel(after);
  assert.equal(updated.ratingPower, 1.5);
  assert.equal(updated.now, now);
  assert.deepEqual(updated.curves, base.curves);
  const rows = (m) => rankTournaments(new Map([["Priority", m.summaries]]), m.ratingPower, now);
  assert.deepEqual(base.summaries, updated.summaries);
  assert.ok(rows(updated)[0].score > rows(base)[0].score);
});

Deno.test("a Uniform folder is one target at its own touch age, regardless of its children", () => {
  const data = fixture();
  const outside = structuredClone(data.notes[1]);
  outside.id = 3;
  outside.schedules[0].folderId = 1;
  data.notes.push(outside);
  data.info.count++;
  data.folders[1].parameters.branch = "one";
  data.folders[1].metadata = {
    ...structuredClone(data.notes[1]),
    id: 4,
    states: [],
    recurring: true,
    touches: [3 * day],
  };
  const input = problem(indexLibrary(data), "Priority", undefined, 5 * day);
  const entries = input.players.filter((p) => p.tournament);
  assert.deepEqual(entries.map((p) => p.nid), [3, 4]);
  assert.equal(entries[1].lastTouch, 3 * day);
  const { summaries } = fitModel(input);
  const [row] = rankTournaments(new Map([["Priority", summaries]]), input.ratingPower, 5 * day);
  assert.equal(row.cards, 2);
  assert.equal(summaries[0].entries.filter((e) => e.recurring).length, 1);
  assert.ok(row.score > 0);
});
