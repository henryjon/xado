import assert from "node:assert/strict";
import { indexLibrary, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import { addFolder, editFolder, ensureFolder, setLive } from "../dist/editor.js";
import { folderLabel, itemTitle } from "../dist/tree.js";
import { answer, problem } from "../dist/competitions.js";
import { prepare } from "../dist/contract.js";
import { syncOnce } from "../dist/sync.js";
import { fixture, fixtureFolder } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

const edit = { notes: "Updated", tags: ["list"], url: "", recurring: false, parentId: 1 };

Deno.test("renaming a branch updates descendant paths, requirements and model groups atomically", () => {
  const data = fixture();
  const old = "xado::Child", inside = old + "::Inside";
  data.folders.push(fixtureFolder(3, 2, inside), fixtureFolder(4, 1, old + "ish"));
  data.folders[1].parameters.branch = "recursive";
  data.folders[1].parameters.shareDecay = true;
  data.folders[2].parameters.branch = "one";
  data.notes[1].schedules[0].folderId = 3;
  const meta = {
    ...structuredClone(data.notes[1]),
    id: 20,
    title: inside,
    fields: { Title: inside, Notes: "" },
    states: [{
      ...data.states[0],
      id: "Priority/20",
      nid: 20,
      state: { ...data.states[0].state, title: inside, folder: inside, tournament: old },
    }],
  };
  data.folders[2].metadata = meta;
  Object.assign(data.states[0].state, {
    folder: old,
    tournament: old,
    shared_freshness_tournament: old,
  });
  const historical = { field: "Priority", nid: 91, folder: inside, recurring: true, shared: old };
  data.info.retired = [{ ...historical, nid: 92 }];
  data.info.lockouts = [{ kind: "folder", id: 3, until: Date.now() + 60000 }];
  const bound = { field: "Priority", nid: meta.id, op: "<=" };
  data.info.settings = {
    rules: [{
      name: "Test",
      description: old,
      tags: [],
      detector: "manual",
      outside: false,
      implies: [],
      folders: ["Child::Inside", old, old + "ish"],
    }],
    historical: [historical],
    presets: [{ label: "Test", entropy: 4, available: [], unavailable: [], bounds: [bound] }],
    homes: [],
  };
  const base = indexLibrary(data);
  const original = ensureFolder(base, base.folders.get(2));
  const before = structuredClone(original.data);
  const next = editFolder(original, original.folders.get(2), { ...edit, name: "  Work  " });
  assert.deepEqual(original.data, before);
  assert.equal(next.tree.byId.get(2).name, "Work");
  assert.equal(next.folders.get(2).metadata.title, "Work");
  assert.equal(next.folders.get(2).metadata.fields.Title, "Work");
  assert.equal(next.folders.get(2).metadata.body, edit.notes);
  assert.equal(next.folders.get(2).metadata.fields.Notes, edit.notes);
  assert.deepEqual(next.folders.get(2).metadata.tags, edit.tags);
  const child = next.folders.get(3);
  assert.equal(folderLabel(next, child), "Work/Inside");
  assert.equal(itemTitle(next, child.metadata), "Work/Inside");
  assert.equal(child.metadata.fields.Title, child.name);
  assert.equal(child.metadata.states[0].state.title, child.name);
  assert.equal(child.metadata.states[0].state.folder, child.name);
  assert.equal(child.metadata.states[0].state.tournament, "xado::Work");
  assert.equal(next.folders.get(4), original.folders.get(4));
  assert.equal(next.notes.get(2), original.notes.get(2));
  assert.equal(next.data.touches, original.data.touches);
  const { settings, retired, lockouts } = next.data.info;
  assert.deepEqual(settings.rules[0].folders, ["Work::Inside", "xado::Work", old + "ish"]);
  assert.equal(settings.rules[0].description, old);
  assert.deepEqual(prepare(next).items.get(2).needs, ["Test"]);
  assert.deepEqual(settings.presets[0].bounds, [bound]);
  assert.deepEqual(lockouts, data.info.lockouts);
  for (const p of [...settings.historical, ...retired]) {
    assert.equal(p.folder, child.name);
    assert.equal(p.shared, "xado::Work");
  }
  const fit = next.fits.get("Priority/1").state;
  assert.equal(fit.folder, "xado::Work");
  assert.equal(fit.tournament, fit.folder);
  assert.equal(fit.shared_freshness_tournament, fit.folder);
  const tournament = (at) =>
    problem(next, "Priority", undefined, at).players.find((p) => p.nid === 20).tournament;
  assert.equal(tournament(lockouts[0].until - 1), "");
  assert.equal(tournament(lockouts[0].until), fit.folder);
  assert.deepEqual(readBackup(JSON.stringify(next.data)).data, next.data);
});

Deno.test("existing names containing a slash can still be edited and moved intact", () => {
  const data = fixture();
  data.folders.push(fixtureFolder(3, 2, "xado::Child::AC/DC"));
  const index = indexLibrary(data);
  assert.throws(() => addFolder(index, index.folders.get(2), "A/B"), /parent folder/);
  const moved = editFolder(index, index.folders.get(3), { ...edit, name: "AC/DC" });
  const folder = moved.folders.get(3);
  assert.equal(folder.metadata.body, edit.notes);
  assert.equal(folder.name, "xado::AC/DC");
  assert.equal(folderLabel(moved, folder), "AC\\/DC");
  assert.equal(moved.tree.byId.get(3).name, "AC/DC");
});

Deno.test("titles can match names or paths and survive renames, moves and backup exactly", () => {
  const base = indexLibrary(fixture());
  const parent = base.folders.get(2);
  const added = addFolder(base, parent, "Original");
  const folder = added.data.folders.at(-1);
  const sibling = addFolder(added, parent, "Sibling");
  const changes = { ...edit, parentId: 2, name: "Original" };
  assert.throws(() => editFolder(sibling, folder, { ...changes, name: "sibling" }), /unique/);
  for (const name of ["", "A/B", "A::B", "A:", ":B", "A\nB"]) {
    assert.throws(() => editFolder(sibling, folder, { ...changes, name }));
  }
  for (
    const title of [
      "Original",
      "Child/Original",
      "Child::Original",
      folder.name,
      "Sibling",
      "Read a book",
    ]
  ) {
    const changed = editFolder(sibling, folder, { ...changes, itemTitle: title });
    const nested = changed.folders.get(folder.id);
    assert.equal(nested.name, folder.name);
    assert.equal(nested.metadata.fields.Title, title);
    assert.equal(itemTitle(changed, nested.metadata), title);
    const restored = readBackup(JSON.stringify(changed.data));
    const renamed = editFolder(restored, parent, { ...edit, name: "Parent" });
    assert.equal(renamed.folders.get(folder.id).name, "xado::Parent::Original");
    assert.equal(itemTitle(renamed, renamed.folders.get(folder.id).metadata), title);
    const moved = editFolder(renamed, nested, { ...edit, name: "New" });
    const after = moved.folders.get(folder.id);
    assert.equal(after.name, "xado::New");
    assert.equal(itemTitle(moved, after.metadata), title);
    assert.equal(after.metadata.fields.Title, title);
    const cleared = editFolder(moved, after, { ...edit, name: "New", itemTitle: "" });
    const follow = editFolder(cleared, after, { ...edit, name: "Latest" });
    assert.equal(itemTitle(follow, follow.folders.get(folder.id).metadata), "Latest");
  }
});

Deno.test("folder titles stay independent of metadata IDs, templates, paths and fitted labels", () => {
  const data = fixture();
  data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
  const start = indexLibrary(data);
  const older = ensureFolder(start, start.folders.get(3));
  const folder = older.folders.get(3);
  const meta = folder.metadata;
  delete meta.titleMode;
  meta.title = meta.fields.Title = folder.name;
  meta.states = [{
    ...data.states[0],
    id: "Priority/" + meta.id,
    nid: meta.id,
    state: { ...data.states[0].state, title: folder.name, folder: folder.name },
  }];
  const index = indexLibrary(older.data);
  const title = "Take a walk";
  const updated = editFolder(index, folder, {
    ...edit,
    name: "Inside",
    parentId: 2,
    itemTitle: title,
  });
  const result = updated.folders.get(3);
  assert.equal(result.name, folder.name);
  assert.equal(result.metadata.id, meta.id);
  assert.equal(result.metadata.title, title);
  assert.equal(result.metadata.fields.Title, title);
  assert.equal(result.metadata.states[0].state.title, title);
  assert.equal(result.metadata.states[0].state.folder, folder.name);
  assert.equal(index.folders.get(3).metadata.title, folder.name);
  const q = { first: { nid: meta.id, days: null }, second: { nid: 1, days: null } };
  const entry = answer(updated, "Priority", q, "first");
  const saved = indexLibrary({ ...updated.data, comparisons: [entry] });
  const later = editFolder(saved, result, { ...edit, name: "Moved", itemTitle: "New title" });
  assert.equal(later.data.comparisons[0].first.title, title);
  assert.equal(later.folders.get(3).metadata.title, "New title");
  const invalid = structuredClone(later.data);
  invalid.folders[2].metadata.titleMode = "bad";
  assert.throws(() => readBackup(JSON.stringify(invalid)));
});

Deno.test("a title-only edit survives restart, backup and encrypted sync without renaming the folder", async () => {
  const secret = "1d".repeat(24);
  using host = await server(secret);
  const base = indexLibrary(fixture());
  const initial = addFolder(base, base.folders.get(2), "Original");
  const folder = initial.data.folders.at(-1), id = folder.id;
  const empty = { secret, revision: 0, pending: false, checked: 0 };
  const original = await syncOnce(initial, { ...empty, pending: true }, undefined, host.fetch);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const saved = await writeLocal(db, await loadLocal(db), initial, original.link);
    const titled = editFolder(initial, folder, {
      ...edit,
      parentId: 2,
      name: "Original",
      itemTitle: "A descriptive title",
    });
    await writeLocal(db, saved, titled, { ...saved.link, pending: true });
    db.close();
    const reopened = await openLibrary();
    const cold = await loadLocal(reopened);
    assert.equal(cold.library.tree.byId.get(id).name, "Original");
    assert.equal(
      itemTitle(cold.library, cold.library.folders.get(id).metadata),
      "A descriptive title",
    );
    const sent = await syncOnce(cold.library, cold.link, undefined, host.fetch);
    assert.equal(sent.link.revision, 2);
    const phone = await syncOnce(null, empty, undefined, host.fetch);
    assert.deepEqual(phone.library.data, cold.library.data);
    const restored = readBackup(JSON.stringify(phone.library.data));
    const edited = setLive(restored, 1, true);
    await syncOnce(edited, { ...phone.link, pending: true }, undefined, host.fetch);
    const latest = await syncOnce(cold.library, sent.link, undefined, host.fetch);
    assert.equal(latest.link.revision, 3);
    assert.equal(latest.library.notes.get(1).live, true);
    assert.equal(latest.library.tree.byId.get(id).name, "Original");
    assert.equal(
      itemTitle(latest.library, latest.library.folders.get(id).metadata),
      "A descriptive title",
    );
  } finally {
    globalThis.indexedDB = previous;
  }
});
