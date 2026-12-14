// Run the deployed handlers against in-memory SQLite, with the Durable Object
// storage interface and namespace supplied by this test. No network access.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import worker, { XadoLibrary } from "../worker/index.js";
import { deriveKeys, hex } from "../dist/sync.js";
import { captureCredentials } from "../dist/captures.js";

export async function server(secret) {
  const db = new DatabaseSync(":memory:");
  const storage = {
    sql: {
      exec(sql, ...args) {
        const bindings = args.map((a) => a instanceof ArrayBuffer ? new Uint8Array(a) : a);
        const rows = db.prepare(sql).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const { token } = await deriveKeys(secret);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const verifier = hex(new Uint8Array(digest));
  const capture = await captureCredentials(secret);
  const env = {
    SYNC_VERIFIER: verifier,
    CAPTURE_VERIFIER: hex(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(capture.token)),
      ),
    ),
    LIBRARIES: {
      getByName(id) {
        assert.equal(id, verifier);
        return {
          fetch(request) {
            assert.equal(request.headers.has("Authorization"), false);
            return new XadoLibrary({ storage }).fetch(request);
          },
        };
      },
    },
    ASSETS: { fetch: () => new Response("App") },
  };
  return {
    db,
    verifier,
    async fetch(path, init) {
      const req = new Request(new URL(path, "https://xado.test"), init);
      const result = await worker.fetch(req, env);
      if (path.startsWith("/api/")) assert.match(result.headers.get("Cache-Control"), /no-store/);
      return result;
    },
    [Symbol.dispose]() {
      db.close();
    },
  };
}
