import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import { resolveParameter, startsPriorityTournament } from "../dist/parameters.js";
import { planFolderDeletion, setRecurring } from "../dist/editor.js";
import { problem } from "../dist/competitions.js";
import { syncOnce } from "../dist/sync.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";
import { asLegacy, fixture } from "./fixture.js";

function folders() {
  const data = fixture();
  const fields = ["Frog", "Capacity", "Mint", "Priority"];
  const rating = (source) => ({ source, atExport: null });
  data.info.fields = Object.fromEntries(fields.map((field) => [field, {}]));
  data.decks.push({ id: 3, parentId: 2, name: "xado::Child::Inside" }, {
    id: 4,
    parentId: 3,
    name: "xado::Child::Inside::Empty",
  });
  data.cards[1].did = 3;
  for (const note of data.notes) {
    note.ratings = {
      Frog: rating(10),
      Capacity: rating(note.id),
      Mint: rating(note.id),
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
      scheduling: { ...data.cards[0], id: 1000 + id, nid: id, did: id === 10 ? 2 : 3 },
      ratings: { Frog: frog, Capacity: rating(null), Mint: rating(null), Priority: rating(id) },
    };
  }
  data.decks[1].metadata = metadata(10, ["rec::Priority"], rating(10));
  data.decks[2].metadata = metadata(20, ["allrec::Priority"], { ...rating(10), localNA: true });
  return indexLibrary(data);
}

function set(index, id, changes) {
  const settings = index.decks.get(id).parameters;
  return updateParameters(index, id, {
    ...settings,
    ...changes,
    one: { ...settings.one, ...changes.one },
  });
}

function card(index, id, field) {
  const note = index.notes.get(id);
  return resolveParameter(index, index.decks.get(note.schedules[0].did), field, note);
}

Deno.test("One settings use local applicability, keep descendants' choices and resolve fields separately", () => {
  const base = folders();
  assert.deepEqual(base.decks.get(2).parameters.one, { Frog: true, Capacity: false, Mint: false });
  assert.equal(base.decks.get(3).parameters.one.Frog, false);
  const inherited = resolveParameter(base, base.decks.get(3), "Frog");
  assert.equal(inherited.source.id, 10);
  assert.equal(inherited.localNA, true);
  assert.equal(card(base, 2, "Frog").source.id, 10);
  const child = set(base, 3, { one: { Frog: true, Mint: true } });
  assert.equal(card(child, 2, "Frog").source.id, 10);
  assert.equal(card(child, 2, "Mint").source.id, 20);
  const parent = set(child, 2, { one: { Frog: false, Capacity: true } });
  assert.equal(card(parent, 1, "Frog").source.id, 1);
  assert.equal(card(parent, 2, "Frog").source.id, 20);
  assert.equal(card(parent, 2, "Capacity").source.id, 10);
  assert.equal(card(parent, 2, "Capacity").fit, undefined);
  assert.equal(resolveParameter(parent, parent.decks.get(2), "Frog").source, undefined);
  assert.equal(parent.decks.get(2).parameters.branch, "recursive");
  assert.equal(base.decks.get(2).parameters.one.Frog, true);
  assert.throws(() => set(base, 1, { one: { Mint: true } }), /root/);
  assert.throws(() => set(base, 2, { branch: "bogus" }));
  assert.throws(() => set(base, 2, { one: { Priority: true } }));
});

Deno.test("Recursive enters the parent, Uniform shares a single source and False flattens the folder", () => {
  const original = folders();
  const first = resolveParameter(original, original.decks.get(2), "Priority");
  assert.equal(first.source.id, 10);
  assert.equal(first.tournament, 1);
  assert.equal(card(original, 1, "Priority").tournament, 2);
  assert.ok(card(original, 1, "Priority").fit);
  assert.equal(resolveParameter(original, original.decks.get(3), "Priority").tournament, 2);
  assert.equal(card(original, 2, "Priority").tournament, 3);
  assert.ok(original.layouts.get("Priority").sharedFreshness.has(3));
  const one = set(original, 2, { branch: "one" });
  assert.equal(startsPriorityTournament(one, 2), false);
  assert.equal(startsPriorityTournament(one, 3), false);
  assert.equal(one.decks.get(3).parameters.branch, "recursive");
  assert.equal(resolveParameter(one, one.decks.get(3), "Priority").source.id, 10);
  for (const id of [1, 2]) {
    assert.equal(card(one, id, "Priority").source.id, 10);
    assert.equal(card(one, id, "Priority").tournament, 1);
  }
  const flat = set(one, 2, { branch: false });
  assert.equal(card(flat, 1, "Priority").source.id, 1);
  assert.equal(card(flat, 1, "Priority").tournament, 1);
  assert.equal(resolveParameter(flat, flat.decks.get(3), "Priority").tournament, 1);
  assert.equal(startsPriorityTournament(flat, 3), true);
  const off = set(flat, 3, { branch: false });
  assert.deepEqual(off.decks.get(3).metadata.tags, []);
  assert.equal(off.decks.get(3).parameters.allRecurring, true);
  assert.equal(off.decks.get(3).parameters.shareDecay, true);
  assert.equal(off.layouts.get("Priority").allRecurring.has(3), false);
  assert.equal(off.layouts.get("Priority").sharedFreshness.has(3), false);
  assert.equal(startsPriorityTournament(off, 3), false);
  assert.equal(card(off, 2, "Priority").tournament, 1);
  const restored = set(set(off, 3, { branch: "recursive" }), 2, { branch: "recursive" });
  assert.deepEqual(restored.data, original.data);
  assert.ok(restored.layouts.get("Priority").sharedFreshness.has(3));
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
    const changed = set(base, 4, { branch: "recursive", one: { Capacity: true } });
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
    assert.ok(phone.library.decks.get(4).parameters.one.Capacity);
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
  assert.ok(!empty.apply().decks.has(4));

  const plan = planFolderDeletion(base, 2);
  assert.equal(plan.cardCount, 2);
  assert.equal(plan.subfolderCount, 2);
  const next = plan.apply();
  assert.deepEqual([...next.decks.keys()], [1]);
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
  const data = asLegacy(folders().data, 7);
  data.decks.push({ ...data.decks[3], id: 5, parentId: 1, name: "xado::Child 2" });
  // One note has an additional template outside the deleted branch. Its
  // filtered placement is inside the branch, while the other note is outside.
  data.cards.push({ ...data.cards[0], id: 105, did: 2, odid: 5 });
  data.info.count++;
  data.cards[1] = { ...data.cards[1], did: 5, odid: 3 };
  const base = indexLibrary(data);
  const plan = planFolderDeletion(base, 2);
  assert.equal(plan.cardCount, 1); // The note with a surviving template stays active.
  const next = plan.apply();
  assert.deepEqual([...next.decks.keys()], [1, 5]);
  assert.equal(next.notes.size, 1);
  assert.deepEqual(next.notes.get(1).schedules, [{
    ...base.notes.get(1).schedules[1],
    did: 5,
    odid: 0,
  }]);
  assert.equal(next.tree.byId.get(5).total, 1);
  assert.deepEqual(next.notes.get(1).ratings.Frog, { source: null, atExport: null });
  assert.ok(next.fits.has("Priority/1"));
  assert.ok(!next.data.info.retired.some((p) => p.nid === 1));
  assert.equal(base.notes.get(1).ratings.Frog.source, 10);
});

Deno.test("v5 edits survive converting allrec, switches are independent and stop at tournament boundaries", () => {
  const base = asLegacy(folders().data, 5);
  delete base.touches;
  delete base.comparisons;
  for (const d of base.decks) {
    delete d.parameters.allRecurring;
    delete d.parameters.shareDecay;
  }
  base.decks[1].parameters.one.Frog = false;
  base.decks[1].metadata.tags.push("ALLREC::priority", "other::allrec");
  base.decks[2].metadata.tags.push("allrec");
  base.decks[2].parameters.branch = false;
  const migrated = indexLibrary(base);
  assert.equal(migrated.decks.get(2).parameters.one.Frog, false);
  assert.deepEqual(migrated.decks.get(2).metadata.tags, ["rec::Priority", "other::allrec"]);
  assert.equal(migrated.decks.get(3).parameters.branch, false);
  assert.equal(migrated.decks.get(3).parameters.allRecurring, true);
  assert.equal(card(migrated, 2, "Priority").recurring, true);
  assert.equal(card(migrated, 2, "Priority").shareDecay, true);
  assert.equal(migrated.notes.get(2).recurring, false);
  const nested = set(migrated, 3, { branch: "recursive", allRecurring: false });
  assert.equal(resolveParameter(nested, nested.decks.get(3), "Priority").recurring, true);
  assert.equal(card(nested, 2, "Priority").recurring, false);
  assert.equal(card(nested, 2, "Priority").shareDecay, false);
  const independent = set(nested, 3, { allRecurring: true, shareDecay: false });
  assert.equal(card(independent, 2, "Priority").recurring, true);
  assert.equal(card(independent, 2, "Priority").shareDecay, false);
  assert.throws(() => set(nested, 2, { allRecurring: "yes" }));
  assert.throws(() => set(nested, 2, { shareDecay: 1 }));
});

Deno.test("sharing decay only pools recurring shapes while preserving individual totals and raw fits", () => {
  const data = folders().data;
  data.decks[2].parameters.branch = false;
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
  const forced = set(base, 2, { allRecurring: true });
  const cardOn = setRecurring(forced, forced.notes.get(1), true);
  const both = setRecurring(cardOn, cardOn.decks.get(3), true);
  assert.deepEqual(both.notes.get(1), { ...base.notes.get(1), recurring: true });
  assert.deepEqual(both.decks.get(3).metadata, { ...base.decks.get(3).metadata, recurring: true });
  assert.equal(base.notes.get(1).recurring, false);
  assert.equal(base.decks.get(3).metadata.recurring, false);
  assert.deepEqual(both.notes.get(1).schedules, base.notes.get(1).schedules);
  const cardOff = setRecurring(both, both.notes.get(1), false);
  assert.equal(cardOff.notes.get(1).recurring, false);
  assert.equal(card(cardOff, 1, "Priority").recurring, true);
  const independent = set(cardOff, 2, { allRecurring: false });
  assert.equal(card(independent, 1, "Priority").recurring, false);
  assert.equal(resolveParameter(independent, independent.decks.get(3), "Priority").recurring, true);
  assert.throws(() => setRecurring(independent, independent.decks.get(4), true), /Branch/);
  const uniform = set(independent, 4, { branch: "one" });
  const withMetadata = setRecurring(uniform, uniform.decks.get(4), true);
  assert.equal(withMetadata.decks.get(4).metadata.recurring, true);
  assert.deepEqual(withMetadata.decks.get(4).parameters, uniform.decks.get(4).parameters);
  assert.deepEqual(withMetadata.data.touches, base.data.touches);
  assert.deepEqual(withMetadata.data.comparisons, base.data.comparisons);
});
