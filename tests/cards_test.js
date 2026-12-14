import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  score,
  writeLocal,
} from "../dist/storage.js";
import { database } from "./indexed_db.js";
import { fixture } from "./fixture.js";

Deno.test("duplicate titles stay distinct, inherited scores use the representative's age", () => {
  const lib = indexLibrary(JSON.parse(JSON.stringify(fixture())));
  assert.equal(lib.notes.size, 2);
  const child = lib.notes.get(2);
  const source = lib.notes.get(child.ratings.Priority.source);
  const fit = lib.fits.get("Priority/1");
  assert.equal(score(fit, source, 86400000), 2);
  assert.equal(score(fit, source, 172800000), 3 - Math.exp(-1));
  assert.equal(score(fit, { touches: [] }, 1), 3 - Math.exp(-7));
  fit.state.freshness_independent = true;
  assert.equal(score(fit, source, 1), 3);
  assert.equal(child.fields.Notes, "<br>");
});

Deno.test("reject broken snapshots before starting a database write", () => {
  for (
    const corrupt of [
      (x) => x.format = "other",
      (x) => x.notes.pop(),
      (x) => x.notes[0].schedules[0].did = 999,
      (x) => x.decks.pop(),
      (x) => x.states.pop(),
      (x) => x.states[0].state.decay_timescales_days[0] = 0,
      (x) => x.notes[0].ratings.Priority.source = 42,
      (x) => x.notes[0].fields.Title = [],
      (x) => x.notes[0].live = "true",
    ]
  ) {
    const data = fixture();
    corrupt(data);
    assert.throws(() => indexLibrary(data));
  }
});

Deno.test("each note appears once and preserves the reviews from all its templates", () => {
  const data = fixture();
  const schedules = data.notes[0].schedules;
  schedules[0].did = 1;
  schedules[0].reviews = [{ id: 400 }];
  schedules.push({ ...schedules[0], did: 2, queue: -1, reviews: [{ id: 300 }] });
  const current = readBackup(JSON.stringify(data));
  assert.equal(current.data.info.count, 2);
  assert.equal(current.tree.root.total, 2);
  assert.deepEqual(current.tree.root.cards, [current.notes.get(1)]);
  assert.deepEqual(current.notes.get(1).schedules, schedules);
});

Deno.test("restore only accepts complete backups in the current format", () => {
  const data = fixture();
  assert.deepEqual(readBackup(JSON.stringify(data)).data, data);
  for (const format of ["xado-cards-v6", "xado-cards-v7", "unknown", undefined]) {
    assert.throws(() => readBackup(JSON.stringify({ ...data, format })), /complete xado backup/);
  }
});

Deno.test("current snapshots require unique notes with identifier-free schedules", () => {
  for (
    const corrupt of [
      (d) => d.notes[1].id = d.notes[0].id,
      (d) => d.notes[0].schedules = [],
      (d) => d.notes[0].schedules[0].id = 100,
      (d) => d.notes[0].schedules[0].nid = 1,
      (d) => d.notes[0].schedules[0].reviews = [{ id: 300, cid: 101 }],
      (d) => d.cards = [],
    ]
  ) {
    const data = fixture();
    corrupt(data);
    assert.throws(() => indexLibrary(data), /Invalid/);
  }
});

Deno.test("opening an unsupported local database aborts before changing its version", async () => {
  globalThis.indexedDB = database(8);
  try {
    await assert.rejects(openLibrary(), { name: "VersionError" });
    await assert.rejects(openLibrary(), { name: "VersionError" });
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("the first save replaces legacy live tags on disk without queuing a sync on startup", async () => {
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const data = fixture();
    for (const note of data.notes) delete note.live;
    data.notes[0].tags = ["LIVE", "other"];
    const link = { secret: "private", checked: 1, revision: 1, pending: false };
    const original = await writeLocal(db, await loadLocal(db), { data }, link);
    const loaded = await loadLocal(db);
    assert.equal(loaded.stamp, original.stamp);
    assert.deepEqual(loaded.link, link);
    assert.equal(loaded.library.notes.get(1).live, true);
    assert.equal(loaded.library.notes.get(2).live, false);
    await writeLocal(db, loaded, loaded.library, link);
    const tx = db.transaction(["notes"]);
    const stored = tx.objectStore("notes").getAll();
    await new Promise((resolve) => tx.oncomplete = resolve);
    assert.deepEqual(stored.result, loaded.library.data.notes);
    assert.deepEqual(stored.result[0].tags, ["other"]);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("reopen local data, reject stale writes and keep secrets out of backups", async () => {
  const original = fixture();
  globalThis.indexedDB = database();
  try {
    const first = await openLibrary();
    await writeLocal(first, await loadLocal(first), indexLibrary(original), null);
    first.close();
    const db = await openLibrary();
    const before = await loadLocal(db);
    assert.deepEqual(before.library.data, original);
    assert.equal(before.link, null);
    const link = { secret: "private", checked: 1, revision: 1, pending: false };
    const after = await writeLocal(db, before, before.library, link);
    assert.equal(await loadLocal(db, after), after);
    await assert.rejects(writeLocal(db, before, null, null), /Library changed/);
    const other = indexLibrary(fixture());
    other.data.info.id = "other";
    await assert.rejects(writeLocal(db, after, other, null), /Library changed/);
    const restored = await loadLocal(db);
    assert.deepEqual(restored.library.data, original);
    assert.deepEqual(restored.link, link);
    await writeLocal(db, restored, null, null);
    const empty = await loadLocal(db);
    assert.equal(empty.library, null);
    assert.equal(empty.link, null);
  } finally {
    delete globalThis.indexedDB;
  }
});
