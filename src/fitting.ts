import { fitModel, labels, scales } from "./model.ts";
import type { FitCheckpoint, FitProgress } from "./model.ts";
import { afterAnswer, selectQuestion } from "./questions.ts";
import type { Request, Result } from "./competitions.ts";

export function runFit(
  { input, exclude, ask, previous, tournament, requiredNid }: Request,
  beforeSelection?: () => void,
  checkpoint?: FitCheckpoint,
  progress?: FitProgress,
): Result {
  const model = fitModel(input, checkpoint, progress);
  const { draw, count, loss, gradient } = model;
  const fits = model.curves.filter((c) => c.tournament).map((c) => {
    const covariance = Object.fromEntries(
      c.cov.map((row, i) => [labels[i], Object.fromEntries(row.map((x, j) => [labels[j], x]))]),
    );
    return {
      id: c.nid,
      state: {
        baseline_mean: c.mean[0],
        freshness_independent: !c.recurring,
        last_rated: c.last,
        ...(c.recurring
          ? { decay_weights_mean: c.mean.slice(1), decay_timescales_days: scales }
          : {}),
        covariance_by_parameter: covariance,
        folder: c.folder,
        tournament: c.tournament,
        ...(c.shared ? { shared_freshness_tournament: c.shared } : {}),
      },
    };
  });
  const updated = previous ? afterAnswer(model, previous) : undefined;
  if (ask) beforeSelection?.();
  return {
    fits,
    summaries: model.summaries,
    draw,
    count,
    loss,
    gradient,
    updated,
    question: ask ? selectQuestion(model, exclude, tournament, requiredNid, progress) : null,
  };
}
