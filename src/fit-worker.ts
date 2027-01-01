import { runFit } from "./fitting.ts";
import type { Request } from "./competitions.ts";
import type { FitCheckpoint, FitProgress } from "./model.ts";

self.onmessage = (
  event: MessageEvent<Request & { measure?: boolean; reportProgress?: boolean }>,
) => {
  try {
    self.postMessage({ phase: "fitting" });
    // Time the maths on the worker's own clock. A busy UI can delay messages.
    const timing: string[] = [];
    let last = performance.now();
    const checkpoint: FitCheckpoint = (step, count) => {
      const now = performance.now();
      const unit = { optimise: "iterations", factor: "free parameters", project: "players" }[step];
      timing.push(`${step} ${Math.round(now - last)} ms (${count} ${unit})`);
      last = now;
    };
    // Bound message traffic even in tournaments with thousands of pairs.
    let previous = -1;
    const progress: FitProgress = (stage, done, total) => {
      if (!total) return;
      const bucket = Math.floor(40 * done / total);
      if (done && bucket === previous) return;
      previous = bucket;
      self.postMessage({ progress: { stage, done, total } });
    };
    const result = runFit(
      event.data,
      () => self.postMessage({ phase: "choosing", timing: timing.splice(0) }),
      event.data.measure ? checkpoint : undefined,
      event.data.reportProgress ? progress : undefined,
    );
    self.postMessage({ result, timing });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Could not fit this model." });
  }
};
