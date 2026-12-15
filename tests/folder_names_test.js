import assert from "node:assert/strict";
import { acceptLibrary, recoverFolderNames } from "../dist/folder-names.js";
import { indexLibrary, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import { addFolder, editFolder, ensureFolder, setLive } from "../dist/editor.js";
import { folderLabel, itemTitle } from "../dist/tree.js";
import { problem } from "../dist/competitions.js";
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
  assert.equal(folderLabel(next, child), "Work::Inside");
  assert.equal(itemTitle(next, child.metadata), "Work::Inside");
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
  assert.equal(problem(next, "Priority").players.find((p) => p.nid === 20).tournament, fit.folder);
  assert.deepEqual(readBackup(JSON.stringify(next.data)).data, next.data);
});

function broken(name = "Renamed") {
  const base = indexLibrary(fixture());
  const index = addFolder(base, base.folders.get(2), "Original");
  const folder = index.data.folders.at(-1);
  folder.metadata.title = folder.metadata.fields.Title = name;
  index.notes.get(1).schedules[0].folderId = folder.id;
  index.data.states[0].state.folder = folder.name;
  return indexLibrary(index.data);
}

Deno.test("an independent item title never renames its folder and an unsafe repair never merges folders", () => {
  const i = broken();
  const id = i.data.folders.at(-1).id;
  const next = addFolder(i, i.folders.get(2), "RENAMED");
  assert.equal(recoverFolderNames(next), next);
  assert.throws(
    () => editFolder(next, next.folders.get(id), { ...edit, parentId: 2, name: "renamed" }),
    /unique/,
  );
  for (const title of ["", "A::B", "A:", ":B", "A\nB"]) {
    const invalid = broken(title);
    assert.equal(recoverFolderNames(invalid), invalid);
    assert.throws(() => editFolder(i, i.folders.get(id), { ...edit, parentId: 2, name: title }));
  }
  const older = ensureFolder(i, i.folders.get(2));
  const meta = older.folders.get(2).metadata;
  meta.title = meta.fields.Title = "Descriptive item title";
  const fixed = recoverFolderNames(older);
  assert.equal(fixed.folders.get(2).name, "xado::Child");
  const edited = editFolder(fixed, fixed.folders.get(2), { ...edit, name: "Parent" });
  assert.equal(edited.folders.get(2).metadata.title, meta.title);
  assert.equal(edited.folders.get(id).name, "xado::Parent::Renamed");
  assert.equal(recoverFolderNames(edited), edited);
});

Deno.test("repair survives a cold restart and encrypted sync without overwriting newer edits", async () => {
  const secret = "1d".repeat(24);
  using host = await server(secret);
  const initial = broken();
  const id = initial.data.folders.at(-1).id;
  const empty = { secret, revision: 0, pending: false, checked: 0 };
  const original = await syncOnce(initial, { ...empty, pending: true }, undefined, host.fetch);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const saved = await writeLocal(db, await loadLocal(db), initial, original.link);
    const repaired = await acceptLibrary(db, saved);
    assert.ok(repaired.link.repairPending && !repaired.link.pending);
    db.close();
    const reopened = await openLibrary();
    const cold = await loadLocal(reopened);
    assert.equal(cold.library.tree.byId.get(id).name, "Renamed");
    assert.equal(cold.library.tree.byId.get(id).cards[0].id, 1);
    assert.equal(cold.library.fits.get("Priority/1").state.folder, "xado::Child::Renamed");
    assert.equal(await acceptLibrary(reopened, cold), cold);
    const sent = await syncOnce(cold.library, cold.link, undefined, host.fetch);
    assert.equal(sent.link.revision, 2);
    assert.ok(!sent.link.repairPending);
    const phone = await syncOnce(null, empty, undefined, host.fetch);
    assert.deepEqual(phone.library.data, cold.library.data);
    const edited = setLive(phone.library, 1, true);
    await syncOnce(edited, { ...phone.link, pending: true }, undefined, host.fetch);
    const stale = await syncOnce(cold.library, cold.link, undefined, host.fetch);
    assert.equal(stale.link.revision, 3);
    assert.equal(stale.library.notes.get(1).live, true);
    assert.equal(stale.library.tree.byId.get(id).name, "Renamed");
  } finally {
    globalThis.indexedDB = previous;
  }
});
