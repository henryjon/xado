import assert from "node:assert/strict";
import { indexLibrary, readBackup, score } from "../dist/storage.js";
import { prepare } from "../dist/contract.js";
import { setRecurring, touch } from "../dist/editor.js";
import { fixture, fixtureFolder } from "./fixture.js";

function folderLibrary() {
  const data = fixture();
  const meta = data.notes.shift();
  data.info.count = 1;
  data.folders[1].parameters.branch = "one";
  meta.tags = ["Work"];
  meta.schedules[0].reviews = [{ id: 123, ease: 2 }];
  data.folders[1].metadata = { ...meta, states: data.states };
  data.states = [];
  data.notes[0].tags = ["work::other", "prepare"];
  return data;
}

Deno.test("restore rejects outdated metadata but keeps custom fields and reviews", () => {
  const data = folderLibrary();
  data.notes[0].fields.queue = "User field";
  data.notes[0].fields.sfld = "Also a user field";
  data.folders[1].metadata.schedules[0].reviews[0].ivl = 3;
  assert.deepEqual(readBackup(JSON.stringify(data)).data, data);
  for (
    const change of [
      (d) => d.notes[0].sfld = "Old",
      (d) => d.folders[1].metadata.guid = "old",
      (d) => d.notes[0].schedules.push({ ...d.notes[0].schedules[0], queue: 0 }),
      (d) => d.folders[1].metadata.schedules[0].ivl = 0,
      (d) => d.info.fields.Priority.deck = "Old path",
      (d) => d.notes[0].ratings.Priority.localNA = true,
    ]
  ) {
    const old = structuredClone(data);
    change(old);
    assert.throws(() => readBackup(JSON.stringify(old)), /Invalid/);
  }
});

Deno.test("folder metadata stays separate from active notes and supplies scores and touches", () => {
  const data = folderLibrary();
  const index = readBackup(JSON.stringify(data));
  assert.deepEqual(index.data, data);
  assert.equal(index.notes.size, 1);
  assert.equal(index.notes.has(1), false);
  assert.equal(index.tree.root.total, 1);
  assert.equal(index.tree.root.children[0].total, 1);
  assert.equal(index.folders.get(1).metadata, undefined);
  const nid = index.notes.get(2).ratings.Priority.source;
  assert.equal(index.folderSources.get(nid), index.folders.get(2));
  assert.equal(score(index.fits.get("Priority/1"), index.sources.get(nid), 86400000), 2);
  assert.equal(index.touches.get("1/86400000").nid, nid);
  assert.equal(index.sources.size, 2);
});

Deno.test("a Uniform score uses the folder’s decay and touch history independently of the card", () => {
  const data = folderLibrary();
  data.folders[1].metadata.recurring = true;
  const index = indexLibrary(data);
  const now = 2 * 86400000;
  const touched = touch(index, 2, now);
  const changed = setRecurring(touched, touched.notes.get(2), true);
  for (const library of [index, touched, changed]) {
    const { items } = prepare(library, now);
    assert.equal(items.get(1).values.Priority, 3 - Math.exp(-1));
    assert.equal(items.get(2).values.Priority, items.get(1).values.Priority);
    assert.deepEqual(library.folders.get(2).metadata.touches, [86400000]);
  }
  assert.deepEqual(touched.notes.get(2).touches, [now]);
  const constant = setRecurring(changed, changed.folders.get(2), false);
  assert.equal(prepare(constant, now).items.get(2).values.Priority, 3);
  assert.equal(constant.notes.get(2).recurring, true);
});

Deno.test("filtered folder metadata survives even if no ordinary cards remain", () => {
  const data = folderLibrary();
  data.folders.push(fixtureFolder(3, null, "Filtered"));
  const schedule = data.folders[1].metadata.schedules[0];
  schedule.folderId = 3;
  schedule.originalFolderId = 2;
  data.notes = [];
  data.info.count = 0;
  const index = indexLibrary(data);
  assert.equal(index.folderSources.get(1).id, 2);
  assert.equal(index.tree.root.total, 0);
  assert.equal(indexLibrary(index.data).sources.size, 1);
});

Deno.test("reject damaged folder backups and missing parameter settings", () => {
  for (
    const corrupt of [
      (d) => d.folders[1].metadata.states.pop(),
      (d) => d.folders[1].metadata.schedules[0].folderId = 1,
      (d) => d.folders[1].metadata.schedules[0].id = 102,
      (d) => d.folders[1].metadata.id = 2,
      (d) => d.folders[1].metadata.touches = [-1],
      (d) => delete d.folders[1].metadata,
      (d) => delete d.folders[1].parameters,
      (d) => delete d.folders[1].parameters.allRecurring,
      (d) => d.notes[0].ratings.Priority.source = 999,
    ]
  ) {
    const data = folderLibrary();
    corrupt(data);
    assert.throws(() => indexLibrary(data));
  }
});

Deno.test("current snapshots require boolean recurrence", () => {
  const data = folderLibrary();
  data.folders[1].metadata.recurring = true;
  assert.equal(indexLibrary(data).notes.get(2).recurring, false);
  assert.equal(indexLibrary(data).folders.get(2).metadata.recurring, true);
  for (const item of [data.notes[0], data.folders[1].metadata]) {
    const initial = item.recurring;
    for (const value of [null, undefined, 0, "true"]) {
      item.recurring = value;
      assert.throws(() => indexLibrary(data));
    }
    item.recurring = initial;
  }
});
