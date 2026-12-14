import assert from "node:assert/strict";
import { indexLibrary } from "../dist/storage.js";
import { normalizeKey, syncOnce } from "../dist/sync.js";
import { server } from "./server.js";
import { fixture } from "./fixture.js";

const secret = "abcdef123456".repeat(4);
const start = { secret, revision: 0, checked: 0, pending: true };
const empty = { ...start, pending: false };
function library(title) {
  const data = fixture();
  data.notes[0].title = title;
  return indexLibrary(data);
}

Deno.test("empty phone never uploads, Mac seeds once, phone pulls the full encrypted library", async () => {
  using host = await server(secret);
  const original = library("confidential");
  original.notes.get(1).fields.Maction = "Check measurements\nConfirm dimensions";
  const waiting = await syncOnce(null, empty, undefined, host.fetch);
  assert.equal(waiting.library, null);
  assert.equal(waiting.link.revision, 0);
  assert.equal(host.db.prepare("SELECT * FROM library").get(), undefined);
  const mac = await syncOnce(original, start, undefined, (path, init) => {
    assert.equal(path, "/api/sync");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.ok(!init.headers.get("Authorization").includes(secret));
    return host.fetch(path, init);
  });
  assert.equal(mac.link.revision, 1);
  assert.equal(mac.link.pending, false);
  const row = host.db.prepare("SELECT * FROM library").get();
  assert.equal(row.revision, 1);
  assert.ok(!new TextDecoder().decode(row.payload).includes("confidential"));
  const phone = await syncOnce(null, waiting.link, undefined, host.fetch);
  assert.deepEqual(phone.library.data, original.data);
  assert.equal(phone.library.notes.get(1).fields.Maction, "Check measurements\nConfirm dimensions");
  const same = await syncOnce(phone.library, phone.link, undefined, host.fetch);
  assert.equal(same.library, phone.library);
  const changed = library("new import on phone");
  const sent = await syncOnce(changed, { ...phone.link, pending: true }, undefined, host.fetch);
  assert.equal(sent.link.revision, 2);
  const received = await syncOnce(original, mac.link, undefined, host.fetch);
  assert.deepEqual(received.library.data, changed.data);
});

Deno.test("unsupported synced data cannot replace a local library or trigger an upload", async () => {
  const local = library("on device");
  const original = structuredClone(local.data);
  const outdated = fixture();
  outdated.notes[0].sfld = "Old sort field";
  for (const data of [{ ...fixture(), format: "xado-cards-v7" }, outdated]) {
    using host = await server(secret);
    await syncOnce({ data }, start, undefined, host.fetch);
    await assert.rejects(syncOnce(local, empty, undefined, host.fetch), /verify/);
    assert.deepEqual(local.data, original);
    assert.equal(host.db.prepare("SELECT revision FROM library").get().revision, 1);
  }
});

Deno.test("wrong credentials, cross-origin requests and bad ciphertext cannot replace cards", async () => {
  using host = await server(secret);
  assert.equal(normalizeKey(" " + secret.toUpperCase() + "\n"), secret);
  assert.throws(() => normalizeKey("1234"), /48-character/);
  assert.equal(await (await host.fetch("/")).text(), "App");
  assert.equal((await host.fetch("/api/sync")).status, 401);
  assert.equal(
    (await host.fetch("/api/sync", { headers: { Authorization: "Bearer " + host.verifier } }))
      .status,
    401,
  );
  assert.equal(
    (await host.fetch("/api/sync", { headers: { Origin: "https://other.test" } })).status,
    403,
  );
  await assert.rejects(
    syncOnce(null, { ...empty, secret: "0".repeat(48) }, undefined, host.fetch),
    /not recognized/,
  );
  const local = library("original");
  await syncOnce(local, start, undefined, host.fetch);
  const other = library("other");
  other.data.info.id = "other";
  await assert.rejects(syncOnce(other, start, undefined, host.fetch), /different library/);
  host.db.exec("UPDATE library SET revision=2");
  await assert.rejects(syncOnce(null, empty, undefined, host.fetch), /verify/);
  host.db.exec("UPDATE library SET payload=randomblob(100)");
  await assert.rejects(syncOnce(local, start, undefined, host.fetch), /verify/);
  assert.equal(local.notes.get(1).title, "original");
});

Deno.test("offline import and lost upload response reconcile without an extra write", async () => {
  using host = await server(secret);
  const local = library("saved on device");
  await assert.rejects(
    syncOnce(local, start, undefined, () => {
      throw new Error("Offline");
    }),
    /Offline/,
  );
  await assert.rejects(
    syncOnce(local, start, undefined, async (path, init) => {
      const result = await host.fetch(path, init);
      if (init.method === "PUT") throw new Error("Disconnected");
      return result;
    }),
    /Disconnected/,
  );
  // Simulate reopening IndexedDB after an import in a different order.
  local.data.notes.reverse();
  const retry = await syncOnce(local, start, undefined, host.fetch);
  assert.equal(retry.link.revision, 1);
  assert.deepEqual(retry.library.data, local.data);
});

Deno.test("stale uploads and stale choices cannot overwrite newer revisions", async () => {
  using host = await server(secret);
  const first = library("one");
  const second = library("two");
  const third = library("three");
  // Another device creates the library between GET and PUT.
  let winner;
  await assert.rejects(
    syncOnce(second, start, undefined, async (path, init) => {
      if (init.method === "PUT") winner = await syncOnce(first, start, undefined, host.fetch);
      return host.fetch(path, init);
    }),
    /Another device/,
  );
  const conflict = await syncOnce(second, start, undefined, host.fetch);
  assert.equal(conflict.conflict.revision, 1);
  const pending = { ...winner.link, pending: true };
  await syncOnce(third, pending, undefined, host.fetch);
  const stale = await syncOnce(second, pending, { revision: 1, keep: "device" }, host.fetch);
  assert.equal(stale.conflict.revision, 2);
  const accept = await syncOnce(second, pending, { revision: 2, keep: "cloud" }, host.fetch);
  assert.deepEqual(accept.library.data, third.data);
  const keep = await syncOnce(second, pending, { revision: 2, keep: "device" }, host.fetch);
  assert.equal(keep.link.revision, 3);
  const phone = await syncOnce(null, empty, undefined, host.fetch);
  assert.deepEqual(phone.library.data, second.data);
});
