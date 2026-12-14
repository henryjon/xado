import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  removeObsoleteFields,
  writeLocal,
} from "../dist/storage.js";
import { syncOnce } from "../dist/sync.js";
import { downloadSnapshot, summary } from "../tools/snapshot.ts";
import { database } from "./indexed_db.js";
import { fixture } from "./fixture.js";
import { server } from "./server.js";

const secret = "ce".repeat(24);
const start = { secret, revision: 0, pending: false, checked: 0 };

function copies() {
  const clean = fixture();
  clean.folders[1].metadata = { ...structuredClone(clean.notes[0]), id: 3, states: [] };
  clean.info.fields.Priority = { question: "Which first?", time_dependent: true };
  clean.notes[0].fields.sfld = "User field";
  clean.folders[1].metadata.fields.data = "Keep this";
  clean.notes[0].schedules.push({
    ...clean.notes[0].schedules[0],
    template: "Second",
    reviews: [{ id: 456, ease: 2, ivl: 7, type: 1, factor: 5, usn: 9 }],
  });
  const old = structuredClone(clean);
  old.info.fields.Priority.deck = "Old path";
  for (const note of [old.notes[0], old.folders[1].metadata]) {
    Object.assign(note, {
      sfld: "Previous title",
      mid: 1,
      guid: "abc",
      csum: 123,
      mod: 5,
      flags: 0,
      data: "",
      usn: -1,
    });
    note.ratings.Priority.localNA = true;
    for (const schedule of note.schedules) {
      Object.assign(schedule, {
        data: "{}",
        due: 2,
        factor: 1,
        lapses: 0,
        usn: -1,
        flags: 0,
        type: 0,
        reps: 1,
        left: 3,
        odue: 0,
        ord: 0,
        ivl: 1,
      });
    }
  }
  return { old, clean };
}

Deno.test("cleanup targets only imported metadata and skips clean libraries", () => {
  const { old, clean } = copies();
  const original = indexLibrary(structuredClone(old));
  const result = removeObsoleteFields(original);
  assert.deepEqual(original.data, old);
  assert.deepEqual(result.data, clean);
  assert.equal(result.notes.get(2), original.notes.get(2));
  assert.equal(result.data.touches, original.data.touches);
  assert.equal(removeObsoleteFields(result), result);
  for (
    const add of [
      (d) => d.info.fields.Priority.deck = "Old path",
      (d) => d.folders[1].metadata.sfld = "Distinct text",
      (d) => d.notes[0].schedules[1].ord = 0,
      (d) => d.notes[1].ratings.Priority.localNA = true,
    ]
  ) {
    const partial = structuredClone(clean);
    add(partial);
    assert.deepEqual(readBackup(JSON.stringify(partial)).data, clean);
  }
});

Deno.test("opening a library offline removes obsolete fields from disk and restored backups", async () => {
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
  const before = await downloadSnapshot(secret, host.fetch);
  assert.match(summary(before.snapshot), /Obsolete fields remain/);
  assert.deepEqual(before.snapshot.library.data, old);
  const phone = await syncOnce(null, start, undefined, host.fetch);
  assert.deepEqual(phone.library.data, clean);
  assert.equal(phone.link.cleanup, true);
  assert.equal(phone.link.revision, 1);
  const uploaded = await syncOnce(phone.library, phone.link, undefined, host.fetch);
  assert.equal(uploaded.link.cleanup, undefined);
  assert.equal(uploaded.link.revision, 2);
  // Inspect the encrypted payload independently of the app's cleanup on download.
  const { snapshot } = await downloadSnapshot(secret, host.fetch);
  assert.match(summary(snapshot), /No obsolete fields/);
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
