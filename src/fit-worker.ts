import { runFit } from "./fitting.ts";
import type { Request } from "./competitions.ts";

self.onmessage = (event: MessageEvent<Request>) => {
  try {
    self.postMessage({ phase: "fitting" });
    const result = runFit(event.data, () => self.postMessage({ phase: "choosing" }));
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Could not fit this model." });
  }
};
