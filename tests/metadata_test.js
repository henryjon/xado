import assert from "node:assert/strict";
import { indexLibrary, loadLocal, openLibrary, score } from "../dist/storage.js";
import { buildTree } from "../dist/tree.js";
import { syncOnce } from "../dist/sync.js";
import { fixture } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

function legacy() {
  const data = fixture();
  data.format = "xado-cards-v1";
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
  assert.equal(index.data.format, "xado-cards-v2");
  assert.equal(index.data.info.count, 1);
  assert.deepEqual(index.data.cards, [old.cards[1]]);
  assert.deepEqual(index.data.notes, [old.notes[1]]);
  assert.deepEqual(index.data.states, []);
  assert.equal(index.notes.has(1), false);
  assert.equal(index.cards.has(101), false);
  assert.equal(root.total, 1);
  assert.equal(root.children[0].total, 1);
  assert.equal(index.decks.get(1).metadata, undefined);
  assert.deepEqual(deck.metadata, {
    ...old.notes[0],
    scheduling: old.cards[0],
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
  assert.equal(index.cards.size, 0);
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
      (d) => d.decks[1].metadata.scheduling.did = 1,
      (d) => d.decks[1].metadata.scheduling.id = 102,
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
    const tx = db.transaction(["cards", "notes", "decks", "states"]);
    assert.deepEqual(tx.objectStore("cards").getAll().result, [cards[1]]);
    assert.deepEqual(tx.objectStore("notes").getAll().result, [notes[1]]);
    assert.deepEqual(tx.objectStore("states").getAll().result, []);
    assert.deepEqual(tx.objectStore("decks").get(2).result.metadata.scheduling, cards[0]);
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
  const mac = await syncOnce({ data: old }, { ...link, pending: true }, undefined, host.fetch);
  const phone = await syncOnce(null, link, undefined, host.fetch);
  assert.equal(phone.link.revision, 1);
  assert.equal(phone.link.upgrade, true);
  assert.equal(phone.library.cards.size, 1);
  const migrated = await syncOnce(phone.library, phone.link, undefined, host.fetch);
  assert.equal(migrated.link.revision, 2);
  assert.equal(migrated.link.upgrade, false);
  const remote = await syncOnce(null, link, undefined, host.fetch);
  assert.equal(remote.link.upgrade, false);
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
