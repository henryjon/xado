// Only the Worker receives the derived bearer token. The key used to encrypt
// the library never leaves the client. No user-selected room names or IDs.
const limit = 4 * 1024 * 1024;

function reply(status, revision, payload = null) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/octet-stream",
  });
  if (revision !== undefined) headers.set("X-Xado-Revision", String(revision));
  return new Response(payload, { status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (url.pathname !== "/api/sync" || url.search) return reply(404);
    if (!["GET", "PUT"].includes(request.method)) return reply(405);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return reply(403);

    const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
    if (!token || !env.SYNC_VERIFIER) return reply(401);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const verifier = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (verifier !== env.SYNC_VERIFIER) return reply(401);

    // Drop credentials before forwarding to the owner's private Durable Object.
    const inner = new Request(request);
    inner.headers.delete("Authorization");
    const object = env.LIBRARIES.getByName(verifier);
    return object.fetch(inner);
  },
};

// One SQLite-backed object per authorized account. Conditional writes, including
// creation at revision zero, are serialized even when two devices race.
export class XadoLibrary {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS library (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      revision INTEGER NOT NULL,
      payload BLOB NOT NULL
    )`);
  }

  async fetch(request) {
    const value = request.headers.get("X-Xado-Revision");
    if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return reply(400);
    const expected = Number(value);
    if (request.method === "GET") {
      const [row] = this.sql.exec(
        "SELECT revision, CASE WHEN revision != ? THEN payload END AS data FROM library WHERE id=1",
        expected,
      ).toArray();
      if (!row || row.revision === expected) return reply(204, row?.revision ?? 0);
      return reply(200, row.revision, row.data);
    }
    if (request.method !== "PUT") return reply(405);
    if (request.headers.get("Content-Type") !== "application/octet-stream") return reply(415);
    if (Number(request.headers.get("Content-Length")) > limit) return reply(413);
    const payload = await request.arrayBuffer();
    if (payload.byteLength < 29) return reply(400);
    if (payload.byteLength > limit) return reply(413);
    const saved = this.storage.transactionSync(() => {
      const [current] = this.sql.exec("SELECT revision FROM library WHERE id=1").toArray();
      if ((current?.revision ?? 0) !== expected) return false;
      this.sql.exec(
        "INSERT OR REPLACE INTO library (id,revision,payload) VALUES (1,?,?)",
        expected + 1,
        payload,
      );
      return true;
    });
    return saved ? reply(204, expected + 1) : reply(409);
  }
}
