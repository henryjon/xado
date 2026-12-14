import assert from "node:assert/strict";
import { currentFormat, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import { syncOnce } from "../dist/sync.js";
import { problem } from "../dist/competitions.js";
import { cardLockouts, prepare } from "../dist/contract.js";
import { touch } from "../dist/editor.js";
import { fixture } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

const start = { secret: "bc".repeat(24), revision: 0, pending: true, checked: 0 };

function previous() {
  const { folders: decks, ...data } = fixture();
  const schedule = { did: 2, odid: 0, template: "Task", mod: 10, queue: 0, reviews: [] };
  for (const note of data.notes) {
    note.typeName = "active";
    note.schedules = [{ ...schedule }];
  }
  const name = decks[1].name;
  data.states[0].state.deck = name;
  const meta = structuredClone(data.notes[0]);
  meta.id = 31;
  delete meta.live;
  meta.tags = ["REP", "rec::Priority", "project"];
  meta.states = [{ ...structuredClone(data.states[0]), nid: 31, id: "Priority/31" }];
  decks[1].metadata = meta;
  decks[1].parameters.branch = "recursive";
  const first = data.notes[0];
  first.live = true;
  first.fields.Notes = "The words deck and Anki here are personal text.";
  first.schedules.unshift({ ...schedule, did: 1, odid: 2, reviews: [{ id: 21 }] });
  data.touches[0].source = "Anki";
  data.touches.push({ id: "2/50", nid: 2, title: "Test", source: "Xado", at: 50 });
  data.comparisons.push({
    id: "Priority/100/1/2",
    at: 100,
    timestamp: new Date(100).toISOString(),
    field: "Priority",
    outcome: "first",
    archived: false,
    first: { nid: 1, title: "A", days: null },
    second: { nid: 2, title: "B", days: null },
    legacy: { first: "A", second: "B" },
  });
  const historical = { field: "Priority", nid: 101, deck: name, shared: "", recurring: false };
  data.info.settings = {
    rules: [{
      name: "Tools",
      description: "",
      tags: [],
      decks: [name],
      outside: false,
      detector: "manual",
      implies: [],
    }],
    presets: [],
    homes: [],
    historical: [historical],
  };
  data.info.retired = [{ ...historical, nid: 102 }];
  data.info.lockouts = [{ kind: "deck", id: 2, until: Date.now() + 60000 }];
  return { ...data, decks, format: "xado-cards-v9" };
}

function install(data, link = null) {
  const { format, info, ...rows } = data;
  globalThis.indexedDB = database(9, {
    ...rows,
    info: [{ ...info, format }],
    sync: [{ id: "current", stamp: "old", link }],
  });
}

Deno.test("v9 upgrades every folder reference and preserves text, schedules, history and fits", async () => {
  try {
    const data = previous();
    install(data);
    const db = await openLibrary();
    const local = await loadLocal(db);
    const index = local.library;
    const { info } = index.data;
    const first = index.notes.get(1);
    const name = data.decks[1].name;
    assert.equal(index.data.format, currentFormat);
    assert.equal(index.data.decks, undefined);
    assert.equal(first.typeName, undefined);
    assert.equal(index.folders.get(2).metadata.typeName, undefined);
    assert.equal(first.fields.Notes, data.notes[0].fields.Notes);
    assert.deepEqual(first.schedules.map((s) => [s.folderId, s.originalFolderId]), [[1, 2], [
      2,
      0,
    ]]);
    assert.deepEqual(first.schedules[0].reviews, [{ id: 21 }]);
    assert.deepEqual(index.folders.get(2).metadata.tags, ["project"]);
    assert.equal(index.folders.get(2).metadata.schedules[0].folderId, 2);
    assert.equal(index.tree.byId.get(2).total, 2);
    assert.equal(first.live, true);
    assert.equal(index.touches.get("1/86400000").source, "Review");
    assert.equal(index.touches.get("2/50").source, "Xado");
    assert.deepEqual(index.data.comparisons[0].originalRatings, data.comparisons[0].legacy);
    assert.deepEqual(info.settings.rules[0].folders, [name]);
    assert.deepEqual(prepare(index).items.get(1).needs, ["Tools"]);
    assert.equal(info.retired[0].folder, name);
    assert.equal(info.settings.historical[0].folder, name);
    assert.deepEqual(cardLockouts(index, first), [{ ...data.info.lockouts[0], kind: "folder" }]);
    for (const fit of index.fits.values()) {
      assert.equal(fit.state.folder, name);
      assert.equal(fit.state.deck, undefined);
    }
    const model = problem(index, "Priority");
    assert.equal(model.answers.length, 1);
    assert.equal(model.players.find((p) => p.nid === 1).tournament, name);
    assert.equal(model.players.find((p) => p.nid === 31).tournament, data.info.root);
    assert.equal(model.players.find((p) => p.nid === 102).folder, name);
    assert.deepEqual(readBackup(JSON.stringify(data)).data, index.data);
    assert.deepEqual(readBackup(JSON.stringify(index.data)).data, index.data);
    assert.notEqual(local.stamp, "old");
    assert.equal(local.link, null);
    db.close();
    const reopened = await loadLocal(await openLibrary());
    assert.equal(reopened.stamp, local.stamp);
    assert.deepEqual(reopened.library.data, index.data);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("an empty v9 installation can receive its first library after upgrading", async () => {
  try {
    globalThis.indexedDB = database(9, {
      info: [],
      notes: [],
      decks: [],
      states: [],
      touches: [],
      comparisons: [],
      sync: [],
    });
    const db = await openLibrary();
    const initial = await loadLocal(db);
    assert.equal(initial.library, null);
    assert.equal(initial.link, null);
    const library = readBackup(JSON.stringify(fixture()));
    await writeLocal(db, initial, library, null);
    db.close();
    const reopened = await loadLocal(await openLibrary());
    assert.deepEqual(reopened.library.data, library.data);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("a failed v9 conversion rolls back the version, original store and rows", async () => {
  try {
    const data = previous();
    data.notes[0].schedules[0].did = 999;
    install(data, start);
    await assert.rejects(openLibrary(), { name: "AbortError" });
    await assert.rejects(openLibrary(), { name: "AbortError" });
    const request = indexedDB.open("xado-cards", 9);
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(["decks", "notes", "info", "sync"]);
    const rows = ["decks", "notes", "info", "sync"].map((name) => tx.objectStore(name).getAll());
    await new Promise((resolve) => tx.oncomplete = resolve);
    assert.deepEqual(rows.map((r) => r.result), [
      data.decks,
      data.notes,
      [{ ...data.info, format: data.format }],
      [{ id: "current", stamp: "old", link: start }],
    ]);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("one format upload covers both devices, without overwriting independent edits", async () => {
  using host = await server(start.secret);
  try {
    const data = previous();
    const seed = await syncOnce({ data }, start, undefined, host.fetch);
    install(data, seed.link);
    const db = await openLibrary();
    const offline = await loadLocal(db);
    assert.equal(offline.link.pending, false);
    assert.equal(offline.link.upgrade, true);
    const phone = await syncOnce(null, { ...start, pending: false }, undefined, host.fetch);
    assert.equal(phone.link.upgrade, true);
    assert.deepEqual(phone.library.data, offline.library.data);
    const mac = await syncOnce(offline.library, offline.link, undefined, host.fetch);
    assert.equal(mac.link.revision, 2);
    assert.equal(mac.link.upgrade, undefined);
    await writeLocal(db, offline, mac.library, mac.link);
    const restart = await loadLocal(db);
    assert.deepEqual(restart.link, mac.link);
    const received = await syncOnce(phone.library, phone.link, undefined, host.fetch);
    assert.equal(received.link.upgrade, undefined);
    assert.equal(received.link.revision, 2);
    assert.deepEqual(received.library.data, mac.library.data);
    const edited = touch(phone.library, 1);
    install(data, { ...seed.link, pending: true });
    const pending = await loadLocal(await openLibrary());
    assert.equal(pending.link.pending, true);
    assert.equal(pending.link.upgrade, true);
    const conflict = await syncOnce(edited, pending.link, undefined, host.fetch);
    assert.equal(conflict.conflict.revision, 2);
    const again = await syncOnce(restart.library, restart.link, undefined, host.fetch);
    assert.equal(again.link.revision, 2);
  } finally {
    delete globalThis.indexedDB;
  }
});
