import assert from "node:assert/strict";
import { indexLibrary, loadLocal, openLibrary, readBackup, score } from "../dist/storage.js";
import { buildTree } from "../dist/tree.js";
import { syncOnce } from "../dist/sync.js";
import { asLegacy, fixture } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

function schedule({ id: _id, nid: _nid, ...rest }) {
  return rest;
}

function legacy() {
  const data = fixture();
  data.format = "xado-cards-v1";
  for (const note of data.notes) delete note.recurring;
  data.notes[0].tags = ["Work", "rEp"];
  data.notes[0].fields.ShowAfter = "2026-12-01";
  data.cards[0].reviews = [{ id: 123, ease: 2 }];
  data.notes[1].tags = ["rep::other", "prepare"];
  return data;
}

const link = { secret: "de".repeat(24), revision: 0, pending: false, checked: 0 };

Deno.test("REP metadata moves once and inherited scores use the folder's fits and touches", () => {
  const old = legacy();
  const original = structuredClone(old);
  const index = indexLibrary(old);
  const { root } = buildTree(index);
  const deck = index.decks.get(2);
  assert.equal(index.data.format, "xado-cards-v8");
  assert.equal(index.data.info.count, 1);
  assert.ok(!("cards" in index.data));
  assert.deepEqual(index.data.notes, [{
    ...old.notes[1],
    recurring: false,
    schedules: [schedule(old.cards[1])],
  }]);
  assert.deepEqual(index.data.states, []);
  assert.equal(index.notes.has(1), false);
  assert.equal(root.total, 1);
  assert.equal(root.children[0].total, 1);
  assert.equal(index.decks.get(1).metadata, undefined);
  assert.deepEqual(deck.metadata, {
    ...old.notes[0],
    recurring: false,
    schedules: [schedule(old.cards[0])],
    states: old.states,
  });
  const nid = index.notes.get(2).ratings.Priority.source;
  assert.equal(index.folderSources.get(nid), deck);
  assert.equal(score(index.fits.get("Priority/1"), index.sources.get(nid), 86400000), 2);
  assert.deepEqual(old, original);
  const restored = indexLibrary(JSON.parse(JSON.stringify(index.data)));
  assert.deepEqual(restored.data, index.data);
  assert.equal(restored.sources.size, 2);
});

Deno.test("root and filtered REPs migrate even if no ordinary cards remain", () => {
  const old = legacy();
  old.decks.push({ id: 3, parentId: null, name: "Filtered" });
  old.cards[0].did = 3;
  old.cards[0].odid = 2;
  old.cards[1].did = 1;
  old.notes[1].tags = ["REP"];
  const index = indexLibrary(old);
  assert.equal(index.notes.size, 0);
  assert.equal(index.decks.get(1).metadata.id, 2);
  assert.equal(index.decks.get(2).metadata.id, 1);
  assert.equal(index.decks.get(3).metadata, undefined);
  assert.equal(buildTree(index).root.total, 0);
  assert.equal(indexLibrary(index.data).sources.size, 2);
});

Deno.test("ambiguous reps and damaged folder backups fail without dropping data", () => {
  const bad = legacy();
  bad.notes[1].tags = ["rep"];
  assert.throws(() => indexLibrary(bad), /Ambiguous/);
  assert.equal(bad.cards.length, 2);
  for (
    const corrupt of [
      (d) => d.decks[1].metadata.states.pop(),
      (d) => d.decks[1].metadata.schedules[0].did = 1,
      (d) => d.decks[1].metadata.schedules[0].id = 102,
      (d) => d.decks[1].metadata.id = 2,
      (d) => d.decks[1].metadata.touches = [-1],
      (d) => delete d.decks[1].metadata,
    ]
  ) {
    const data = indexLibrary(legacy()).data;
    corrupt(data);
    assert.throws(() => indexLibrary(data));
  }
});

Deno.test("existing local records, checkpoint and folder metadata migrate together just once", async () => {
  const { info, cards, notes, decks, states } = legacy();
  const existing = { ...link, revision: 7, checked: 15 };
  globalThis.indexedDB = database({
    info: [info],
    cards,
    notes,
    decks,
    states,
    sync: [{ id: "current", stamp: "old", link: existing }],
  });
  try {
    const db = await openLibrary();
    const migrated = await loadLocal(db);
    assert.notEqual(migrated.stamp, "old");
    assert.deepEqual(migrated.link, { ...existing, upgrade: true });
    const tx = db.transaction(["notes", "decks", "states"]);
    assert.ok(!db.objectStoreNames.contains("cards"));
    assert.deepEqual(tx.objectStore("notes").getAll().result, [{
      ...notes[1],
      recurring: false,
      schedules: [schedule(cards[1])],
    }]);
    assert.deepEqual(tx.objectStore("states").getAll().result, []);
    assert.deepEqual(tx.objectStore("decks").get(2).result.metadata.schedules, [
      schedule(cards[0]),
    ]);
    await new Promise((resolve) => tx.oncomplete = resolve);
    const restored = await loadLocal(db);
    assert.equal(restored.stamp, migrated.stamp);
    assert.deepEqual(restored.library.data, migrated.library.data);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("a legacy encrypted snapshot upgrades safely across devices and yields to new edits", async () => {
  using host = await server(link.secret);
  const old = legacy();
  old.notes[0].tags.push("rec");
  old.notes[1].tags.push("REC");
  const mac = await syncOnce({ data: old }, { ...link, pending: true }, undefined, host.fetch);
  const phone = await syncOnce(null, link, undefined, host.fetch);
  assert.equal(phone.link.revision, 1);
  assert.equal(phone.link.upgrade, true);
  assert.equal(phone.library.notes.size, 1);
  const migrated = await syncOnce(phone.library, phone.link, undefined, host.fetch);
  assert.equal(migrated.link.revision, 2);
  assert.equal(migrated.link.upgrade, false);
  const remote = await syncOnce(null, link, undefined, host.fetch);
  assert.equal(remote.link.upgrade, false);
  assert.equal(remote.library.notes.get(2).recurring, true);
  assert.equal(remote.library.decks.get(2).metadata.recurring, true);
  assert.deepEqual(remote.library.notes.get(2).tags, ["rep::other", "prepare"]);
  assert.deepEqual(remote.library.decks.get(2).metadata.tags, ["Work", "rEp"]);
  assert.deepEqual(remote.library.data, phone.library.data);
  const changed = structuredClone(remote.library.data);
  changed.decks[1].metadata.title = "Newer folder";
  const newer = await syncOnce(
    indexLibrary(changed),
    { ...remote.link, pending: true },
    undefined,
    host.fetch,
  );
  const local = indexLibrary(old);
  const pull = await syncOnce(local, { ...mac.link, upgrade: true }, undefined, host.fetch);
  assert.equal(pull.link.revision, newer.link.revision);
  assert.equal(pull.library.decks.get(2).metadata.title, "Newer folder");
  const pending = await syncOnce(
    local,
    { ...mac.link, upgrade: true, pending: true },
    undefined,
    host.fetch,
  );
  assert.equal(pending.conflict.revision, newer.link.revision);
});

Deno.test("v2 card and folder tags migrate independently and persist after reopening", async () => {
  const { info, cards, notes, decks, states } = asLegacy(indexLibrary(legacy()).data, 2);
  const meta = decks[1].metadata;
  delete meta.recurring;
  delete notes[0].recurring;
  meta.tags.push("rec::Priority", "allrec::Priority");
  notes[0].tags.push("Rec", "rec", "recreation", "other::rec");
  const existing = { ...link, revision: 3 };
  globalThis.indexedDB = database({
    info: [{ ...info, format: "xado-cards-v2" }],
    cards,
    notes,
    decks,
    states,
    sync: [{ id: "current", stamp: "old", link: existing }],
  });
  try {
    const db = await openLibrary();
    const first = await loadLocal(db);
    const second = await loadLocal(db);
    assert.equal(first.stamp, second.stamp);
    assert.deepEqual(second.link, { ...existing, upgrade: true });
    const index = second.library;
    assert.equal(index.data.format, "xado-cards-v8");
    assert.equal(index.notes.get(2).recurring, true);
    assert.deepEqual(index.notes.get(2).tags, [
      "rep::other",
      "prepare",
      "recreation",
      "other::rec",
    ]);
    assert.equal(index.decks.get(2).metadata.recurring, false);
    assert.deepEqual(
      index.decks.get(2).metadata.tags,
      meta.tags.filter((t) => t !== "allrec::Priority"),
    );
    assert.equal(index.decks.get(2).parameters.allRecurring, true);
    assert.equal(index.decks.get(2).parameters.shareDecay, true);
    assert.deepEqual(indexLibrary(JSON.parse(JSON.stringify(index.data))).data, index.data);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("current snapshots require boolean recurrence and no standalone rec tag", () => {
  const data = indexLibrary(legacy()).data;
  data.decks[1].metadata.recurring = true;
  assert.equal(indexLibrary(data).notes.get(2).recurring, false);
  assert.equal(indexLibrary(data).decks.get(2).metadata.recurring, true);
  for (const item of [data.notes[0], data.decks[1].metadata]) {
    const initial = item.recurring;
    for (const value of [null, undefined, 0, "true"]) {
      item.recurring = value;
      assert.throws(() => indexLibrary(data));
    }
    item.recurring = initial;
    item.tags.push("Rec");
    assert.throws(() => indexLibrary(data));
    item.tags.pop();
  }
});

Deno.test("remove exact N/A tags for configured fields without changing scores or unrelated tags", () => {
  const old = legacy();
  old.info.fields.Capacity = {};
  old.notes[0].tags.push("NA::capACIty", "na::Unknown", "na::Capacity::child", "rec::Capacity");
  old.notes[0].ratings.Capacity = { source: null, atExport: null };
  old.notes[1].ratings.Capacity = { source: 2, atExport: null };
  const original = structuredClone(old);
  const current = indexLibrary(old);
  const meta = current.decks.get(2).metadata;
  assert.deepEqual(meta.tags, [
    "Work",
    "rEp",
    "na::Unknown",
    "na::Capacity::child",
    "rec::Capacity",
  ]);
  assert.deepEqual(meta.ratings, original.notes[0].ratings);
  assert.deepEqual(current.notes.get(2).ratings, original.notes[1].ratings);
  assert.deepEqual(old, original);
  assert.deepEqual(indexLibrary(JSON.parse(JSON.stringify(current.data))).data, current.data);
  meta.tags.push("na::Capacity");
  assert.throws(() => indexLibrary(current.data));
});

Deno.test("v3 upgrade preserves a folder's local N/A separately from its inherited score", async () => {
  const old = legacy();
  old.cards[0].did = 1;
  old.notes[1].tags = ["REP", "rec", "na::Priority"];
  const data = asLegacy(indexLibrary(old).data, 3);
  const folder = data.decks[1].metadata;
  delete folder.ratings.Priority.localNA;
  folder.tags.push("na::Priority");
  const { info, format, cards, notes, decks, states } = data;
  globalThis.indexedDB = database({
    info: [{ ...info, format }],
    cards,
    notes,
    decks,
    states,
    sync: [{ id: "current", stamp: "v3", link }],
  });
  try {
    const db = await openLibrary();
    const first = await loadLocal(db);
    const restored = await loadLocal(db);
    assert.equal(first.stamp, restored.stamp);
    assert.equal(restored.link.upgrade, true);
    const migrated = restored.library.decks.get(2).metadata;
    assert.equal(migrated.recurring, true);
    assert.deepEqual(migrated.tags, ["REP"]);
    assert.deepEqual(migrated.ratings.Priority, { source: 1, atExport: 2, localNA: true });
    assert.deepEqual(restored.library.decks.get(1).metadata.ratings.Priority, {
      source: 1,
      atExport: 2,
    });
    using host = await server(link.secret);
    await syncOnce(restored.library, restored.link, undefined, host.fetch);
    const phone = await syncOnce(null, link, undefined, host.fetch);
    assert.deepEqual(phone.library.data, restored.library.data);
    assert.equal(phone.link.upgrade, false);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("v7 upgrades use only note IDs for tasks, folder schedules and encrypted backups", async () => {
  const old = asLegacy(indexLibrary(legacy()).data, 7);
  old.info.settings = { rules: [], presets: [], homes: [], historical: [] };
  old.info.lockouts = [{ kind: "note", id: 2, until: 10000 }];
  const task = old.cards[0], folder = old.decks[1].metadata.scheduling;
  task.reviews = [{ id: 456, cid: task.id, ease: 3 }];
  folder.reviews[0].cid = folder.id;
  const original = structuredClone(old);
  const restored = readBackup(JSON.stringify(old));
  assert.deepEqual(old, original);
  assert.equal(restored.data.format, "xado-cards-v8");
  assert.ok(!("cards" in restored.data));
  assert.deepEqual(restored.data.info, old.info);
  assert.deepEqual(restored.notes.get(2).schedules[0].reviews, [{ id: 456, ease: 3 }]);
  const meta = restored.decks.get(2).metadata;
  assert.deepEqual(meta.schedules[0].reviews, [{ id: 123, ease: 2 }]);
  assert.ok(!("scheduling" in meta));
  for (const note of restored.sources.values()) {
    for (const schedule of note.schedules) {
      assert.ok(!("id" in schedule) && !("nid" in schedule));
    }
  }
  using host = await server(link.secret);
  const sent = await syncOnce({ data: old }, { ...link, pending: true }, undefined, host.fetch);
  const { format, info, ...rows } = old;
  const local = database({
    ...rows,
    info: [{ ...info, format }],
    sync: [{ id: "current", stamp: "before", link: sent.link }],
  });
  globalThis.indexedDB = local;
  try {
    const db = await openLibrary();
    assert.ok(!db.objectStoreNames.contains("cards"));
    const mac = await loadLocal(db);
    assert.deepEqual(mac.library.data, restored.data);
    assert.deepEqual(mac.link, { ...sent.link, upgrade: true });
    const phone = await syncOnce(null, link, undefined, host.fetch);
    assert.deepEqual(phone.library.data, mac.library.data);
    const latest = await syncOnce(mac.library, mac.link, undefined, host.fetch);
    const synced = await syncOnce(phone.library, phone.link, undefined, host.fetch);
    assert.deepEqual(synced.library.data, restored.data);
    assert.equal(synced.link.revision, latest.link.revision);
    assert.equal(synced.link.upgrade, false);
    assert.equal((await loadLocal(await openLibrary())).stamp, mac.stamp);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("an invalid v7 schedule leaves the old database and pending sync untouched", async () => {
  const { format, info, ...rows } = asLegacy(indexLibrary(legacy()).data, 7);
  rows.cards[0].nid = 999;
  const local = database({
    ...rows,
    info: [{ ...info, format }],
    sync: [{ id: "current", stamp: "pending", link: { ...link, pending: true } }],
  });
  const before = local.snapshot();
  globalThis.indexedDB = local;
  try {
    await assert.rejects(openLibrary(), /Invalid/);
    assert.deepEqual(local.snapshot(), before);
  } finally {
    delete globalThis.indexedDB;
  }
});
