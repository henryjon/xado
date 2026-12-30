import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import {
  itemRecurrence,
  modeFor,
  resolveParameter,
  startsPriorityTournament,
} from "../dist/parameters.js";
import {
  deleteCard,
  editCard,
  editFolder,
  planFolderDeletion,
  setLive,
  setRecurring,
} from "../dist/editor.js";
import { applyFit, cardTournament, problem, ratingPool } from "../dist/competitions.js";
import { runFit } from "../dist/fitting.js";
import { syncOnce } from "../dist/sync.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";
import { fixture, fixtureFolder } from "./fixture.js";

function folders() {
  const data = fixture();
  const fields = ["Frog", "Capacity", "Priority"];
  const rating = (source) => ({ source, atExport: null });
  data.info.fields = Object.fromEntries(fields.map((field) => [field, {}]));
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::Inside"),
    fixtureFolder(4, 3, "xado::Child::Inside::Empty"),
  );
  for (const d of data.folders) {
    d.parameters = {
      one: { Frog: d.id === 2, Capacity: false },
      branch: [2, 3].includes(d.id) ? "recursive" : false,
      allRecurring: d.id === 3,
      shareDecay: d.id === 3,
    };
  }
  data.notes[1].schedules[0].folderId = 3;
  for (const note of data.notes) {
    note.ratings = {
      Frog: rating(10),
      Capacity: rating(note.id),
      Priority: rating(note.id),
    };
  }
  function metadata(id, tags, frog) {
    return {
      ...data.notes[0],
      id,
      tags,
      title: "Folder " + id,
      states: [],
      schedules: [{ ...data.notes[0].schedules[0], folderId: id === 10 ? 2 : 3 }],
      ratings: { Frog: frog, Capacity: rating(null), Priority: rating(id) },
    };
  }
  data.folders[1].metadata = metadata(10, [], rating(10));
  data.folders[2].metadata = metadata(20, [], rating(10));
  return indexLibrary(data);
}

Deno.test("Rate excludes Live cards and only drops a shared folder once all descendants are Live", () => {
  const active = (index, field) =>
    problem(index, field).players
      .filter((player) => player.tournament).map((player) => player.nid);
  const mixed = setLive(folders(), 2, true);
  assert.deepEqual(active(mixed, "Priority"), [1, 10]);
  assert.deepEqual(active(mixed, "Frog"), [10]);
  assert.deepEqual(active(mixed, "Capacity"), [1]);
  const allLive = setLive(mixed, 1, true);
  for (const field of Object.keys(allLive.data.info.fields)) {
    assert.deepEqual(active(allLive, field), []);
  }
  const revived = setLive(allLive, 2, false);
  assert.deepEqual(active(revived, "Priority"), [2, 10, 20]);
  assert.deepEqual(active(revived, "Frog"), [10]);
  assert.deepEqual(active(revived, "Capacity"), [2]);
});

function set(index, id, changes) {
  const settings = index.folders.get(id).parameters;
  return updateParameters(index, id, {
    ...settings,
    ...changes,
    one: { ...settings.one, ...changes.one },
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
  const active = (i, field, at) =>
    problem(i, field, undefined, at).players.filter((p) => p.tournament).map((p) => p.nid);
  for (const field of Object.keys(data.info.fields)) {
    assert.deepEqual(active(index, field, now - 1), []);
  }
  assert.deepEqual(active(index, "Priority", now), [1, 10]);
  assert.deepEqual(active(index, "Frog", now), [10]);
  assert.deepEqual(active(index, "Capacity", now), [1]);
  assert.deepEqual(active(index, "Capacity", now + day - 1), [1]);
  const match = (id, at) =>
    cardTournament(index, index.notes.get(id), "Priority", ratingPool(index, at));
  assert.equal(match(2, now), undefined);
  assert.equal(match(1, now).opponents, 0);
  assert.equal(match(1, now + day).opponents, 1);
  for (const field of ["Capacity", "Frog"]) {
    assert.equal(
      cardTournament(index, index.notes.get(1), field, ratingPool(index, now + day)),
      undefined,
    );
  }
  assert.deepEqual(active(index, "Priority", now + day), [1, 2, 10, 20]);
  assert.deepEqual(active(index, "Capacity", now + day), [1, 2]);
  const mixed = setLive(index, 1, true);
  for (const field of Object.keys(data.info.fields)) {
    assert.deepEqual(active(mixed, field, now), []);
  }
  assert.deepEqual(active(mixed, "Priority", now + day), [2, 10, 20]);
});

function card(index, id, field) {
  const note = index.notes.get(id);
  return resolveParameter(index, index.folders.get(note.schedules[0].folderId), field, note);
}

Deno.test("One settings use local applicability, keep descendants' choices and resolve fields separately", () => {
  const base = folders();
  assert.deepEqual(base.folders.get(2).parameters.one, {
    Frog: true,
    Capacity: false,
  });
  assert.equal(base.folders.get(3).parameters.one.Frog, false);
  const inherited = resolveParameter(base, base.folders.get(3), "Frog");
  assert.equal(inherited.source.id, 10);
  assert.equal(inherited.inherited, true);
  assert.equal(card(base, 2, "Frog").source.id, 10);
  assert.throws(() => set(base, 3, { one: { Frog: true, Capacity: true } }), /Frog is inherited/);
  const released = set(base, 2, { one: { Frog: false } });
  const selected = set(released, 3, { one: { Frog: true, Capacity: true } });
  const child = set(selected, 2, { one: { Frog: true } });
  assert.equal(card(child, 2, "Frog").source.id, 10);
  assert.throws(() => set(child, 3, { one: { Frog: false } }), /Frog is inherited/);
  assert.equal(card(child, 2, "Capacity").source.id, 20);
  const parent = set(child, 2, { one: { Frog: false, Capacity: true } });
  assert.equal(card(parent, 1, "Frog").source.id, 1);
  assert.equal(card(parent, 2, "Frog").source.id, 20);
  assert.equal(card(parent, 2, "Capacity").source.id, 10);
  assert.equal(card(parent, 2, "Capacity").fit, undefined);
  assert.equal(resolveParameter(parent, parent.folders.get(2), "Frog").source, undefined);
  assert.equal(parent.folders.get(2).parameters.branch, "recursive");
  assert.equal(base.folders.get(2).parameters.one.Frog, true);
  assert.throws(() => set(base, 1, { one: { Capacity: true } }), /root/);
  assert.throws(() => set(base, 2, { branch: "bogus" }));
  assert.throws(() => set(base, 2, { one: { Priority: true } }));
});

Deno.test("only the folder providing a shared field can change it, including after reload", () => {
  const base = folders();
  for (const field of ["Frog", "Capacity"]) {
    const shared = set(base, 2, { one: { [field]: true } });
    const loaded = indexLibrary(structuredClone(shared.data));
    assert.equal(modeFor(loaded, loaded.folders.get(2), field), "one");
    for (const id of [3, 4]) {
      assert.equal(modeFor(loaded, loaded.folders.get(id), field), null);
      assert.throws(() => set(loaded, id, { one: { [field]: true } }), /inherited/);
      assert.equal(loaded.folders.get(id).parameters.one[field], false);
    }
    const released = set(loaded, 2, { one: { [field]: false } });
    assert.equal(modeFor(released, released.folders.get(3), field), false);
    const local = set(released, 3, { one: { [field]: true } });
    assert.equal(modeFor(local, local.folders.get(3), field), "one");
  }
  const uniform = set(base, 2, { branch: "one" });
  assert.equal(modeFor(uniform, uniform.folders.get(3), "Priority"), null);
  assert.throws(() => set(uniform, 3, { branch: false }), /Priority is inherited/);
  const independent = set(uniform, 3, {
    allRecurring: false,
    shareDecay: false,
    one: { Capacity: true },
  });
  assert.equal(modeFor(independent, independent.folders.get(3), "Capacity"), "one");
  const released = set(independent, 2, { branch: "recursive" });
  assert.equal(modeFor(released, released.folders.get(3), "Priority"), "recursive");
  assert.equal(card(released, 2, "Priority").sourceRecurring, false);
});

Deno.test("Recursive enters the parent, Uniform shares a single source and False flattens the folder", () => {
  const original = folders();
  const first = resolveParameter(original, original.folders.get(2), "Priority");
  assert.equal(first.source.id, 10);
  assert.equal(first.tournament, 1);
  assert.equal(card(original, 1, "Priority").tournament, 2);
  assert.ok(card(original, 1, "Priority").fit);
  assert.equal(resolveParameter(original, original.folders.get(3), "Priority").tournament, 2);
  assert.equal(card(original, 2, "Priority").tournament, 3);
  assert.equal(card(original, 2, "Priority").decayGroup.id, 3);
  const one = set(original, 2, { branch: "one" });
  assert.equal(startsPriorityTournament(one, 2), false);
  assert.equal(startsPriorityTournament(one, 3), false);
  assert.equal(one.folders.get(3).parameters.branch, "recursive");
  assert.equal(resolveParameter(one, one.folders.get(3), "Priority").source.id, 10);
  for (const id of [1, 2]) {
    assert.equal(card(one, id, "Priority").source.id, 10);
    assert.equal(card(one, id, "Priority").tournament, 1);
  }
  const flat = set(one, 2, { branch: false });
  assert.equal(card(flat, 1, "Priority").source.id, 1);
  assert.equal(card(flat, 1, "Priority").tournament, 1);
  assert.equal(resolveParameter(flat, flat.folders.get(3), "Priority").tournament, 1);
  assert.equal(startsPriorityTournament(flat, 3), true);
  const off = set(flat, 3, { branch: false });
  assert.deepEqual(off.folders.get(3).metadata.tags, []);
  assert.equal(off.folders.get(3).parameters.allRecurring, true);
  assert.equal(off.folders.get(3).parameters.shareDecay, true);
  assert.equal(card(off, 2, "Priority").sourceRecurring, true);
  assert.equal(card(off, 2, "Priority").decayGroup.id, 3);
  assert.equal(card(off, 1, "Priority").sourceRecurring, false);
  assert.equal(startsPriorityTournament(off, 3), false);
  assert.equal(card(off, 2, "Priority").tournament, 1);
  const restored = set(set(off, 3, { branch: "recursive" }), 2, { branch: "recursive" });
  assert.deepEqual(restored.data, original.data);
  assert.equal(card(restored, 2, "Priority").decayGroup.id, 3);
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
      one: { Capacity: true },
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
    assert.ok(phone.library.folders.get(4).parameters.one.Capacity);
    assert.equal(phone.library.folders.get(4).parameters.oneGap, true);
    assert.equal(card(phone.library, 2, "Priority").decayGroup.id, 3);
    assert.equal(card(phone.library, 2, "Priority").tournament, 2);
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
  const { players } = problem(next, "Priority");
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
  assert.deepEqual(next.notes.get(1).ratings.Frog, { source: null, atExport: null });
  assert.ok(next.fits.has("Priority/1"));
  assert.ok(!next.data.info.retired.some((p) => p.nid === 1));
  assert.equal(base.notes.get(1).ratings.Frog.source, 10);
});

Deno.test("recurrence and decay switches are independent and stop at tournament boundaries", () => {
  const parent = set(folders(), 2, { allRecurring: true, shareDecay: true });
  const shared = set(parent, 3, { branch: false });
  assert.equal(card(shared, 2, "Priority").sourceRecurring, true);
  assert.equal(card(shared, 2, "Priority").shareDecay, true);
  assert.equal(card(shared, 2, "Priority").decayGroup.id, 2);
  assert.equal(shared.notes.get(2).recurring, false);
  const nested = set(shared, 3, { branch: "recursive", allRecurring: false });
  assert.equal(resolveParameter(nested, nested.folders.get(3), "Priority").sourceRecurring, true);
  assert.equal(resolveParameter(nested, nested.folders.get(3), "Priority").decayGroup.id, 2);
  assert.equal(card(nested, 2, "Priority").sourceRecurring, false);
  assert.equal(card(nested, 2, "Priority").shareDecay, false);
  const independent = set(nested, 3, { allRecurring: true, shareDecay: false });
  assert.equal(card(independent, 2, "Priority").sourceRecurring, true);
  assert.equal(card(independent, 2, "Priority").shareDecay, false);
  assert.throws(() => set(nested, 2, { allRecurring: "yes" }));
  assert.throws(() => set(nested, 2, { shareDecay: 1 }));
});

Deno.test("flat siblings have independent decay groups in the same Priority tournament", () => {
  const data = folders().data;
  const sibling = fixtureFolder(5, 1, "xado::Other");
  sibling.parameters.one = { Frog: false, Capacity: false };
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
    fit.nid = nid;
    fit.id = "Priority/" + nid;
    fit.state.decay_weights_mean = nid === 2 ? [0, 1, 0, 0, 0] : [0, 0, 1, 0, 0];
    data.states.push(fit);
  }
  const parent = set(indexLibrary(data), 2, {
    branch: false,
    allRecurring: true,
    shareDecay: true,
  });
  const index = set(parent, 3, { branch: false, allRecurring: false, shareDecay: false });
  const weights = (id) => card(index, id, "Priority").fit.state.decay_weights_mean;
  for (const id of [1, 2]) assert.deepEqual(weights(id), [.5, .5, 0, 0, 0]);
  for (const id of [3, 4]) assert.deepEqual(weights(id), [0, 0, 1, 0, 0]);
  const input = problem(index, "Priority");
  assert.deepEqual(input.players.map((p) => [p.nid, p.tournament, p.recurring, p.shared]), [
    [1, "xado", true, "xado::Child"],
    [2, "xado", true, "xado::Child"],
    [3, "xado", true, "xado::Other"],
    [4, "xado", true, "xado::Other"],
    [5, "xado", false, ""],
  ]);
  const result = runFit({ field: "Priority", input, ask: false, exclude: [] });
  assert.equal(result.summaries.length, 1);
  assert.equal(result.summaries[0].entries.length, 5);
  const saved = applyFit(index, result);
  assert.equal(saved.fits.get("Priority/2").state.shared_freshness_tournament, "xado::Child");
  assert.equal(saved.fits.get("Priority/3").state.shared_freshness_tournament, "xado::Other");
  const removed = deleteCard(saved, 2);
  const renamed = editFolder(removed, removed.folders.get(2), {
    parentId: 1,
    name: "Renamed",
    recurring: false,
    notes: "",
    url: "",
    tags: [],
  });
  assert.equal(renamed.fits.get("Priority/1").state.shared_freshness_tournament, "xado::Renamed");
  assert.equal(
    problem(renamed, "Priority").players.find((p) => p.nid === 2).shared,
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
    const priority = card(index, id, "Priority");
    assert.equal(priority.source.id, 10);
    assert.equal(priority.sourceRecurring, false);
    assert.equal(priority.decayGroup, undefined);
  }
  const own = setRecurring(index, folder, true);
  assert.equal(card(own, 1, "Priority").sourceRecurring, true);
  assert.equal(card(own, 1, "Priority").decayGroup, undefined);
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
  data.states.push({ ...structuredClone(data.states[0]), nid: 2, id: "Priority/2" });
  const second = data.states[1].state;
  second.decay_weights_mean = [1, 2, 1, 1, 1];
  const base = indexLibrary(data);
  const mixed = set(base, 2, { shareDecay: true });
  assert.equal(card(mixed, 1, "Priority").shareDecay, true);
  assert.equal(card(mixed, 2, "Priority").shareDecay, false);
  assert.equal(card(mixed, 2, "Priority").fit.state.freshness_independent, true);
  const shared = set(mixed, 2, { allRecurring: true });
  const weights = (lib, id) => card(lib, id, "Priority").fit.state.decay_weights_mean;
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
  assert.equal(card(cardOff, 1, "Priority").sourceRecurring, true);
  const independent = set(forced, 2, { allRecurring: false });
  assert.equal(card(independent, 1, "Priority").sourceRecurring, true);
  const restored = set(cardOff, 2, { allRecurring: false });
  assert.equal(card(restored, 1, "Priority").sourceRecurring, false);
  assert.equal(
    resolveParameter(independent, independent.folders.get(3), "Priority").sourceRecurring,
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
