import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import { atHome, context, matches } from "../dist/rules.js";
import {
  addFolder,
  deleteCard,
  duration,
  editCard,
  editFolder,
  ensureFolder,
  lock,
  parseAfter,
  planFolderDeletion,
  setLive,
  touch,
} from "../dist/editor.js";
import { distribution, offer, prepare } from "../dist/contract.js";
import { answer, applyFit, problem } from "../dist/competitions.js";
import { fit } from "../dist/actions.js";
import { fitModel } from "../dist/model.js";
import { runFit } from "../dist/fitting.js";
import { estimate } from "../dist/tables.js";
import { syncOnce } from "../dist/sync.js";
import { server } from "./server.js";
import { fixture } from "./fixture.js";
import { database } from "./indexed_db.js";

const rule = {
  name: "Tools",
  description: "",
  tags: ["tools"],
  decks: ["xado::Bench"],
  outside: false,
  detector: "manual",
  implies: [],
};
const preset = { label: "Test", entropy: .65, available: [], unavailable: [], bounds: [] };
const settings = { rules: [rule], presets: [preset], homes: [[0, 0]], historical: [] };
const filters = () => ({ overrides: new Map(), limits: new Map(), laptop: false });
const edit = {
  title: "new",
  after: "",
  url: "",
  notes: "text",
  tags: [],
  recurring: false,
  suspended: false,
  deck: 1,
};
const configured = () => {
  const data = fixture();
  data.notes[0].tags = ["tools"];
  data.states[0].state.freshness_independent = true;
  data.info.settings = structuredClone(settings);
  return indexLibrary(data);
};
const close = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, a + " vs " + b);

Deno.test("recover private settings only with a validated full library", () => {
  const data = configured().data;
  const restore = (settings) =>
    readBackup(JSON.stringify({ ...data, info: { ...data.info, settings } }));
  assert.throws(() => readBackup(JSON.stringify(settings)), /complete xado backup/);
  assert.throws(() => restore({ ...settings, homes: [[91, 0]] }));
  assert.throws(() => restore({ ...settings, rules: [rule, rule] }));
  assert.throws(() => restore({ ...settings, presets: [{ ...preset, available: ["unknown"] }] }));
  assert.deepEqual(restore(settings).data.info.settings, settings);
  assert.equal(indexLibrary(fixture()).data.info.settings, undefined);
});

Deno.test("the theme survives backup, offline restart and encrypted sync", async () => {
  const data = configured().data;
  const restore = (theme) => readBackup(JSON.stringify({ ...data, info: { ...data.info, theme } }));
  assert.throws(() => restore("unknown"), /Invalid/);
  const dark = restore("dark");
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    await writeLocal(db, await loadLocal(db), dark, null);
    db.close();
    const reopened = (await loadLocal(await openLibrary())).library;
    assert.equal(reopened.data.info.theme, "dark");
    const secret = "1b".repeat(24);
    using host = await server(secret);
    const link = { secret, revision: 0, pending: true, checked: 0 };
    const mac = await syncOnce(reopened, link, undefined, host.fetch);
    const phone = await syncOnce(null, { ...link, pending: false }, undefined, host.fetch);
    assert.equal(phone.library.data.info.theme, "dark");
    await syncOnce(restore("light"), { ...phone.link, pending: true }, undefined, host.fetch);
    const updated = await syncOnce(mac.library, mac.link, undefined, host.fetch);
    assert.equal(updated.library.data.info.theme, "light");
    assert.deepEqual(updated.library.data.info.settings, data.info.settings);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("existing live tags become switches that survive backup, offline restart and sync", async () => {
  const data = fixture();
  for (const note of data.notes) delete note.live;
  data.notes[0].tags = ["LiVe", "tools", "live::other", "live"];
  data.info.settings = { ...settings, rules: [{ ...rule, tags: ["live"] }] };
  const index = readBackup(JSON.stringify(data));
  assert.equal(index.notes.get(1).live, true);
  assert.equal(index.notes.get(2).live, false);
  assert.deepEqual(index.notes.get(1).tags, ["tools", "live::other"]);
  assert.deepEqual(prepare(index).items.get(1).needs, ["Tools"]);
  assert.throws(() => editCard(index, 1, { ...edit, tags: ["LIVE"] }), /Live switch/);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const original = await writeLocal(db, await loadLocal(db), index, null);
    const updated = setLive(setLive(index, 1, false), 2, true);
    assert.deepEqual(prepare(updated).items.get(1).needs, []);
    assert.deepEqual(prepare(updated).items.get(2).needs, ["Tools"]);
    assert.equal(setLive(updated, 2, true), updated);
    assert.equal(index.notes.get(1).live, true);
    assert.deepEqual(updated.data.touches, data.touches);
    await writeLocal(db, original, updated, null);
    db.close();
    const reopened = (await loadLocal(await openLibrary())).library;
    assert.deepEqual(reopened.data, updated.data);
    assert.deepEqual(readBackup(JSON.stringify(reopened.data)).data, updated.data);
    const secret = "abc123".repeat(8);
    using host = await server(secret);
    const start = { secret, revision: 0, checked: 0, pending: true };
    await syncOnce(reopened, start, undefined, host.fetch);
    const phone = await syncOnce(null, { ...start, pending: false }, undefined, host.fetch);
    assert.deepEqual(phone.library.data, updated.data);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("matching respects folder boundaries and availability keeps explicit vetoes", () => {
  assert.equal(matches(rule, "xado::Bench::Work", []), true);
  assert.equal(matches(rule, "xado::Benches", []), false);
  assert.equal(matches(rule, "xado", ["tools"]), true);
  assert.equal(matches({ ...rule, outside: true }, "xado::Bench::Work", []), false);
  assert.equal(matches({ ...rule, outside: true }, "xado", []), true);
  const rules = [rule, { ...rule, name: "Desk", detector: "laptop", implies: ["Room"] }, {
    ...rule,
    name: "Room",
    implies: ["Tools"],
  }, { ...rule, name: "Quiet", detector: "hours" }];
  const weekday = new Date(2026, 0, 5, 9);
  assert.equal(context(rules, preset, new Map(), weekday, true).get("Tools"), true);
  const blocked = context(rules, preset, new Map([["Room", false]]), weekday, true);
  assert.equal(blocked.get("Room"), false);
  assert.equal(blocked.has("Tools"), false);
  assert.equal(blocked.has("Quiet"), false);
  assert.equal(
    context(rules, preset, new Map(), new Date(2026, 0, 5, 18), false).get("Quiet"),
    true,
  );
  assert.equal(atHome(settings.homes, 0, .0089), true);
  assert.equal(atHome(settings.homes, 0, .0091), false);
});

Deno.test("Contract reaches target entropy, recalibrates after a draw and keeps eligible candidates", () => {
  const index = editCard(configured(), undefined, edit);
  const s = prepare(index);
  const p = filters();
  const draw = offer(s, preset, p, [], () => 0);
  assert.equal(draw.items.length, 2);
  assert.equal(new Set(draw.items).size, 2);
  close(draw.base.entropy, preset.entropy, .0011);
  close(draw.base.leaves.reduce((sum, e) => sum + Math.exp(e.log), 0), 1);
  assert.equal(draw.betas.length, 2);
  assert.notEqual(draw.betas[0], draw.betas[1]);
  p.overrides.set("Tools", false);
  const again = offer(s, preset, p, [1, 2]);
  assert.equal(again.items[1].note.id, 2);
  assert.ok(!again.items.some((i) => i.note.id === 1));
  p.overrides.clear();
  p.limits.set("Priority", 3);
  assert.equal(distribution(s, preset, p).leaves.length, 2);
  p.limits.clear();
  const bounds = [{ field: "Priority", op: "<=", nid: 2 }];
  assert.equal(distribution(s, { ...preset, bounds }, p).leaves.length, 2);
  assert.throws(
    () => distribution(s, { ...preset, bounds: [{ ...bounds[0], nid: 999 }] }, p),
    /Missing/,
  );
});

Deno.test("recursive probabilities multiply down the tree and Uniform gives siblings equal probability", () => {
  let i = editCard(configured(), undefined, edit);
  i = ensureFolder(i, i.decks.get(2));
  const set = (branch) => updateParameters(i, 2, { ...i.decks.get(2).parameters, branch });
  const recursive = distribution(
    prepare(set("recursive")),
    { ...preset, entropy: 1.25 },
    filters(),
  );
  assert.equal(recursive.tables.length, 2);
  const local = recursive.tables[1].entries;
  close(local.reduce((sum, e) => sum + Math.exp(e.log), 0), .5);
  assert.ok(local[0].log > local[1].log);
  const one = distribution(prepare(set("one")), preset, filters());
  const group = one.tables[1].entries;
  close(group[0].log, group[1].log);
  close(Math.exp(group[0].log), .25);
  const flat = distribution(prepare(set(false)), preset, filters());
  assert.equal(flat.tables.length, 1);
  assert.equal(flat.leaves.length, 3);
});

Deno.test("scheduling, edits and scoped lockouts control eligibility without losing original fields", () => {
  const initial = configured();
  const now = Date.now();
  let i = addFolder(initial, initial.decks.get(1), "Area");
  const folder = i.data.decks.at(-1);
  i = editFolder(i, folder, { ...edit, title: "New folder details" });
  assert.equal(i.decks.get(folder.id).metadata.title, "New folder details");
  i = editCard(i, 1, { ...edit, deck: folder.id, tags: ["tools", "tools"], after: "2099-01-01" });
  assert.equal(prepare(i, now).available.has(1), false);
  assert.deepEqual(i.notes.get(1).tags, ["tools"]);
  assert.equal(i.tree.byId.get(folder.id).total, 1);
  assert.equal(initial.notes.get(1).schedules[0].did, 2);
  assert.equal(parseAfter("2025-05-01"), new Date(2025, 4, 1).getTime());
  assert.throws(() => editCard(i, 1, { ...edit, after: "2025-02-29" }));
  assert.throws(() => editCard(i, 1, { ...edit, tags: ["REP"] }));
  i = editCard(i, 1, { ...edit, suspended: true });
  assert.equal(prepare(i, now).available.has(1), false);
  i = editCard(i, 1, edit);
  const until = now + duration("1.5h");
  assert.equal(until - now, 5400000);
  assert.throws(() => duration("-1m"));
  i = lock(i, { kind: "note", id: 1, until });
  i = lock(i, { kind: "deck", id: 2, until });
  const count = (i, at) => distribution(prepare(i, at), preset, filters()).leaves.length;
  assert.equal(count(i, now), 0);
  assert.equal(count(i, until), 2);
  i = lock(i, { kind: "note", id: 1, until: 0 });
  assert.equal(count(i, now), 1);
  i = lock(i, { kind: "deck", id: 1, until });
  assert.equal(count(i, now), 0);
});

Deno.test("each within-tournament answer refits scores and uncertainty in the offline worker", async () => {
  const index = configured();
  const request = { field: "Priority", input: problem(index, "Priority"), exclude: [], ask: true };
  const first = await fit(request);
  const q = first.question;
  assert.equal(q.tournament, "xado");
  close(q.probabilities.reduce((s, v) => s + v), 1);
  assert.ok(q.gain > 0);
  assert.equal(answer(index, "Priority", q, "draw").outcome, "draw");
  const event = answer(index, "Priority", q, "first");
  assert.equal(event.outcome, "first");
  const result = await fit({
    ...request,
    input: problem(index, "Priority", event),
    exclude: [q.key],
    previous: q,
  });
  assert.equal(result.question, null);
  assert.equal(result.updated.key, q.key);
  assert.ok(result.updated.fitted[0] > q.fitted[0]);
  assert.equal(result.count, 1);
  assert.ok(result.gradient < 1e-5);
  const changed = applyFit(index, result, event);
  const winner = "Priority/" + q.first.nid;
  const loser = "Priority/" + q.second.nid;
  const a = estimate(changed.fits.get(winner), 0), b = estimate(changed.fits.get(loser), 0);
  close(a.mean, -b.mean);
  assert.ok(a.mean > 0 && a.sigma > 0);
  assert.ok(a.sigma < estimate(first.fits.find((f) => f.id === winner), 0).sigma);
  assert.equal(index.comparisons.size, 0);
  assert.equal(changed.comparisons.size, 1);
  const lower = indexLibrary({
    ...index.data,
    info: { ...index.data.info, fields: { Priority: { selected_is_lower: true } } },
  });
  assert.equal(answer(lower, "Priority", q, "first").outcome, "second");
  assert.equal(answer(lower, "Priority", q, "second").outcome, "first");
  assert.equal(answer(lower, "Priority", q, "draw").outcome, "draw");
});

Deno.test("recurring fits share shape while learning individual totals and centring baselines", () => {
  const players = [1, 2, 3].map((nid) => ({
    nid,
    initial: [],
    recurring: true,
    tournament: "A",
    deck: "B",
    shared: "A",
  }));
  const answers = [1, 7, 30, 365].map((days) => ({
    a: 1,
    b: 2,
    ageA: days,
    ageB: days,
    outcome: "first",
    date: "2026-01-01",
  }));
  const { curves } = fitModel({ players, answers, draw: 0 });
  close(curves.reduce((s, c) => s + c.mean[0], 0), 0);
  const [a, b] = curves.map((c) => c.mean);
  assert.ok(a[0] > b[0]);
  for (let k = 1; k <= 5; k++) {
    assert.ok(a[k] >= 0 && b[k] >= 0);
    close(a[k] - b[k], a[1] - b[1]);
  }
  close(a[0] - b[0], 5 * (a[1] - b[1]));
});

Deno.test("deletion keeps fitting history, settings and lockouts through backup, local restart and encrypted sync", async () => {
  const index = configured(), field = "Priority";
  const ask = runFit({ field, input: problem(index, field), ask: true, exclude: [] });
  const event = answer(index, field, ask.question, "first");
  const result = runFit({ field, input: problem(index, field, event), ask: false, exclude: [] });
  let next = applyFit(index, result, event);
  const at = Date.now() - 3600000;
  next = touch(next, 1, at);
  next = lock(next, { kind: "note", id: 2, until: Date.now() + 60000 });
  next = deleteCard(next, 1);
  assert.equal(next.notes.has(1), false);
  assert.equal(next.touches.get("1/" + at).title, "Same");
  const input = problem(next, field);
  assert.equal(input.answers.length, 1);
  assert.equal(input.players.find((p) => p.nid === 1).tournament, "");
  assert.equal(runFit({ field, input, ask: true, exclude: [] }).question, null);
  const restored = readBackup(JSON.stringify(next.data));
  assert.deepEqual(restored.data, next.data);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const old = await writeLocal(db, await loadLocal(db), index, null);
    await writeLocal(db, old, restored, null);
    const reopened = (await loadLocal(db)).library;
    assert.deepEqual(reopened.data, restored.data);
    const secret = "abcd12".repeat(8);
    using host = await server(secret);
    const start = { secret, revision: 0, checked: 0, pending: true };
    await syncOnce(reopened, start, undefined, host.fetch);
    const phone = await syncOnce(null, { ...start, pending: false }, undefined, host.fetch);
    assert.deepEqual(phone.library.data, reopened.data);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("deleting a branch keeps comparisons, warns about settings and removes only its lockouts", () => {
  let index = configured();
  index = ensureFolder(index, index.decks.get(2));
  index = addFolder(index, index.decks.get(2), "Inside");
  const nested = index.data.decks.at(-1);
  const field = "Priority";
  const { question } = runFit({ field, input: problem(index, field), ask: true, exclude: [] });
  const event = answer(index, field, question, "first");
  const until = Date.now() + 60000;
  const keep = { kind: "deck", id: 1, until };
  const bounded = (label, nid) => ({ ...preset, label, bounds: [{ field, op: "<=", nid }] });
  const before = indexLibrary({
    ...index.data,
    comparisons: [event],
    info: {
      ...index.data.info,
      settings: {
        ...settings,
        rules: [{ ...rule, decks: [nested.name] }],
        presets: [bounded("Card", 1), bounded("Folder", nested.metadata.id), preset],
      },
      lockouts: [keep, { kind: "note", id: 1, until }, { kind: "deck", id: nested.id, until }],
    },
  });
  const plan = planFolderDeletion(before, 2);
  assert.deepEqual(plan.presets, ["Card", "Folder"]);
  assert.deepEqual(plan.requirements, ["Tools"]);
  const after = readBackup(JSON.stringify(plan.apply().data));
  assert.deepEqual(after.data.info.lockouts, [keep]);
  assert.deepEqual(after.data.info.settings, before.data.info.settings);
  assert.deepEqual(after.data.comparisons, [event]);
  assert.deepEqual(after.data.touches, before.data.touches);
  const result = runFit({ field, input: problem(after, field), ask: true, exclude: [] });
  assert.equal(result.count, 1);
  assert.equal(result.question, null);
  assert.equal(prepare(after).items.size, 0);
});

Deno.test("automatic location yields to the preset and explicit availability takes precedence", () => {
  const detected = [{ ...rule, detector: "location" }];
  const away = { ...preset, unavailable: [rule.name] };
  const local = (p, overrides = new Map()) =>
    context(detected, p, overrides, new Date(), true, true).get(rule.name);
  assert.equal(local(preset), true);
  assert.equal(local(away), false);
  assert.equal(local(away, new Map([[rule.name, true]])), true);
});

Deno.test("backups preserve activity and settings and reject a malformed fit", () => {
  const initial = configured();
  const field = "Priority";
  const { question } = runFit({ field, input: problem(initial, field), exclude: [], ask: true });
  const entry = answer(initial, field, question, "draw");
  const { data } = touch(initial, 1);
  const loaded = readBackup(JSON.stringify({ ...data, comparisons: [entry] }));
  assert.deepEqual(loaded.data.info.settings, data.info.settings);
  assert.deepEqual(loaded.data.touches, data.touches);
  assert.deepEqual(loaded.data.comparisons, [entry]);
  loaded.data.info.models = { Priority: { loss: "invalid", count: 1, at: Date.now(), draw: 0 } };
  assert.throws(() => readBackup(JSON.stringify(loaded.data)), /Invalid/);
});
