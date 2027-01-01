import assert from "node:assert/strict";
import { refit } from "../dist/actions.js";
import { answer, problem } from "../dist/competitions.js";
import { itemLockouts, prepare } from "../dist/contract.js";
import {
  addFolder,
  editFolder,
  ensureFolder,
  moveCards,
  planFolderDeletion,
} from "../dist/editor.js";
import { resolvePriority, startsPriorityTournament } from "../dist/parameters.js";
import { parseRuleFolderPath, ruleFolderPaths } from "../dist/rules.js";
import { indexLibrary, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import { syncOnce } from "../dist/sync.js";
import { addPending, fixture, fixtureFolder } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

function library() {
  const data = fixture();
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::Inside"),
    fixtureFolder(4, 3, "xado::Child::Inside::Deep"),
    fixtureFolder(5, 1, "xado::Office"),
    fixtureFolder(6, 5, "xado::Office::Team"),
    fixtureFolder(7, 1, "xado::Childish"),
    fixtureFolder(8, null, "Filtered"),
  );
  data.folders[1].parameters.branch = "recursive";
  data.folders[5].parameters.branch = "one";
  // One card directly inside Child, another in Deep via its original folder.
  Object.assign(data.notes[1].schedules[0], { folderId: 8, originalFolderId: 4 });
  data.states[0].state.folder = "xado::Child";
  data.states[0].state.tournament = "xado::Child";
  const rule = (name, ...folders) => ({
    name,
    folders,
    description: "",
    tags: [],
    detector: "manual",
    outside: false,
    implies: [],
  });
  data.info.settings = {
    rules: [
      rule("Inside", "Child::Inside", "xado::Child::Inside::Deep"),
      rule("At work", "Office"),
      rule("Other", "Childish"),
    ],
    homes: [],
    presets: [],
    historical: [],
  };
  const until = Date.now() + 60000;
  data.info.lockouts = [5, 3].map((id) => ({ kind: "folder", id, until: until + id }));
  let index = indexLibrary(data);
  for (const id of [2, 5, 6]) index = ensureFolder(index, index.folders.get(id));
  const question = { first: { nid: 1, days: null }, second: { nid: 2, days: null } };
  const event = answer(index, question, "first");
  return indexLibrary({ ...index.data, comparisons: [event] });
}

function move(index, parentId, name = "Child") {
  return editFolder(index, index.folders.get(2), {
    parentId,
    name,
    notes: "Updated",
    tags: [],
    recurring: false,
    url: "",
  });
}

Deno.test("folder lockouts follow parents, ignoring cards with the same ID and child locks", () => {
  const data = fixture();
  data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
  const parent = { kind: "folder", id: 2, until: 3000 };
  const nested = { kind: "folder", id: 3, until: 2000 };
  const card = { kind: "note", id: 2, until: 4000 };
  data.info.lockouts = [nested, parent, card];
  const base = indexLibrary(data);
  const index = ensureFolder(base, base.folders.get(3));
  const inside = index.folders.get(3);
  assert.deepEqual(itemLockouts(index, index.folders.get(2), 1000), [parent]);
  assert.deepEqual(itemLockouts(index, index.notes.get(2), 1000), [card, parent]);
  for (const item of [inside, inside.metadata]) {
    assert.deepEqual(itemLockouts(index, item, 1000), [parent, nested]);
    assert.deepEqual(itemLockouts(index, item, 2000), [parent]);
    assert.deepEqual(itemLockouts(index, item, 3000), []);
  }
});

Deno.test("a group move changes all selected schedules together and preserves history and preferences", () => {
  const data = library().data;
  addPending(data, data.notes[0].id);
  data.notes[1].recurring = true;
  data.notes[1].schedules.push({ ...data.notes[1].schedules[0], template: "Other" });
  data.notes.push({ ...structuredClone(data.notes[0]), id: 100, touches: [] });
  data.info.count++;
  const base = indexLibrary(data);
  const original = structuredClone(base.data);
  const ids = new Set([1, 2]);
  const moved = moveCards(base, ids, 6);
  assert.deepEqual(base.data, original);
  assert.equal(moved.notes.get(100), base.notes.get(100));
  assert.equal(moved.tree.byId.get(2).total, 1);
  assert.equal(moved.tree.byId.get(6).total, 2);
  assert.equal(moved.data.comparisons, base.data.comparisons);
  assert.equal(moved.data.touches, base.data.touches);
  assert.equal(moved.data.info.lockouts, base.data.info.lockouts);
  for (const id of ids) {
    const note = moved.notes.get(id);
    assert.deepEqual({ ...note, schedules: base.notes.get(id).schedules }, base.notes.get(id));
    assert.ok(note.schedules.every((s) => s.folderId === 6 && !s.originalFolderId));
    assert.deepEqual(itemLockouts(moved, note).map((l) => l.id), [5]);
    assert.deepEqual(prepare(moved).items.get(id).needs, ["At work"]);
  }
  assert.equal(moved.notes.get(2).schedules.length, 2);
  assert.deepEqual(readBackup(JSON.stringify(moved.data)).data, moved.data);
  assert.equal(moveCards(moved, ids, 6), moved);
  assert.equal(moveCards(base, new Set([1, 2]), 2).notes.get(1), base.notes.get(1));
});

Deno.test("a missing card, folder representative or invalid destination rejects the entire move", () => {
  const base = library();
  const original = structuredClone(base.data);
  for (const id of [9999, base.folders.get(2).metadata.id]) {
    assert.throws(() => moveCards(base, new Set([1, id]), 5), /selected card/);
  }
  for (const folder of [8, 9999]) {
    assert.throws(() => moveCards(base, new Set([1, 2]), folder), /folder/);
  }
  assert.deepEqual(base.data, original);
});

Deno.test("moving a branch changes only its parent link, keeps ID references and reapplies ancestor settings", () => {
  const before = library();
  const original = structuredClone(before.data);
  const rating = (i) => resolvePriority(i, i.folders.get(4), i.notes.get(2));
  const locks = (i) => itemLockouts(i, i.notes.get(2)).map((l) => l.id);
  assert.equal(rating(before).tournament, 2);
  assert.deepEqual(locks(before), [3]);
  const next = move(before, 6, "Projects");
  assert.deepEqual(before.data, original);
  assert.equal(next.folders.get(2).parentId, 6);
  assert.equal(next.folders.get(2).metadata.id, before.folders.get(2).metadata.id);
  assert.equal(next.folders.get(2).metadata.title, "Projects");
  assert.equal(next.folders.get(2).metadata.body, "Updated");
  assert.equal(next.folders.get(3).parentId, 2);
  assert.equal(next.folders.get(4).parentId, 3);
  assert.equal(next.folders.get(4).name, "xado::Office::Team::Projects::Inside::Deep");
  assert.equal(next.folders.get(7), before.folders.get(7));
  assert.equal(next.tree.byId.get(2).parent.id, 6);
  assert.equal(next.tree.byId.get(5).total, 2);
  assert.equal(next.tree.byId.get(2).cards[0].id, 1);
  assert.equal(next.tree.byId.get(4).cards[0].id, 2);
  assert.equal(planFolderDeletion(next, 5).cardCount, 2);
  assert.equal(next.data.notes, before.data.notes);
  assert.equal(next.data.touches, before.data.touches);
  assert.equal(next.data.comparisons, before.data.comparisons);
  assert.equal(next.data.info.lockouts, before.data.info.lockouts);
  assert.deepEqual(locks(next), [5, 3]);
  assert.deepEqual(next.data.info.settings.rules[0].folders, [
    "Office::Team::Projects::Inside",
    next.folders.get(4).name,
  ]);
  assert.deepEqual(prepare(next).items.get(2).needs, ["Inside", "At work"]);
  assert.equal(next.fits.get(1).state.folder, next.folders.get(2).name);
  assert.equal(rating(next).owner.id, 6);
  assert.equal(startsPriorityTournament(next, 2), false);
  assert.deepEqual(next.folders.get(2).parameters, before.folders.get(2).parameters);
  assert.deepEqual(readBackup(JSON.stringify(next.data)).data, next.data);

  const back = move(next, 1);
  assert.equal(back.tree.byId.get(5).total, 0);
  assert.equal(back.tree.byId.get(2).parent, back.tree.root);
  assert.equal(back.folders.get(4).name, before.folders.get(4).name);
  assert.deepEqual(back.data.info.settings, original.info.settings);
  assert.deepEqual(prepare(back).items.get(2).needs, ["Inside"]);
  assert.deepEqual(locks(back), [3]);
  assert.equal(rating(back).tournament, 2);
  assert.equal(startsPriorityTournament(back, 2), true);
  assert.equal(planFolderDeletion(back, 5).cardCount, 0);
});

Deno.test("invalid moves are atomic and a simultaneous rename can resolve a sibling collision", () => {
  const base = library();
  const i = addFolder(base, base.folders.get(6), "CHILD");
  const original = structuredClone(i.data);
  for (const id of [2, 3, 4]) assert.throws(() => move(i, id), /itself or one of its subfolders/);
  for (const id of [8, 999]) assert.throws(() => move(i, id), /existing parent/);
  assert.throws(() => editFolder(i, i.tree.root, { parentId: 6, name: "Root" }), /root/);
  assert.throws(() => move(i, 6), /unique/);
  assert.throws(() => addFolder(i, i.folders.get(6), "child"), /unique/);
  assert.deepEqual(i.data, original);
  const next = move(i, 6, "  Archive  ");
  assert.equal(next.folders.get(2).name, "xado::Office::Team::Archive");
  assert.equal(next.tree.byId.get(6).children.length, 2);
});

Deno.test("moving under a parent named like the root keeps requirements unambiguous on edit", () => {
  const base = library();
  const i = addFolder(base, base.folders.get(1), "xado");
  const next = move(i, i.data.folders.at(-1).id);
  const rule = next.data.info.settings.rules[0];
  assert.equal(rule.folders[0], "xado::xado::Child::Inside");
  const paths = ruleFolderPaths(next, rule);
  assert.equal(paths[0], "xado/xado/Child/Inside");
  assert.deepEqual(paths.map((path) => parseRuleFolderPath(next, path)), rule.folders);
  assert.deepEqual(prepare(next).items.get(2).needs, ["Inside"]);
});

Deno.test("new tournament paths survive refitting, backup, offline restart and encrypted sync", async () => {
  const base = library();
  const secret = "1d".repeat(24);
  using host = await server(secret);
  const empty = { secret, revision: 0, pending: false, checked: 0 };
  const original = await syncOnce(base, { ...empty, pending: true }, undefined, host.fetch);
  const moved = move(base, 5);
  const unlock = Math.max(...moved.data.info.lockouts.map((l) => l.until));
  assert.ok(
    !problem(moved, undefined, unlock - 1).players.some((p) => p.nid === 2 && p.tournament),
  );
  const clock = Date.now;
  using _restore = { [Symbol.dispose]: () => Date.now = clock };
  Date.now = () => unlock;
  const next = await refit(moved);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    await writeLocal(db, await loadLocal(db), next, { ...original.link, pending: true });
    db.close();
    const cold = await loadLocal(await openLibrary());
    const sent = await syncOnce(cold.library, cold.link, undefined, host.fetch);
    assert.equal(sent.link.revision, 2);
    const phone = await syncOnce(base, original.link, undefined, host.fetch);
    assert.deepEqual(phone.library.data, next.data);
    const restored = readBackup(JSON.stringify(phone.library.data));
    assert.deepEqual(restored.data, next.data);
    assert.equal(restored.tree.byId.get(2).parent.id, 5);
    assert.equal(restored.tree.byId.get(5).total, 2);
    assert.deepEqual(restored.data.comparisons, base.data.comparisons);
    assert.equal(restored.data.info.model.count, 1);
    assert.equal(restored.fits.get(2).state.tournament, "xado::Office::Child");
    assert.equal(restored.fits.get(2).state.folder, "xado::Office::Child::Inside::Deep");
    assert.ok(problem(restored).players.some((p) => p.tournament === "xado::Office::Child"));
  } finally {
    globalThis.indexedDB = previous;
  }
});
