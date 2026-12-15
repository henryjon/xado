import { dot, features, scales } from "./model.ts";
import type { Curve, Model } from "./model.ts";

export type Side = {
  nid: number;
  days: number | null;
  mu: number;
  variance: number;
  decay: number | null;
};
export type Question = {
  first: Side;
  second: Side;
  key: string;
  tournament: string;
  gain: number;
  draw: number;
  probabilities: number[];
  intervals: number[][];
  fitted: number[];
};
export function ageLabel(days: number | null) {
  if (days === null) return "Constant";
  if (days === 0) return "Just touched";
  const [unit, name] = unitFor(days);
  const amount = Number((days / unit).toPrecision(2));
  return amount + " " + name + (amount === 1 ? "" : "s") + " since touch";
}
const units: [number, string][] = [
  [365, "year"],
  [30, "month"],
  [7, "week"],
  [1, "day"],
  [1 / 24, "hour"],
  [1 / 1440, "minute"],
  [1 / 86400, "second"],
];
function unitFor(d: number) {
  return units.find(([v]) => d >= v) ?? units[units.length - 1];
}
function clip(d: number) {
  return Math.min(365, Math.max(1 / 1440, d));
}
function rounded(d: number | null) {
  if (d === null) return null;
  for (let i = 0; i < 3; i++) {
    const [unit] = unitFor(d);
    d = clip(Number((d / unit).toPrecision(2)) * unit);
  }
  return d;
}
function meanDecay(c: Curve) {
  if (!c.recurring) return null;
  const total = c.mean.slice(1).reduce((a, b) => a + b, 0);
  return total ? scales.reduce((s, v, k) => s + v * c.mean[k + 1], 0) / total : 7;
}
function ages(c: Curve) {
  const scale = meanDecay(c);
  if (scale === null) return [null];
  return [
    ...new Set([
      1 / 1440,
      1 / 24,
      1,
      7,
      30,
      365,
      ...[.03, .1, .3, 1, 3, 10].map((k) => clip(k * scale)),
    ]),
  ];
}
function mixed(a: number[], m: number[][], b: number[]) {
  let value = 0;
  for (let i = 0; i < a.length; i++) {
    let row = 0;
    for (let j = 0; j < b.length; j++) row += m[i][j] * b[j];
    value += row * a[i];
  }
  return value;
}
export function outcomeProbabilities(d: number, draw: number) {
  const m = Math.max(Math.abs(d), draw),
    a = Math.exp(d - m),
    b = Math.exp(-d - m),
    c = Math.exp(draw - m);
  const z = a + b + c;
  return [a / z, b / z, c / z];
}

// Only score difference and the draw intercept enter the likelihood.
// Integrate their bivariate normal directly using stratified polar points.
function normals(n: number) {
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(-2 * Math.log((i + .5) / n)), a = 2.399963229728653 * i;
    x[i] = r * Math.cos(a);
    y[i] = r * Math.sin(a);
  }
  return { x, y };
}
const screen = normals(64), refine = normals(1024);
function h(p: number) {
  return p > 0 ? -p * Math.log(p) : 0;
}
function information(
  mean: number,
  variance: number,
  cross: number,
  draw: number,
  sd: number,
  fine: boolean,
  details?: number[][],
) {
  const { x, y } = fine ? refine : screen;
  const correlated = sd ? cross / sd : 0,
    sigma = Math.sqrt(Math.max(0, variance - correlated * correlated));
  let a = 0, b = 0, c = 0, conditional = 0;
  for (let i = 0; i < x.length; i++) {
    const d = mean + sigma * x[i] + correlated * y[i], l = draw + sd * y[i];
    const m = Math.max(Math.abs(d), l);
    const u = Math.exp(d - m), v = Math.exp(-d - m), w = Math.exp(l - m), z = u + v + w;
    a += u / z;
    b += v / z;
    c += w / z;
    conditional += Math.log(z) + ((m - d) * u + (m + d) * v + (m - l) * w) / z;
    if (details) {
      details[0].push(u / z);
      details[1].push(v / z);
      details[2].push(w / z);
    }
  }
  return Math.max(0, h(a / x.length) + h(b / x.length) + h(c / x.length) - conditional / x.length);
}
function context(curve: Curve, days: number | null, model: Model) {
  const f = features(days, curve.recurring);
  const mu = f.reduce((v, x, i) => v + x * curve.mean[i], 0);
  const cross = f.reduce((v, x, i) => v + x * dot(curve.vectors[i], model.drawVector), 0);
  return { nid: curve.nid, days, mu, variance: Math.max(0, mixed(f, curve.cov, f)), cross, f };
}
type Candidate = ReturnType<typeof context>;
function key(a: Candidate, b: Candidate) {
  return (a.nid < b.nid ? [a, b] : [b, a]).map((v) => v.nid + "@" + rounded(v.days)).join("/");
}
function cross(a: Curve, b: Curve) {
  return a.vectors.map((v) => b.vectors.map((w) => dot(v, w)));
}

// Keep the usual side ordering. A card round only needs the n-1 pairs
// containing that card, before screening ages or ranking information gain.
function* pairs(size: number, required?: number) {
  if (required !== undefined) {
    for (let peer = 0; peer < size; peer++) {
      if (peer !== required) yield [Math.max(required, peer), Math.min(required, peer)];
    }
    return;
  }
  for (let i = 1; i < size; i++) {
    for (let j = 0; j < i; j++) yield [i, j];
  }
}

export function selectQuestion(
  model: Model,
  excluded: string[],
  tournament?: string,
  requiredNid?: number,
): Question | null {
  const skip = new Set(excluded);
  const sd = Math.sqrt(dot(model.drawVector, model.drawVector));
  function gain(a: Candidate, b: Candidate, ab: number[][], fine = false) {
    const variance = a.variance + b.variance - 2 * mixed(a.f, ab, b.f);
    return information(a.mu - b.mu, variance, a.cross - b.cross, model.draw, sd, fine);
  }
  type Pair = {
    a: Candidate;
    b: Candidate;
    score: number;
    ab: number[][];
    left: Curve;
    right: Curve;
  };
  const pool: Pair[] = [];
  const groups = new Map<string, Curve[]>();
  for (const c of model.curves) {
    if (!c.tournament || (tournament !== undefined && c.tournament !== tournament)) continue;
    const group = groups.get(c.tournament) ?? [];
    group.push(c);
    groups.set(c.tournament, group);
  }
  for (const group of groups.values()) {
    const required = requiredNid === undefined
      ? undefined
      : group.findIndex((c) => c.nid === requiredNid);
    if (required === -1) continue;
    const choices = group.map((c) => ages(c).map((d) => context(c, d, model)));
    for (const [i, j] of pairs(group.length, required)) {
      const left = group[i], right = group[j], ab = cross(left, right);
      const top: Pair[] = [];
      for (const a of choices[i]) {
        for (const b of choices[j]) {
          const score = gain(a, b, ab);
          if (
            (top.length === 2 && score <= top[1].score) ||
            (pool.length === 48 && score <= pool[47].score)
          ) continue;
          if (skip.size && skip.has(key(a, b))) continue;
          top.push({ a, b, score, ab, left, right });
          top.sort((x, y) => y.score - x.score);
          top.length = Math.min(2, top.length);
        }
      }
      if (top.length) {
        pool.push(...top);
        pool.sort((x, y) => y.score - x.score);
        if (pool.length > 48) pool.length = 48;
      }
    }
  }
  let best: Pair | undefined;
  for (const p of pool) {
    let { a, b } = p;
    const consider = () => {
      const first = context(p.left, rounded(a.days), model),
        second = context(p.right, rounded(b.days), model);
      if (skip.has(key(first, second))) return;
      const score = gain(first, second, p.ab, true);
      if (!best || score > best.score) best = { ...p, a: first, b: second, score };
    };
    consider();
    // Search on log age, then round to the age shown in the question.
    if (a.days !== null || b.days !== null) {
      let score = gain(a, b, p.ab, true);
      for (let step = 1.6; step > .005; step /= 2) {
        for (const sign of [-1, 1]) {
          if (a.days !== null) {
            const trial = context(p.left, clip(a.days * Math.exp(sign * step)), model);
            const value = gain(trial, b, p.ab, true);
            if (value > score) {
              a = trial;
              score = value;
            }
          }
          if (b.days !== null) {
            const trial = context(p.right, clip(b.days * Math.exp(sign * step)), model);
            const value = gain(a, trial, p.ab, true);
            if (value > score) {
              b = trial;
              score = value;
            }
          }
        }
      }
      consider();
    }
  }
  if (!best) return null;
  return prediction(model, best.a, best.b, best.left, best.right);
}

// Re-evaluate the answered pair at its original ages using the new joint
// covariance. The next question may use different participants or ages.
export function afterAnswer(model: Model, q: Question) {
  const left = model.curves.find((c) => c.nid === q.first.nid)!;
  const right = model.curves.find((c) => c.nid === q.second.nid)!;
  return prediction(
    model,
    context(left, q.first.days, model),
    context(right, q.second.days, model),
    left,
    right,
  );
}
function prediction(model: Model, a: Candidate, b: Candidate, left: Curve, right: Curve): Question {
  const samples: number[][] = [[], [], []];
  const sd = Math.sqrt(dot(model.drawVector, model.drawVector));
  const variance = a.variance + b.variance - 2 * mixed(a.f, cross(left, right), b.f);
  const score = information(
    a.mu - b.mu,
    variance,
    a.cross - b.cross,
    model.draw,
    sd,
    true,
    samples,
  );
  const side = (s: Candidate, c: Curve) => ({
    nid: s.nid,
    mu: s.mu,
    variance: s.variance,
    days: s.days,
    decay: meanDecay(c),
  });
  return {
    first: side(a, left),
    second: side(b, right),
    gain: score,
    key: key(a, b),
    tournament: left.tournament,
    draw: model.draw,
    probabilities: samples.map((values) => values.reduce((v, x) => v + x, 0) / values.length),
    intervals: samples.map((values) => {
      values.sort((x, y) => x - y);
      return [values[51], values[972]];
    }),
    fitted: outcomeProbabilities(a.mu - b.mu, model.draw),
  };
}
