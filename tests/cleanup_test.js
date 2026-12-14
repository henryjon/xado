import assert from "node:assert/strict";
import { indexLibrary, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import { syncOnce } from "../dist/sync.js";
import { downloadSnapshot } from "../tools/snapshot.ts";
import { database } from "./indexed_db.js";
import { fixture } from "./fixture.js";
import { server } from "./server.js";

const secret = "ce".repeat(24);
const start = { secret, revision: 0, pending: false, checked: 0 };

function copies() {
  const clean = fixture();
  clean.folders[1].metadata = { ...structuredClone(clean.notes[0]), id: 3, states: [] };
  clean.notes[0].fields.queue = "User field";
  clean.notes[0].schedules.push({
    ...clean.notes[0].schedules[0],
    template: "Second",
    reviews: [{ id: 456, ease: 2 }],
  });
  const old = structuredClone(clean);
  old.notes[0].schedules[0].queue = 0;
  old.notes[0].schedules[1].queue = -1;
  old.folders[1].metadata.schedules[0].queue = 2;
  return { old, clean };
}

Deno.test("opening a library offline removes only schedule queues from disk and restored backups", async () => {
  const { old, clean } = copies();
  assert.deepEqual(readBackup(JSON.stringify(old)).data, clean);
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const link = { ...start, revision: 1 };
    const before = await writeLocal(db, await loadLocal(db), indexLibrary(old), link);
    const after = await loadLocal(db);
    assert.notEqual(after.stamp, before.stamp);
    assert.deepEqual(after.library.data, clean);
    assert.deepEqual(after.link, { ...link, cleanup: true });
    await assert.rejects(writeLocal(db, before, null, null), /Library changed/);
    db.close();
    const reopened = await loadLocal(await openLibrary());
    assert.equal(reopened.stamp, after.stamp);
    assert.deepEqual(reopened.library.data, clean);
    assert.deepEqual(reopened.link, after.link);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("a stale synced copy is cleaned on download and replaced exactly once", async () => {
  using host = await server(secret);
  const { old, clean } = copies();
  await syncOnce(indexLibrary(old), { ...start, pending: true }, undefined, host.fetch);
  const phone = await syncOnce(null, start, undefined, host.fetch);
  assert.deepEqual(phone.library.data, clean);
  assert.equal(phone.link.cleanup, true);
  assert.equal(phone.link.revision, 1);
  const uploaded = await syncOnce(phone.library, phone.link, undefined, host.fetch);
  assert.equal(uploaded.link.cleanup, undefined);
  assert.equal(uploaded.link.revision, 2);
  // Inspect the encrypted payload independently of the app's cleanup on download.
  const { snapshot } = await downloadSnapshot(secret, host.fetch);
  assert.deepEqual(snapshot.library.data, clean);
  const second = await syncOnce(phone.library, phone.link, undefined, host.fetch);
  assert.equal(second.link.revision, 2);
  assert.equal(second.link.cleanup, undefined);
  const again = await syncOnce(second.library, second.link, undefined, host.fetch);
  assert.equal(again.link.revision, 2);
});

Deno.test("cleanup yields to concurrent edits and never hides a real conflict", async () => {
  using host = await server(secret);
  const { old, clean } = copies();
  const first = await syncOnce(
    indexLibrary(old),
    { ...start, pending: true },
    undefined,
    host.fetch,
  );
  const link = { ...first.link, cleanup: true };
  const device = indexLibrary(clean);
  old.notes[1].title = "Newer edit";
  const received = await syncOnce(device, link, undefined, async (path, init) => {
    if (init.method === "PUT") {
      await syncOnce(indexLibrary(old), { ...first.link, pending: true }, undefined, host.fetch);
    }
    return host.fetch(path, init);
  });
  assert.equal(received.link.revision, 2);
  assert.equal(received.link.cleanup, true);
  assert.deepEqual(received.library.data, readBackup(JSON.stringify(old)).data);
  const conflict = await syncOnce(device, { ...link, pending: true }, undefined, host.fetch);
  assert.equal(conflict.conflict.revision, 2);
});
