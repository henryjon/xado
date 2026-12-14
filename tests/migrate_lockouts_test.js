import assert from "node:assert/strict";
import {
  currentFormat,
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  writeLocal,
} from "../dist/storage.js";
import { cardLockouts, defaultPresets, distribution, prepare } from "../dist/contract.js";
import { lock } from "../dist/editor.js";
import { syncOnce } from "../dist/sync.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";
import { fixture } from "./fixture.js";

const midnight = new Date(2099, 6, 12).getTime();
const offset = Date.parse("2099-07-12T19:30:45+02:00");
const start = { secret: "bc".repeat(24), revision: 0, pending: true, checked: 0 };

function oldLibrary() {
  const data = fixture();
  data.format = "xado-cards-v8";
  data.notes[0].fields.ShowAfter = " 2099-07-12 ";
  data.notes[0].live = true;
  data.notes[1].fields.ShowAfter = "2001-01-02";
  data.notes[1].schedules[0].did = 1;
  const meta = structuredClone(data.notes[0]);
  meta.id = 42;
  meta.fields.ShowAfter = "2099-07-12T19:30:45+02:00";
  data.decks[1].metadata = { ...meta, states: [] };
  return data;
}

Deno.test("v8 converts local dates and offset times into one lock per card or folder", () => {
  const data = oldLibrary();
  const before = structuredClone(data);
  const index = readBackup(JSON.stringify(data));
  assert.equal(index.data.format, currentFormat);
  assert.deepEqual(index.data.info.lockouts, [
    { kind: "deck", id: 2, until: offset },
    { kind: "note", id: 1, until: midnight },
  ]);
  for (const note of index.sources.values()) assert.ok(!("ShowAfter" in note.fields));
  assert.equal(index.notes.get(1).live, true);
  assert.equal(index.decks.get(2).metadata.id, 42);
  assert.deepEqual(index.data.touches, data.touches);
  assert.deepEqual(index.data.states, data.states);
  assert.deepEqual(readBackup(JSON.stringify(index.data)).data, index.data);
  assert.deepEqual(indexLibrary(data).data, index.data);
  assert.deepEqual(data, before);
  const until = Math.max(midnight, offset);
  const eligible = (at) =>
    distribution(prepare(index, at), defaultPresets[0], {
      laptop: true,
      limits: new Map(),
      overrides: new Map(),
    }).leaves.map((entry) => entry.item.note.id);
  assert.deepEqual(eligible(until - 1), [2]);
  assert.deepEqual(eligible(until).sort(), [1, 2]);
  assert.deepEqual(cardLockouts(index, index.notes.get(1), until), []);
});

Deno.test("the later deadline wins per scope, and unlocking stays permanent", () => {
  const data = oldLibrary();
  data.notes[1].fields.ShowAfter = "  ";
  data.info.lockouts = [
    { kind: "note", id: 1, until: midnight + 1000 },
    { kind: "deck", id: 2, until: offset - 1000 },
    { kind: "note", id: 2, until: offset + 5000 },
  ];
  const index = indexLibrary(data);
  assert.deepEqual(index.data.info.lockouts, [
    { kind: "deck", id: 2, until: offset },
    { kind: "note", id: 1, until: midnight + 1000 },
    { kind: "note", id: 2, until: offset + 5000 },
  ]);
  const unlocked = lock(index, { kind: "note", id: 1, until: 0 });
  const restored = readBackup(JSON.stringify(unlocked.data));
  assert.deepEqual(cardLockouts(restored, restored.notes.get(1)), [
    { kind: "deck", id: 2, until: offset },
  ]);
  data.notes[0].fields.ShowAfter = "2099-07-12 13:15";
  data.info.lockouts = [];
  assert.equal(
    indexLibrary(data).data.info.lockouts[1].until,
    new Date(2099, 6, 12, 13, 15).getTime(),
  );
});

Deno.test("a single offline load commits the whole conversion and survives a cold restart", async () => {
  globalThis.indexedDB = database();
  try {
    const data = oldLibrary();
    const db = await openLibrary();
    const original = await writeLocal(db, await loadLocal(db), { data }, null);
    const converted = await loadLocal(db);
    assert.notEqual(converted.stamp, original.stamp);
    assert.equal(converted.link, null);
    assert.deepEqual(converted.library.data, indexLibrary(data).data);
    await assert.rejects(writeLocal(db, original, null, null), /Library changed/);
    db.close();
    const reopened = await loadLocal(await openLibrary());
    assert.equal(reopened.stamp, converted.stamp);
    assert.deepEqual(reopened.library.data, converted.library.data);
    assert.equal(reopened.storedData, undefined);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("invalid dates leave all original rows and the sync checkpoint intact", async () => {
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const data = oldLibrary();
    data.decks[1].metadata.fields.ShowAfter = "2099-02-29";
    const saved = await writeLocal(db, await loadLocal(db), { data }, start);
    await assert.rejects(loadLocal(db), /Invalid ShowAfter/);
    const tx = db.transaction(["notes", "decks", "info", "sync"]);
    const stored = ["notes", "decks", "info", "sync"].map((k) => tx.objectStore(k).getAll());
    await new Promise((resolve) => tx.oncomplete = resolve);
    assert.deepEqual(stored.map((r) => r.result), [
      data.notes,
      data.decks,
      [{ ...data.info, format: data.format }],
      [{ id: "current", stamp: saved.stamp, link: start }],
    ]);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("a clean device uploads v9 once and other devices accept it without false conflicts", async () => {
  using host = await server(start.secret);
  globalThis.indexedDB = database();
  try {
    const data = oldLibrary();
    const seeded = await syncOnce({ data }, start, undefined, host.fetch);
    const db = await openLibrary();
    await writeLocal(db, await loadLocal(db), { data }, seeded.link);
    const local = await loadLocal(db);
    assert.equal(local.link.pending, false);
    assert.equal(local.link.upgrade, true);
    const mac = await syncOnce(local.library, local.link, undefined, host.fetch);
    assert.equal(mac.link.revision, 2);
    assert.equal(mac.link.upgrade, undefined);
    const phone = await syncOnce(local.library, local.link, undefined, host.fetch);
    assert.equal(phone.link.revision, 2);
    assert.equal(phone.link.upgrade, undefined);
    assert.deepEqual(phone.library.data, local.library.data);
    const fresh = await syncOnce(null, start, undefined, host.fetch);
    assert.equal(fresh.link.upgrade, undefined);
    assert.deepEqual(fresh.library.data, mac.library.data);
    await writeLocal(db, local, mac.library, mac.link);
    const again = await loadLocal(db);
    assert.equal(
      (await syncOnce(again.library, again.link, undefined, host.fetch)).link.revision,
      2,
    );
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("newer v8 downloads are converted before upload and real offline edits still conflict", async () => {
  using host = await server(start.secret);
  const data = oldLibrary();
  await syncOnce({ data }, start, undefined, host.fetch);
  const first = await syncOnce(null, { ...start, pending: false }, undefined, host.fetch);
  assert.equal(first.link.upgrade, true);
  assert.equal(first.library.data.format, currentFormat);
  const other = oldLibrary();
  other.notes[0].title = "Updated elsewhere";
  await syncOnce({ data: other }, { ...start, revision: 1 }, undefined, host.fetch);
  const conflict = await syncOnce(
    first.library,
    { ...first.link, pending: true },
    undefined,
    host.fetch,
  );
  assert.equal(conflict.conflict.revision, 2);
  const newer = await syncOnce(first.library, first.link, undefined, host.fetch);
  assert.equal(newer.library.notes.get(1).title, "Updated elsewhere");
  assert.equal(newer.link.upgrade, true);
  const sent = await syncOnce(newer.library, newer.link, undefined, host.fetch);
  assert.equal(sent.link.revision, 3);
  assert.equal(sent.link.upgrade, undefined);
});
