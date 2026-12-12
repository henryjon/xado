import { runFit } from "./fitting.ts";
import type { Request } from "./competitions.ts";

self.onmessage = (event: MessageEvent<Request>) => {
  try {
    self.postMessage({ result: runFit(event.data) });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Could not fit this model." });
  }
};
