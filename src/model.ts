// Freshness is modelled using a baseline and decay weights.
// The optimiser uses one non-negative component per shared participant
// plus five non-negative common components. Their sums are the weights.
const folderPenalty = .01;
const poolingPenalty = .1;
export const scales = [1 / 24, 1, 7, 30, 365];
export const labels = [
  "baseline",
  "decay_0.041666667d",
  "decay_1d",
  "decay_7d",
  "decay_30d",
  "decay_365d",
];
export interface Player {
  nid: number;
  folder: string;
  tournament: string;
  shared: string;
  recurring: boolean;
  initial: number[];
}
export interface Answer {
  a: number;
  b: number;
  ageA: number | null;
  ageB: number | null;
  outcome: "first" | "second" | "draw";
  weight: number;
  date: string;
}
export interface Problem {
  players: Player[];
  answers: Answer[];
  draw: number;
}
export type TournamentVariance = { tournament: string; variance: number; parameters: number };
export type Vector = Float64Array;
export function dot(a: Vector, b: Vector) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
function add(a: Vector, b: Vector, k: number) {
  for (let i = 0; i < a.length; i++) a[i] += k * b[i];
}

// Projected limited-memory BFGS with an Armijo search on the feasible
// segment. The active set is re-evaluated after every accepted step.
function minimize(start: Vector, positive: boolean[], evaluate: (x: Vector, g: Vector) => number) {
  const n = start.length, history: { s: Vector; y: Vector; rho: number; alpha: number }[] = [];
  let x = start.slice(), g = new Float64Array(n), loss = evaluate(x, g);
  let scale = 1;
  let residual = Infinity;
  for (let iter = 0; iter < 2000; iter++) {
    const projected = g.slice();
    residual = 0;
    for (let i = 0; i < n; i++) {
      if (positive[i] && x[i] <= 1e-11 && g[i] > 0) projected[i] = 0;
      residual = Math.max(residual, Math.abs(projected[i]));
    }
    if (!Number.isFinite(loss + residual)) {
      throw new Error("Model inputs produced an invalid score.");
    }
    if (residual < 1e-6) return { x, g, loss, residual, iter };
    const direction = projected.slice();
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      h.alpha = h.rho * dot(h.s, direction);
      add(direction, h.y, -h.alpha);
    }
    for (let i = 0; i < n; i++) direction[i] *= scale;
    for (const h of history) add(direction, h.s, h.alpha - h.rho * dot(h.y, direction));
    for (let i = 0; i < n; i++) {
      direction[i] *= -1;
      if (positive[i]) direction[i] = projected[i] === 0 ? 0 : Math.max(-x[i], direction[i]);
    }
    const next = new Float64Array(n), ng = new Float64Array(n);
    let newLoss = Infinity, accepted = false;
    for (let attempt = 0; attempt < 2 && !accepted; attempt++) {
      if (attempt) {
        history.length = 0;
        for (let i = 0; i < n; i++) {
          direction[i] = positive[i]
            ? Math.max(-x[i], -scale * projected[i])
            : -scale * projected[i];
        }
      }
      const slope = dot(g, direction);
      if (slope >= 0) continue;
      for (let step = 1; step > 1e-14; step *= 0.5) {
        for (let i = 0; i < n; i++) next[i] = x[i] + step * direction[i];
        newLoss = evaluate(next, ng);
        if (newLoss <= loss + 1e-4 * step * slope + 1e-12) {
          accepted = true;
          break;
        }
      }
    }
    if (!accepted) break;
    const s = next.slice(), y = ng.slice();
    add(s, x, -1);
    add(y, g, -1);
    const sy = dot(s, y);
    if (sy > 1e-16) {
      scale = sy / dot(y, y);
      if (history.length >= 30) history.shift();
      history.push({ s, y, rho: 1 / sy, alpha: 0 });
    }
    x = next;
    g = ng;
    loss = newLoss;
  }
  if (residual > 1e-5) {
    throw new Error("The model did not converge. Your previous scores are unchanged.");
  }
  return { x, g, loss, residual, iter: 2000 };
}
export function features(days: number | null, recurring: boolean) {
  return recurring ? [1, ...scales.map((t) => days === null ? 0 : -Math.exp(-days / t))] : [1];
}
function groups(players: Player[], key: (p: Player) => string) {
  const map = new Map<string, number[]>();
  players.forEach((p, i) => {
    const name = key(p);
    if (!name) return;
    const group = map.get(name) ?? [];
    group.push(i);
    map.set(name, group);
  });
  return Array.from(map.values());
}
export function fitModel(input: Problem) {
  const { players, answers } = input;
  const n = players.length;
  const pos = new Map(players.map((p, i) => [p.nid, i]));
  const latest = players.map(() => "");
  const rows = answers.map((row) => {
    const i = pos.get(row.a), j = pos.get(row.b);
    if (i === undefined || j === undefined) throw new Error("Missing historical participant.");
    if (row.date > latest[i]) latest[i] = row.date;
    if (row.date > latest[j]) latest[j] = row.date;
    return {
      i: i * 6,
      j: j * 6,
      a: features(row.ageA, players[i].recurring),
      b: features(row.ageB, players[j].recurring),
      weight: row.weight,
      chosen: row.outcome === "first" ? 1 : row.outcome === "second" ? -1 : 0,
      dd: 0,
      dc: 0,
      cc: 0,
    };
  });
  const start = [input.draw], positive = [false];
  function coord(value: number, nonnegative = false) {
    positive.push(nonnegative);
    return start.push(nonnegative ? Math.max(0, value) : value) - 1;
  }
  const baseline = players.map((p) =>
    !p.recurring || !p.tournament ? coord(p.initial[0] ?? 0) : -1
  );
  const weights = players.map((p) =>
    p.recurring ? scales.map((_, k) => p.initial[k + 1] ?? 0) : []
  );
  const shared = groups(players, (p) => p.recurring ? p.shared : "");
  const pools = groups(players, (p) => p.recurring && !p.shared ? p.folder || "unknown" : "");
  const tournaments = groups(players, (p) => p.tournament).map((ids) => ({
    ids,
    rec: ids.filter((i) => players[i].recurring),
  }));
  const co = players.map((p) => p.recurring ? [] as number[] : []);
  const common = players.map(() => [] as number[]);
  for (const ids of pools) for (const i of ids) co[i] = weights[i].map((w) => coord(w, true));
  for (const ids of shared) {
    const offset = weights[ids[0]], low = Math.min(...offset);
    const h = offset.map((w) => coord(w - low, true));
    for (const i of ids) {
      co[i] = Array(5).fill(coord(Math.min(...weights[i]), true));
      common[i] = h;
    }
  }
  const size = start.length;
  const values = new Float64Array(6 * n), grad = new Float64Array(6 * n);
  // Baseline sums vanish per current tournament. Recurring participants
  // start together at touch age zero. Historical participants are uncentred.
  function forward(x: Vector) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < co[i].length; k++) {
        const w = x[co[i][k]] + (common[i].length ? x[common[i][k]] : 0);
        values[6 * i + k + 1] = w;
        sum += w;
      }
      values[6 * i] = baseline[i] < 0 ? sum : x[baseline[i]];
    }
    for (const { ids, rec } of tournaments) {
      const adjust = rec.length ? rec : ids;
      let sum = 0;
      for (const i of ids) sum += values[i * 6];
      for (const i of adjust) values[i * 6] -= sum / adjust.length;
    }
  }
  function backward(g: Vector) {
    for (const { ids, rec } of tournaments) {
      const adjust = rec.length ? rec : ids;
      let sum = 0;
      for (const i of adjust) sum += grad[6 * i];
      for (const i of ids) grad[6 * i] -= sum / adjust.length;
    }
    for (let i = 0; i < n; i++) {
      const base = grad[i * 6];
      if (baseline[i] >= 0) g[baseline[i]] += base;
      for (let k = 0; k < co[i].length; k++) {
        const v = grad[6 * i + k + 1] + (baseline[i] < 0 ? base : 0);
        g[co[i][k]] += v;
        if (common[i].length) g[common[i][k]] += v;
      }
    }
  }
  // With Hessian=true x is a direction. Use the cached multinomial
  // covariance at the solution to multiply by the exact loss Hessian.
  function evaluate(x: Vector, g: Vector, hessian = false) {
    forward(x);
    g.fill(0);
    let loss = 0.01 * x[0] * x[0];
    g[0] = 0.02 * x[0];
    for (let i = 0; i < values.length; i++) {
      grad[i] = .02 * values[i];
      loss += .01 * values[i] * values[i];
    }
    // Analytically eliminate the five exact-folder pooling targets.
    for (const ids of pools) {
      for (let k = 1; k <= 5; k++) {
        let sum = 0;
        for (const i of ids) sum += values[6 * i + k];
        const target = sum / (ids.length + folderPenalty / poolingPenalty);
        loss += folderPenalty * target * target;
        for (const i of ids) {
          const delta = values[6 * i + k] - target;
          loss += poolingPenalty * delta * delta;
          grad[6 * i + k] += 2 * poolingPenalty * delta;
        }
      }
    }
    for (const r of rows) {
      let d = values[r.i] - values[r.j];
      for (let k = 1; k < r.a.length; k++) d += r.a[k] * values[r.i + k];
      for (let k = 1; k < r.b.length; k++) d -= r.b[k] * values[r.j + k];
      let e: number;
      if (hessian) {
        e = r.dd * d + r.dc * x[0];
        g[0] += r.dc * d + r.cc * x[0];
      } else {
        const m = Math.max(Math.abs(d), x[0]);
        const a = Math.exp(d - m), b = Math.exp(-d - m), c = Math.exp(x[0] - m), z = a + b + c;
        const mean = (a - b) / z, draw = c / z;
        // Weight the likelihood, its gradient and the cached curvature once.
        // The regularisation and folder pooling above stay fixed as evidence ages.
        const w = r.weight;
        loss += w * (m + Math.log(z) - (r.chosen ? r.chosen * d : x[0]));
        e = w * (mean - r.chosen);
        g[0] += w * (draw - (r.chosen ? 0 : 1));
        r.dd = w * ((a + b) / z - mean * mean);
        r.dc = -w * mean * draw;
        r.cc = w * draw * (1 - draw);
      }
      for (let k = 0; k < r.a.length; k++) grad[r.i + k] += e * r.a[k];
      for (let k = 0; k < r.b.length; k++) grad[r.j + k] -= e * r.b[k];
    }
    backward(g);
    return loss;
  }
  const fitted = minimize(new Float64Array(start), positive, evaluate);
  const { x, g } = fitted;
  evaluate(x, g);
  const means = players.map((p, i) =>
    Array.from(values.slice(i * 6, i * 6 + (p.recurring ? 6 : 1)))
  );
  // Remove the redundant common shift in centred and additive groups.
  // Bound coordinates with a positive multiplier have zero local variance.
  const fixed = new Set<number>();
  for (let i = 0; i < size; i++) if (positive[i] && x[i] < 1e-9 && g[i] > 1e-5) fixed.add(i);
  for (const { ids, rec } of tournaments) if (!rec.length) fixed.add(baseline[ids[0]]);
  for (const ids of shared) {
    const group = [...common[ids[0]], ...ids.map((i) => co[i][0])];
    if (!group.some((k) => fixed.has(k))) fixed.add(group[0]);
  }
  const free = start.map((_, i) => i).filter((i) => !fixed.has(i));
  const L: Vector[] = [];
  const column = new Float64Array(size), tmp = new Float64Array(size);
  for (let i = 0; i < free.length; i++) {
    column[free[i]] = 1;
    evaluate(column, tmp, true);
    column[free[i]] = 0;
    const row = new Float64Array(i + 1);
    for (let j = 0; j <= i; j++) {
      let v = tmp[free[j]];
      const other = j === i ? row : L[j];
      for (let k = 0; k < j; k++) v -= row[k] * other[k];
      row[j] = j === i ? Math.sqrt(v) : v / other[j];
    }
    if (!(row[i] > 0)) throw new Error("Could not estimate model uncertainty.");
    L.push(row);
  }
  // For H=LL', dot(L^-1 a, L^-1 b) = a' H^-1 b. Keep only the
  // projections needed by the current question, never sync the dense H.
  function whiten(at: number) {
    grad.fill(0);
    tmp.fill(0);
    if (at < 0) tmp[0] = 1;
    else {
      grad[at] = 1;
      backward(tmp);
    }
    const z = new Float64Array(free.length);
    for (let i = 0; i < free.length; i++) {
      const row = L[i];
      let v = tmp[free[i]];
      for (let j = 0; j < i; j++) v -= row[j] * z[j];
      z[i] = v / row[i];
    }
    return z;
  }
  const drawVector = whiten(-1);
  const curves = players.map((p, i) => {
    const vectors = p.tournament ? means[i].map((_, k) => whiten(6 * i + k)) : [];
    const cov = vectors.map((v) => vectors.map((w) => dot(v, w)));
    return { ...p, mean: means[i], vectors, cov, last: latest[i] };
  });
  // The selector uses the trace in the independent parameter basis.
  // Card-level covariance alone omits the draw, pool targets and cross terms.
  const summaries: TournamentVariance[] = [];
  const drawVariance = dot(drawVector, drawVector);
  const poolMembers = new Map(pools.map((ids) => [players[ids[0]].folder, ids]));
  const sharedSize = new Map(shared.map((ids) => [players[ids[0]].shared, ids.length]));
  function folderVariance(folder: string) {
    const ids = poolMembers.get(folder)!;
    // Undo the analytical elimination above. For each timescale add the
    // conditional variance of the folder mean and the variance of its prediction.
    // The latter includes covariance with former members of this folder.
    const precision = 2 * (folderPenalty + poolingPenalty * ids.length);
    const coefficient = 2 * poolingPenalty / precision;
    let variance = scales.length / precision;
    for (let k = 1; k <= scales.length; k++) {
      const v = new Float64Array(free.length);
      for (const i of ids) add(v, curves[i].vectors[k] ?? whiten(6 * i + k), coefficient);
      variance += dot(v, v);
    }
    return variance;
  }
  for (const { ids, rec } of tournaments) {
    if (ids.length < 2) continue;
    // One global draw coordinate. For constant-only tournaments the n
    // centred baselines have n-1 orthonormal coordinates with the same trace.
    let parameters = 1 + ids.length - rec.length - (rec.length ? 0 : 1);
    let variance = drawVariance;
    const folders = new Set<string>(), shapes = new Set<string>();
    for (const i of ids) {
      const c = curves[i];
      if (!c.recurring) {
        variance += c.cov[0][0];
        continue;
      }
      // Recurring baselines are derived. Only count their weight coordinates.
      let trace = 0;
      for (let k = 1; k <= scales.length; k++) trace += c.cov[k][k];
      if (!c.shared) {
        parameters += scales.length;
        variance += trace;
        folders.add(c.folder);
        continue;
      }
      // Project onto the unit all-ones vector for this member's amplitude.
      // The orthogonal remainder is one copy of the common shape divided
      // by group size, including historical members still sharing the shape.
      let amplitude = 0;
      for (let k = 1; k <= scales.length; k++) {
        for (let j = 1; j <= scales.length; j++) amplitude += c.cov[k][j] / scales.length;
      }
      variance += amplitude;
      parameters++;
      if (!shapes.has(c.shared)) {
        shapes.add(c.shared);
        parameters += scales.length - 1;
        variance += Math.max(0, trace - amplitude) * sharedSize.get(c.shared)!;
      }
    }
    for (const folder of folders) {
      parameters += scales.length;
      variance += folderVariance(folder);
    }
    if (!Number.isFinite(variance) || variance < 0) throw new Error("Invalid tournament variance.");
    summaries.push({ tournament: players[ids[0]].tournament, parameters, variance });
  }
  return {
    curves,
    summaries,
    draw: x[0],
    drawVector,
    loss: fitted.loss / Math.max(1, rows.reduce((sum, r) => sum + r.weight, 0)),
    gradient: fitted.residual,
    iterations: fitted.iter,
    count: rows.length,
  };
}
export type Model = ReturnType<typeof fitModel>;
export type Curve = Model["curves"][number];
