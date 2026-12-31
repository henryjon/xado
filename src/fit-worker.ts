import { runFit } from "./fitting.ts";
import type { Request } from "./competitions.ts";
import type { FitCheckpoint } from "./model.ts";

self.onmessage = (event: MessageEvent<Request & { measure?: boolean }>) => {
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
    const result = runFit(
      event.data,
      () => self.postMessage({ phase: "choosing" }),
      event.data.measure ? checkpoint : undefined,
    );
    self.postMessage({ result, timing });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Could not fit this model." });
  }
};
