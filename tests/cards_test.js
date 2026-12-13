import assert from "node:assert/strict";
import { indexLibrary, loadLocal, openLibrary, score, writeLocal } from "../dist/storage.js";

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
      (x) => x.cards.pop(),
      (x) => x.cards[1].id = x.cards[0].id,
      (x) => x.cards[0].nid = 999,
      (x) => x.decks.pop(),
      (x) => x.states.pop(),
      (x) => x.states[0].state.decay_timescales_days[0] = 0,
      (x) => x.notes[0].ratings.Priority.source = 42,
      (x) => x.notes[0].fields.Title = [],
    ]
  ) {
    const data = fixture();
    corrupt(data);
    assert.throws(() => indexLibrary(data));
  }
});

Deno.test("each note appears once and preserves the reviews from all its templates", () => {
  const old = fixture();
  old.cards[0].queue = -1;
  old.cards[0].reviews = [{ id: 300, cid: 101 }];
  old.cards.push({ ...old.cards[0], id: 103, did: 1, queue: 0, reviews: [{ id: 400, cid: 103 }] });
  old.info.count++;
  const current = indexLibrary(old);
  assert.equal(current.data.info.count, 2);
  assert.equal(current.tree.root.total, 2);
  assert.deepEqual(current.tree.root.cards, [current.notes.get(1)]);
  assert.deepEqual(current.notes.get(1).schedules.map((s) => s.reviews), [[{ id: 400 }], [{
    id: 300,
  }]]);
  assert.ok(current.touches.has("1/300") && current.touches.has("1/400"));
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
    const { data } = indexLibrary(fixture());
    corrupt(data);
    assert.throws(() => indexLibrary(data), /Invalid/);
  }
});

Deno.test("upgrade a v1 import, reject stale writes, keep secrets out of backups", async () => {
  const original = indexLibrary(fixture()).data;
  const { info, cards, notes, decks, states } = fixture();
  globalThis.indexedDB = database({ info: [info], cards, notes, decks, states });
  try {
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
