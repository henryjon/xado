import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import { withHistory } from "../dist/history.js";
import { selectEvents } from "../dist/activity.js";
import { syncOnce } from "../dist/sync.js";
import { database } from "./indexed_db.js";
import { fixture } from "./fixture.js";
import { server } from "./server.js";

function example() {
  const at = Date.parse("2025-04-01T07:03:03+02:00");
  function comparison(field, second, archived) {
    return {
      id: field + "/" + at + "/1/" + second,
      field,
      first: { nid: 1, title: "Old title", days: 0 },
      second: { nid: second, title: "No longer present", days: null },
      archived,
      at,
      timestamp: "2025-04-01T07:03:03+02:00",
      outcome: archived ? "draw" : "second",
    };
  }
  return {
    format: "xado-history-v1",
    libraryId: "sample",
    profile: "Example",
    touches: [{ id: "1/86400000", nid: 1, title: "Before rename", at: 86400000, source: "Anki" }, {
      id: "1/" + at,
      nid: 1,
      title: "Current touch",
      at,
      source: "Pythonista",
    }, { id: "44/" + at, nid: 44, title: "Missing", at, source: "Pythonista" }],
    comparisons: [
      comparison("Priority", 44, false),
      comparison("Priority", 45, false),
      comparison("Retired", 45, true),
    ],
  };
}

Deno.test("merge old reviews and library touches, keep deleted participants and multiple comparisons in the same second", () => {
  const old = fixture();
  old.cards[0].reviews = [{ id: 86400000 }];
  old.notes[1].touches = [12345];
  const base = indexLibrary(old);
  assert.equal(base.touches.get("1/86400000").source, "Anki");
  const one = updateParameters(base, 2, {
    ...base.decks.get(2).parameters,
    branch: "recursive",
    allRecurring: true,
  });
  const lib = indexLibrary(withHistory(one.data, example()));
  assert.equal(lib.touches.size, 4);
  assert.equal(lib.comparisons.size, 3);
  assert.equal(lib.touches.get("1/86400000").title, "Before rename");
  assert.deepEqual(lib.notes.get(1).touches, [example().touches[1].at, 86400000]);
  assert.deepEqual(lib.notes.get(2).touches, [12345]);
  assert.deepEqual(lib.data.decks, one.data.decks);
  assert.deepEqual(withHistory(lib.data, example()), lib.data);
  assert.deepEqual(lib.data, indexLibrary(JSON.parse(JSON.stringify(lib.data))).data);
  assert.equal(lib.notes.has(44), false);
  assert.equal(selectEvents(lib, "#touches", "before", true, "", "").length, 1);
  assert.equal(selectEvents(lib, "#touches", "", false, "", "")[0].at, 12345);
  assert.equal(selectEvents(lib, "#comparisons", "", true, "Priority", "active").length, 2);
  assert.equal(selectEvents(lib, "#comparisons", "45", true, "", "archived")[0].outcome, "draw");
  assert.equal(selectEvents(lib, "#comparisons", "old title", true, "", "").length, 3);
});

Deno.test("reject mismatched profile, library, invalid events or duplicates before writing", () => {
  const original = indexLibrary(fixture()).data;
  const before = structuredClone(original);
  for (
    const corrupt of [
      (f) => f.libraryId = "another",
      (f) => f.profile = "another",
      (f) => f.format = "other",
      (f) => f.touches[0].at = -1,
      (f) => f.touches.push(f.touches[0]),
      (f) => f.comparisons[0].first.days = -1,
      (f) => f.comparisons[0].outcome = "bogus",
      (f) => f.comparisons[0].second.nid = 0,
      (f) => f.comparisons.push(f.comparisons[0]),
      (f) => f.comparisons[0].timestamp = "invalid",
      (f) => f.comparisons[0].archived = null,
    ]
  ) {
    const file = example();
    corrupt(file);
    assert.throws(() => withHistory(original, file));
  }
  assert.deepEqual(original, before);
  assert.throws(() => indexLibrary({ ...original, comparisons: undefined }));
});

Deno.test("history persists through offline restart, encrypted transfer, simultaneous edits and removal", async () => {
  const secret = "b2".repeat(24);
  using host = await server(secret);
  const start = { secret, checked: 0, pending: true, revision: 0 };
  const base = indexLibrary(fixture());
  const old = await syncOnce(base, start, undefined, host.fetch);
  const library = indexLibrary(withHistory(base.data, example()));
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const local = await writeLocal(db, await loadLocal(db), library, {
      ...old.link,
      pending: true,
    });
    const restored = await loadLocal(db);
    assert.deepEqual(restored.library.data, library.data);
    const sent = await syncOnce(restored.library, restored.link, undefined, host.fetch);
    assert.equal(sent.link.revision, 2);
    const payload = host.db.prepare("SELECT payload FROM library").get().payload;
    assert.equal(new TextDecoder().decode(payload).includes("Before rename"), false);
    const phone = await syncOnce(base, old.link, undefined, host.fetch);
    assert.deepEqual(phone.library.data, library.data);
    const changed = structuredClone(library.data);
    changed.comparisons[0].outcome = "draw";
    const conflict = await syncOnce(indexLibrary(changed), restored.link, undefined, host.fetch);
    assert.equal(conflict.conflict.revision, 2);
    assert.equal(conflict.conflict.comparisons, 3);
    assert.equal(conflict.conflict.touches, 3);
    const identical = await syncOnce(library, restored.link, undefined, host.fetch);
    assert.equal(identical.link.pending, false);
    await writeLocal(db, local, null, null);
    const tx = db.transaction(["touches", "comparisons"]);
    for (const name of ["touches", "comparisons"]) {
      assert.deepEqual(tx.objectStore(name).getAll().result, []);
    }
    await new Promise((resolve) => tx.oncomplete = resolve);
  } finally {
    delete globalThis.indexedDB;
  }
});
