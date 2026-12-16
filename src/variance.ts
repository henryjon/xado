import { currentFeatures, dot, mixed } from "./model.ts";
import type { Curve, Model, Vector } from "./model.ts";

// Mirror each point in X so swapping A and B leaves the score unchanged.
// Standardise the finite grid so even the fast screen has unit covariance.
function normals(n: number) {
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i += 2) {
    const r = Math.sqrt(-2 * Math.log((i + 1) / n)), a = 2.399963229728653 * (i / 2);
    x[i] = r * Math.cos(a);
    x[i + 1] = -x[i];
    y[i] = y[i + 1] = r * Math.sin(a);
  }
  function standardise(v: Vector) {
    const mean = v.reduce((s, z) => s + z, 0) / n;
    for (let i = 0; i < n; i++) v[i] -= mean;
    const scale = Math.sqrt(n / dot(v, v));
    for (let i = 0; i < n; i++) v[i] *= scale;
  }
  standardise(y);
  standardise(x);
  return { x, y };
}

const screen = normals(64), refine = normals(1024);

function grid(points: typeof screen, draw: number, sd: number) {
  // The draw logit is common to all candidates in the field.
  return { ...points, drawOdds: points.y.map((y) => Math.exp(draw + sd * y)) };
}

// Only the score difference D and draw logit L enter the likelihood.
// Write D = mean + sigma*X + correlated*Y and L = draw + sd*Y.
// For each possible answer, integrate its probability and first moments.
// The result is the covariance of E[(X,Y) | answer], a 2x2 matrix shared
// by every rating target. No per-answer or per-target refits are needed.
function outcomeMoments(
  mean: number,
  sigma: number,
  correlated: number,
  { x, y, drawOdds }: ReturnType<typeof grid>,
  samples?: number[][],
) {
  let a = 0, b = 0, c = 0, ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0;
  for (let i = 0; i < x.length; i++) {
    const d = mean + sigma * x[i] + correlated * y[i];
    // Divide the three softmax weights by exp(|d|), using one exponential.
    const t = Math.exp(-Math.abs(d)), other = t * t, tie = t * drawOdds[i];
    const win = 1 / (1 + other + tie);
    const pa = d >= 0 ? win : other * win, pb = d >= 0 ? other * win : win, pc = tie * win;
    a += pa;
    ax += pa * x[i];
    ay += pa * y[i];
    b += pb;
    bx += pb * x[i];
    by += pb * y[i];
    c += pc;
    cx += pc * x[i];
    cy += pc * y[i];
    if (samples) {
      samples[0].push(pa);
      samples[1].push(pb);
      samples[2].push(pc);
    }
  }
  // An outcome whose probability underflows to zero contributes nothing.
  const n = x.length;
  return {
    xx: (ax * ax / (a || 1) + bx * bx / (b || 1) + cx * cx / (c || 1)) / n,
    xy: (ax * ay / (a || 1) + bx * by / (b || 1) + cx * cy / (c || 1)) / n,
    yy: (ay * ay / (a || 1) + by * by / (b || 1) + cy * cy / (c || 1)) / n,
  };
}

function combine(vectors: Vector[], f: number[]) {
  if (f.length === 1) return vectors[0];
  const result = new Float64Array(vectors[0].length);
  for (let k = 0; k < f.length; k++) {
    const v = vectors[k];
    for (let j = 0; j < v.length; j++) result[j] += f[k] * v[j];
  }
  return result;
}

type Candidate = {
  mu: number;
  variance: number;
  cross: number;
  f: number[];
  targets: Vector;
};

// One target per eligible entry at its actual touch age. A candidate may
// ask about any age. Dot products in the fitted model's whitened basis
// capture the full joint covariance, including shared parameters.
export function varianceObjective(model: Model, group: Curve[]) {
  const targets = group.map((c) => combine(c.vectors, currentFeatures(c, model.now)));
  const sd = Math.sqrt(dot(model.drawVector, model.drawVector));
  const coarse = grid(screen, model.draw, sd), fineGrid = grid(refine, model.draw, sd);
  const draw = Float64Array.from(targets, (v) => sd ? dot(v, model.drawVector) / sd : 0);
  const basis = new Map<Curve, Vector[]>();
  function project(c: Curve, f: number[]) {
    let projections = basis.get(c);
    if (!projections) {
      projections = c.vectors.map((v) => Float64Array.from(targets, (t) => dot(v, t)));
      basis.set(c, projections);
    }
    return combine(projections, f);
  }

  // Compare log(sum of reductions^p) to keep large powers distinguishable.
  // The common p=1 and p=2 cases can sum directly without exponentiation.
  const p = model.ratingPower;
  const reductions = new Float64Array(group.length);
  function logGain(
    a: Candidate,
    b: Candidate,
    ab: number[][],
    fine = false,
    samples?: number[][],
  ) {
    const variance = a.variance + b.variance - 2 * mixed(a.f, ab, b.f);
    const correlated = sd ? (a.cross - b.cross) / sd : 0;
    const sigma = Math.sqrt(Math.max(0, variance - correlated * correlated));
    const { xx, xy, yy } = outcomeMoments(
      a.mu - b.mu,
      sigma,
      correlated,
      fine ? fineGrid : coarse,
      samples,
    );
    // Total variance: expected reduction for T is Var(E[T | answer]).
    // Gaussian conditioning makes the change in mean a linear combination
    // of the two conditional means above, with coefficients Cov(T,X/Y).
    let sum = 0, largest = 0;
    for (let i = 0; i < draw.length; i++) {
      const y = draw[i];
      const x = sigma ? (a.targets[i] - b.targets[i] - correlated * y) / sigma : 0;
      const reduction = Math.max(0, xx * x * x + 2 * xy * x * y + yy * y * y);
      if (p === 2) sum += reduction * reduction;
      else if (p === 1) sum += reduction;
      else {
        reductions[i] = reduction;
        largest = Math.max(largest, reduction);
      }
    }
    if (!largest) return Math.log(sum);
    for (let i = 0; i < reductions.length; i++) sum += (reductions[i] / largest) ** p;
    return p * Math.log(largest) + Math.log(sum);
  }
  return { project, logGain };
}
