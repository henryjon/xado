import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import {
  branchMode,
  itemRecurrence,
  resolvePriority,
  startsPriorityTournament,
} from "../dist/parameters.js";
import {
  deleteCard,
  editCard,
  editFolder,
  planFolderDeletion,
  setRecurring,
} from "../dist/editor.js";
import { applyFit, cardTournament, problem, ratingPool } from "../dist/competitions.js";
import { runFit } from "../dist/fitting.js";
import { syncOnce } from "../dist/sync.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";
import { claimTouch } from "../dist/editor.js";
import { awaiting, fixture, fixtureFolder } from "./fixture.js";

function folders() {
  const data = fixture();
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::Inside"),
    fixtureFolder(4, 3, "xado::Child::Inside::Empty"),
  );
  for (const d of data.folders) {
    d.parameters = {
      branch: [2, 3].includes(d.id) ? "recursive" : false,
      allRecurring: d.id === 3,
      shareDecay: d.id === 3,
    };
  }
  data.notes[1].schedules[0].folderId = 3;
  function metadata(id, tags) {
    return {
      ...data.notes[0],
      id,
      tags,
      title: "Folder " + id,
      schedules: [{ ...data.notes[0].schedules[0], folderId: id === 10 ? 2 : 3 }],
    };
  }
  data.folders[1].metadata = metadata(10, []);
  data.folders[2].metadata = metadata(20, []);
  return indexLibrary(data);
}

Deno.test("Rate excludes Live cards and only drops a shared folder once all descendants are Live", () => {
  const active = (index) =>
    problem(index).players
      .filter((player) => player.tournament).map((player) => player.nid);
  const mixed = awaiting(folders(), 2);
  assert.deepEqual(active(mixed), [1, 10]);
  const allLive = awaiting(mixed, 1);
  assert.deepEqual(active(allLive), []);
  const revived = claimTouch(allLive, allLive.pendingClaims.get(2)[0].id, { bounty: 1 });
  assert.deepEqual(active(revived), [2, 10, 20]);
});

function set(index, id, changes) {
  const settings = index.folders.get(id).parameters;
  return updateParameters(index, id, {
    ...settings,
    ...changes,
  });
}

Deno.test("Rate applies direct and inherited lockouts to shared parameters and recursive tournaments", () => {
  const day = 86400000, now = Date.now() + 1000;
  const data = folders().data;
  data.info.lockouts = [
    { kind: "folder", id: 2, until: now },
    { kind: "folder", id: 3, until: now + day },
    { kind: "note", id: 2, until: now + 3000 },
  ];
  const index = indexLibrary(data);
  const active = (i, at) =>
    problem(i, undefined, at).players.filter((p) => p.tournament).map((p) => p.nid);
  assert.deepEqual(active(index, now - 1), []);
  assert.deepEqual(active(index, now), [1, 10]);
  assert.deepEqual(active(index, now + day - 1), [1, 10]);
  const match = (id, at) => cardTournament(index, index.notes.get(id), ratingPool(index, at));
  assert.equal(match(2, now), undefined);
  assert.equal(match(1, now), undefined);
  assert.equal(match(1, now + day).tournament.id, 2);
  assert.deepEqual(active(index, now + day), [1, 2, 10, 20]);
  const mixed = awaiting(index, 1);
  assert.deepEqual(active(mixed, now), []);
  assert.deepEqual(active(mixed, now + day), [2, 10, 20]);
});

function card(index, id) {
  const note = index.notes.get(id);
  return resolvePriority(index, index.folders.get(note.schedules[0].folderId), note);
}

Deno.test("Uniform locks the nested branch choice and releasing it restores that choice", () => {
  const base = indexLibrary(structuredClone(folders().data));
  const uniform = set(base, 2, { branch: "one" });
  assert.equal(branchMode(uniform, uniform.folders.get(3)), null);
  assert.throws(() => set(uniform, 3, { branch: false }), /Priority is inherited/);
  const independent = set(uniform, 3, {
    allRecurring: false,
    shareDecay: false,
  });
  const released = set(independent, 2, { branch: "recursive" });
  assert.equal(branchMode(released, released.folders.get(3)), "recursive");
  assert.equal(card(released, 2).sourceRecurring, false);
});

Deno.test("Recursive enters the parent, Uniform shares a single source and False flattens the folder", () => {
  const original = folders();
  const first = resolvePriority(original, original.folders.get(2));
  assert.equal(first.source.id, 10);
  assert.equal(first.tournament, 1);
  assert.equal(card(original, 1).tournament, 2);
  assert.ok(card(original, 1).fit);
  assert.equal(resolvePriority(original, original.folders.get(3)).tournament, 2);
  assert.equal(card(original, 2).tournament, 3);
  assert.equal(card(original, 2).decayGroup.id, 3);
  const one = set(original, 2, { branch: "one" });
  assert.equal(startsPriorityTournament(one, 2), false);
  assert.equal(startsPriorityTournament(one, 3), false);
  assert.equal(one.folders.get(3).parameters.branch, "recursive");
  assert.equal(resolvePriority(one, one.folders.get(3)).source.id, 10);
  for (const id of [1, 2]) {
    assert.equal(card(one, id).source.id, 10);
    assert.equal(card(one, id).tournament, 1);
  }
  const flat = set(one, 2, { branch: false });
  assert.equal(card(flat, 1).source.id, 1);
  assert.equal(card(flat, 1).tournament, 1);
  assert.equal(resolvePriority(flat, flat.folders.get(3)).tournament, 1);
  assert.equal(startsPriorityTournament(flat, 3), true);
  const off = set(flat, 3, { branch: false });
  assert.deepEqual(off.folders.get(3).metadata.tags, []);
  assert.equal(off.folders.get(3).parameters.allRecurring, true);
  assert.equal(off.folders.get(3).parameters.shareDecay, true);
  assert.equal(card(off, 2).sourceRecurring, true);
  assert.equal(card(off, 2).decayGroup.id, 3);
  assert.equal(card(off, 1).sourceRecurring, false);
  assert.equal(startsPriorityTournament(off, 3), false);
  assert.equal(card(off, 2).tournament, 1);
  const restored = set(set(off, 3, { branch: "recursive" }), 2, { branch: "recursive" });
  assert.deepEqual(restored.data, original.data);
  assert.equal(card(restored, 2).decayGroup.id, 3);
});

Deno.test("one folder edit survives offline restart, backup restore and encrypted device sync", async () => {
  const secret = "6a".repeat(24);
  using host = await server(secret);
  const base = folders();
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const initial = await writeLocal(db, await loadLocal(db), base, {
      secret,
      revision: 0,
      pending: false,
      checked: 0,
    });
    const changed = set(set(base, 3, { branch: false }), 4, {
      branch: "recursive",
      oneGap: true,
    });
    await writeLocal(db, initial, changed, { ...initial.link, pending: true });
    await assert.rejects(writeLocal(db, initial, base, initial.link), /Library changed/);
    const cold = await loadLocal(db);
    assert.equal(cold.link.pending, true);
    assert.equal(startsPriorityTournament(cold.library, 4), true);
    assert.deepEqual(
      indexLibrary(JSON.parse(JSON.stringify(cold.library.data))).data,
      changed.data,
    );
    const sent = await syncOnce(cold.library, cold.link, undefined, host.fetch);
    assert.equal(sent.link.pending, false);
    const phone = await syncOnce(null, initial.link, undefined, host.fetch);
    assert.deepEqual(phone.library.data, changed.data);
    assert.equal(phone.library.folders.get(4).parameters.oneGap, true);
    assert.equal(card(phone.library, 2).decayGroup.id, 3);
    assert.equal(card(phone.library, 2).tournament, 2);
    assert.equal(phone.library.notes.get(2).recurring, false);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("folder deletion protects the root and counts nested and empty folders", () => {
  const base = folders();
  assert.throws(() => planFolderDeletion(base, 1), /root/);
  assert.throws(() => planFolderDeletion(base, 999), /no longer exists/);
  const empty = planFolderDeletion(base, 4);
  assert.equal(empty.cardCount, 0);
  assert.equal(empty.subfolderCount, 0);
  assert.deepEqual(empty.apply().data.notes, base.data.notes);
  assert.ok(!empty.apply().folders.has(4));

  const plan = planFolderDeletion(base, 2);
  assert.equal(plan.cardCount, 2);
  assert.equal(plan.subfolderCount, 2);
  const next = plan.apply();
  assert.deepEqual([...next.folders.keys()], [1]);
  assert.equal(next.data.info.count, 0);
  assert.equal(next.tree.root.total, 0);
  assert.equal(next.sources.size, 0);
  assert.equal(next.fits.size, 0);
  assert.deepEqual(next.data.touches, base.data.touches);
  const { players } = problem(next);
  assert.deepEqual(players.map((p) => p.nid), [1, 2, 10, 20]);
  assert.ok(players.every((p) => !p.tournament));
  assert.equal(players.find((p) => p.nid === 2).shared, "xado::Child::Inside");
  assert.equal(base.tree.root.total, 2);
});

Deno.test("folder deletion keeps surviving notes, filtered cards and similarly named siblings", () => {
  const data = folders().data;
  data.folders.push({ ...data.folders[3], id: 5, parentId: 1, name: "xado::Child 2" });
  // One note has an additional template outside the deleted branch. Its
  // filtered placement is inside the branch, while the other note is outside.
  const schedules = data.notes[0].schedules;
  schedules.push({ ...schedules[0], folderId: 2, originalFolderId: 5 });
  Object.assign(data.notes[1].schedules[0], { folderId: 5, originalFolderId: 3 });
  const base = indexLibrary(data);
  const plan = planFolderDeletion(base, 2);
  assert.equal(plan.cardCount, 1); // The note with a surviving template stays active.
  const next = plan.apply();
  assert.deepEqual([...next.folders.keys()], [1, 5]);
  assert.equal(next.notes.size, 1);
  assert.deepEqual(next.notes.get(1).schedules, [{
    ...base.notes.get(1).schedules[1],
    folderId: 5,
    originalFolderId: 0,
  }]);
  assert.equal(next.tree.byId.get(5).total, 1);
  assert.ok(next.fits.has(1));
  assert.ok(!next.data.info.retired.some((p) => p.nid === 1));
});

Deno.test("recurrence and decay switches are independent and stop at tournament boundaries", () => {
  const parent = set(folders(), 2, { allRecurring: true, shareDecay: true });
  const shared = set(parent, 3, { branch: false });
  assert.equal(card(shared, 2).sourceRecurring, true);
  assert.equal(card(shared, 2).shareDecay, true);
  assert.equal(card(shared, 2).decayGroup.id, 2);
  assert.equal(shared.notes.get(2).recurring, false);
  const nested = set(shared, 3, { branch: "recursive", allRecurring: false });
  assert.equal(resolvePriority(nested, nested.folders.get(3)).sourceRecurring, true);
  assert.equal(resolvePriority(nested, nested.folders.get(3)).decayGroup.id, 2);
  assert.equal(card(nested, 2).sourceRecurring, false);
  assert.equal(card(nested, 2).shareDecay, false);
  const independent = set(nested, 3, { allRecurring: true, shareDecay: false });
  assert.equal(card(independent, 2).sourceRecurring, true);
  assert.equal(card(independent, 2).shareDecay, false);
  assert.throws(() => set(nested, 2, { allRecurring: "yes" }));
  assert.throws(() => set(nested, 2, { shareDecay: 1 }));
});

Deno.test("flat siblings have independent decay groups in the same Priority tournament", () => {
  const data = folders().data;
  const sibling = fixtureFolder(5, 1, "xado::Other");
  sibling.parameters.shareDecay = true;
  data.folders.push(sibling);
  for (const id of [3, 4, 5]) {
    const note = structuredClone(data.notes[1]);
    note.id = id;
    note.schedules[0].folderId = 5;
    note.recurring = id !== 5;
    data.notes.push(note);
    data.info.count++;
  }
  for (const nid of [2, 3, 4]) {
    const fit = structuredClone(data.states[0]);
    fit.id = nid;
    fit.state.decay_weights_mean = nid === 2 ? [0, 1, 0, 0, 0] : [0, 0, 1, 0, 0];
    data.states.push(fit);
  }
  const parent = set(indexLibrary(data), 2, {
    branch: false,
    allRecurring: true,
    shareDecay: true,
  });
  const index = set(parent, 3, { branch: false, allRecurring: false, shareDecay: false });
  const weights = (id) => card(index, id).fit.state.decay_weights_mean;
  for (const id of [1, 2]) assert.deepEqual(weights(id), [.5, .5, 0, 0, 0]);
  for (const id of [3, 4]) assert.deepEqual(weights(id), [0, 0, 1, 0, 0]);
  const input = problem(index);
  assert.deepEqual(input.players.map((p) => [p.nid, p.tournament, p.recurring, p.shared]), [
    [1, "xado", true, "xado::Child"],
    [2, "xado", true, "xado::Child"],
    [3, "xado", true, "xado::Other"],
    [4, "xado", true, "xado::Other"],
    [5, "xado", false, ""],
  ]);
  const result = runFit({ input, ask: false, exclude: [] });
  assert.equal(result.summaries.length, 1);
  assert.equal(result.summaries[0].entries.length, 5);
  const saved = applyFit(index, result);
  assert.equal(saved.fits.get(2).state.shared_freshness_tournament, "xado::Child");
  assert.equal(saved.fits.get(3).state.shared_freshness_tournament, "xado::Other");
  const removed = deleteCard(saved, 2);
  const renamed = editFolder(removed, removed.folders.get(2), {
    parentId: 1,
    name: "Renamed",
    recurring: false,
    notes: "",
    url: "",
    tags: [],
  });
  assert.equal(renamed.fits.get(1).state.shared_freshness_tournament, "xado::Renamed");
  assert.equal(
    problem(renamed).players.find((p) => p.nid === 2).shared,
    "xado::Renamed",
  );
});

Deno.test("Uniform applies All recurring only to contents and keeps its Priority independent", () => {
  const index = set(folders(), 2, { branch: "one", allRecurring: true, shareDecay: true });
  const folder = index.folders.get(2);
  assert.equal(itemRecurrence(index, folder).forcedBy, undefined);
  assert.equal(itemRecurrence(index, folder).recurring, false);
  for (const id of [1, 2]) {
    const note = index.notes.get(id);
    const state = itemRecurrence(index, index.folders.get(note.schedules[0].folderId), note);
    assert.equal(state.forcedBy, 2);
    assert.equal(state.recurring, true);
    assert.equal(state.affectsPriority, false);
    assert.throws(() => setRecurring(index, note, false), /inherited/);
    const priority = card(index, id);
    assert.equal(priority.source.id, 10);
    assert.equal(priority.sourceRecurring, false);
    assert.equal(priority.decayGroup, undefined);
  }
  const own = setRecurring(index, folder, true);
  assert.equal(card(own, 1).sourceRecurring, true);
  assert.equal(card(own, 1).decayGroup, undefined);
  const nested = set(own, 2, { allRecurring: false });
  assert.equal(itemRecurrence(nested, folder, nested.notes.get(1)).recurring, false);
  assert.equal(itemRecurrence(nested, nested.folders.get(3), nested.notes.get(2)).forcedBy, 3);
});

Deno.test("sharing decay only pools recurring shapes while preserving individual totals and raw fits", () => {
  const data = folders().data;
  Object.assign(data.folders[2].parameters, {
    branch: false,
    allRecurring: false,
    shareDecay: false,
  });
  data.notes[0].recurring = true;
  data.states.push({ ...structuredClone(data.states[0]), id: 2 });
  const second = data.states[1].state;
  second.decay_weights_mean = [1, 2, 1, 1, 1];
  const base = indexLibrary(data);
  const mixed = set(base, 2, { shareDecay: true });
  assert.equal(card(mixed, 1).shareDecay, true);
  assert.equal(card(mixed, 2).shareDecay, false);
  assert.equal(card(mixed, 2).fit.state.freshness_independent, true);
  const shared = set(mixed, 2, { allRecurring: true });
  const weights = (lib, id) => card(lib, id).fit.state.decay_weights_mean;
  const a = weights(shared, 1), b = weights(shared, 2);
  assert.ok(Math.abs(a.reduce((s, w) => s + w, 0) - 1) < 1e-10);
  assert.ok(Math.abs(b.reduce((s, w) => s + w, 0) - 6) < 1e-10);
  for (let i = 0; i < 5; i++) {
    assert.ok(a[i] >= -1e-12 && b[i] >= -1e-12);
    assert.ok(Math.abs(b[i] - a[i] - 1) < 1e-10);
  }
  assert.notDeepEqual(a, data.states[0].state.decay_weights_mean);
  const own = set(shared, 2, { shareDecay: false });
  assert.deepEqual(weights(own, 1), [1, 0, 0, 0, 0]);
  assert.deepEqual(weights(own, 2), [1, 2, 1, 1, 1]);
  assert.deepEqual(shared.data.states, own.data.states);
});

Deno.test("Recurring switches preserve individual choices and original metadata under All recurring", () => {
  const base = folders();
  const cardOn = setRecurring(base, base.notes.get(1), true);
  const both = setRecurring(cardOn, cardOn.folders.get(3), true);
  assert.deepEqual(both.notes.get(1), { ...base.notes.get(1), recurring: true });
  assert.deepEqual(both.folders.get(3).metadata, {
    ...base.folders.get(3).metadata,
    recurring: true,
  });
  assert.equal(base.notes.get(1).recurring, false);
  assert.equal(base.folders.get(3).metadata.recurring, false);
  assert.deepEqual(both.notes.get(1).schedules, base.notes.get(1).schedules);
  const forced = set(both, 2, { allRecurring: true });
  assert.throws(() => setRecurring(forced, forced.notes.get(1), false), /inherited/);
  assert.throws(() => setRecurring(forced, forced.folders.get(3), false), /inherited/);
  const details = { notes: "Updated", tags: [], url: "", recurring: false };
  const updated = editFolder(forced, forced.folders.get(3), {
    ...details,
    name: "Inside",
    parentId: 2,
  });
  assert.equal(updated.folders.get(3).metadata.recurring, true);
  const edited = editCard(updated, 1, { ...details, title: "Test", folder: 2 });
  assert.equal(edited.notes.get(1).recurring, true);
  const cardOff = set(base, 2, { allRecurring: true });
  assert.throws(() => setRecurring(cardOff, cardOff.notes.get(1), true), /inherited/);
  assert.equal(cardOff.notes.get(1).recurring, false);
  assert.equal(card(cardOff, 1).sourceRecurring, true);
  const independent = set(forced, 2, { allRecurring: false });
  assert.equal(card(independent, 1).sourceRecurring, true);
  const restored = set(cardOff, 2, { allRecurring: false });
  assert.equal(card(restored, 1).sourceRecurring, false);
  assert.equal(
    resolvePriority(independent, independent.folders.get(3)).sourceRecurring,
    true,
  );
  assert.throws(() => setRecurring(independent, independent.folders.get(4), true), /Branch/);
  const inside = set(independent, 4, { branch: "one" });
  assert.throws(() => setRecurring(inside, inside.folders.get(4), true), /inherited/);
  const uniform = set(inside, 3, { allRecurring: false });
  const withMetadata = setRecurring(uniform, uniform.folders.get(4), true);
  assert.equal(withMetadata.folders.get(4).metadata.recurring, true);
  assert.deepEqual(withMetadata.folders.get(4).parameters, uniform.folders.get(4).parameters);
  assert.deepEqual(withMetadata.data.touches, base.data.touches);
  assert.deepEqual(withMetadata.data.comparisons, base.data.comparisons);
});
