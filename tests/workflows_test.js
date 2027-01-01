import assert from "node:assert/strict";
import {
  estimate,
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import { migrateLive } from "../dist/live-upgrade.js";
import { atHome, context, matches } from "../dist/rules.js";
import {
  addFolder,
  claimTouch,
  deleteCard,
  duration,
  editCard,
  editFolder,
  ensureFolder,
  lock,
  planFolderDeletion,
  touch,
  touchAndClaim,
} from "../dist/editor.js";
import {
  baselineEntropy,
  contractOptions,
  distribution,
  itemScore,
  nextUnlockAt,
  offer,
  prepare,
  presetScores,
} from "../dist/contract.js";
import {
  answer,
  applyFit,
  comparisonHalfLifeDays,
  problem,
  savedPriority,
} from "../dist/competitions.js";
import { fit, refit } from "../dist/actions.js";
import { fitModel } from "../dist/model.js";
import { runFit } from "../dist/fitting.js";
import { scoreHistory } from "../dist/statistics.js";
import { syncOnce } from "../dist/sync.js";
import { server } from "./server.js";
import { addPending, awaiting, fixture, withPriorities } from "./fixture.js";
import { database } from "./indexed_db.js";

const rule = {
  name: "Tools",
  description: "",
  tags: ["tools"],
  folders: ["xado::Bench"],
  outside: false,
  detector: "manual",
  implies: [],
};
const preset = { label: "Test", entropy: .65, available: [], unavailable: [], bounds: [] };
const settings = { rules: [rule], presets: [preset], homes: [[0, 0]], historical: [] };
const filters = () => ({ overrides: new Map(), laptop: false });
const edit = {
  title: "new",
  url: "",
  notes: "text",
  tags: [],
  recurring: false,
  folder: 1,
};
const configured = (options) => {
  const data = withPriorities();
  if (options !== undefined) data.info.contractOptions = options;
  data.notes[0].tags = ["tools"];
  data.states[0].state.freshness_independent = true;
  data.info.settings = structuredClone(settings);
  return indexLibrary(data);
};
const close = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, a + " vs " + b);

Deno.test("missing Priority prevents a draw and a scored touch until Rate fits it", async () => {
  const initial = await refit(configured());
  const next = editCard(initial, undefined, edit);
  const note = next.data.notes.at(-1);
  assert.equal(savedPriority(next).missing, 1);
  assert.equal(next.data.states, initial.data.states);
  const missing = /Open Rate to fit missing parameters/;
  assert.throws(() => offer(prepare(next), preset, filters()), missing);
  assert.throws(() => touch(next, note.id), missing);
  assert.throws(() => touchAndClaim(next, note.id, { bounty: 1 }), missing);
  assert.equal(next.data.touches, initial.data.touches);
  const unscored = touchAndClaim(next, note.id, { noBounty: true });
  assert.equal(unscored.data.touches.at(-1).score, undefined);
  const fitted = await refit(next);
  assert.equal(savedPriority(fitted).missing, 0);
  assert.equal(fitted.fits.get(note.id).state.baseline_mean, 0);
  assert.ok(Number.isFinite(touch(fitted, note.id).data.touches.at(-1).score));
  assert.equal(offer(prepare(fitted), preset, filters()).base.leaves.length, 3);
});

Deno.test("unfitted inactive cards wait for activation and Uniform children use the folder fit", async () => {
  const initial = await refit(configured());
  const next = editCard(initial, undefined, edit);
  const note = next.data.notes.at(-1);
  const now = Date.now();
  const locked = lock(next, { kind: "note", id: note.id, until: now + 60000 });
  assert.equal(savedPriority(locked, now + 60000).missing, 1);
  for (const index of [awaiting(next, note.id), locked]) {
    assert.equal(savedPriority(index, now).missing, 0);
    assert.equal(offer(prepare(index, now), preset, filters()).base.leaves.length, 2);
    assert.throws(
      () => touch(index, note.id),
      index === locked ? /Make the item active/ : /Claim the existing/,
    );
    const reference = { ...preset, bounds: [{ op: ">=", nid: note.id }] };
    assert.throws(() => distribution(prepare(index, now), reference, filters()), /inactive.*Rate/);
  }
  const ready = ensureFolder(initial, initial.folders.get(2));
  const shared = await refit(updateParameters(ready, 2, {
    ...ready.folders.get(2).parameters,
    branch: "one",
  }));
  const added = editCard(shared, undefined, { ...edit, folder: 2 });
  assert.equal(savedPriority(added).missing, 0);
  assert.equal(offer(prepare(added), preset, filters()).base.leaves.length, 3);
});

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

Deno.test("a touch stays Live across offline restart and sync until claimed on another device", async () => {
  const data = withPriorities();
  data.info.scoreEntropy = .76;
  addPending(data, 1);
  data.notes[0].tags = ["tools", "live::other"];
  data.info.settings = { ...settings, rules: [{ ...rule, tags: ["live"] }] };
  const index = readBackup(JSON.stringify(data));
  assert.equal(index.pendingClaims.has(1), true);
  assert.ok(!("score" in index.notes.get(1)));
  assert.equal(index.pendingClaims.has(2), false);
  assert.deepEqual(index.notes.get(1).tags, ["tools", "live::other"]);
  assert.deepEqual(prepare(index).items.get(1).needs, ["Tools"]);
  assert.throws(() => editCard(index, 1, { ...edit, tags: ["LIVE"] }), /Live is automatic/);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const original = await writeLocal(db, await loadLocal(db), index, null);
    const claimed = claimTouch(index, index.pendingClaims.get(1)[0].id, { bounty: .5 });
    const expected = itemScore(claimed, claimed.notes.get(2));
    const updated = touch(claimed, 2);
    assert.deepEqual(prepare(updated).items.get(1).needs, []);
    assert.deepEqual(prepare(updated).items.get(2).needs, ["Tools"]);
    assert.throws(() => touch(updated, 2), /Claim the existing/);
    assert.throws(() => touchAndClaim(updated, 2, { noBounty: true }), /Claim the existing/);
    assert.equal(index.pendingClaims.has(1), true);
    assert.equal(updated.data.touches.length, data.touches.length + 1);
    await writeLocal(db, original, updated, null);
    db.close();
    const reopened = (await loadLocal(await openLibrary())).library;
    assert.deepEqual(reopened.data, updated.data);
    assert.deepEqual(readBackup(JSON.stringify(reopened.data)).data, updated.data);
    const secret = "abc123".repeat(8);
    using host = await server(secret);
    const start = { secret, revision: 0, checked: 0, pending: true };
    const mac = await syncOnce(reopened, start, undefined, host.fetch);
    const phone = await syncOnce(null, { ...start, pending: false }, undefined, host.fetch);
    assert.deepEqual(phone.library.data, updated.data);
    const event = phone.library.pendingClaims.get(2)[0];
    assert.equal(event.score, expected);
    const paid = claimTouch(phone.library, event.id, { bounty: .75 });
    await syncOnce(paid, { ...phone.link, pending: true }, undefined, host.fetch);
    const received = await syncOnce(reopened, mac.link, undefined, host.fetch);
    assert.equal(received.library.data.touches.at(-1).score, expected);
    assert.equal(received.library.pendingClaims.has(2), false);
    assert.ok(!("score" in received.library.notes.get(2)));
    assert.deepEqual(prepare(received.library).items.get(2).needs, []);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("conversion scores a Live card against the other cards before its new touch", () => {
  const data = withPriorities();
  data.info.scoreEntropy = .7;
  data.notes.push({ ...data.notes[1], id: 3 });
  data.info.count = 3;
  data.states.push({
    id: 3,
    state: { baseline_mean: .25, freshness_independent: true },
  });
  data.notes[0].recurring = true;
  data.states[0].state.baseline_mean = .5;
  data.notes[0].live = true;
  const index = readBackup(JSON.stringify(data));
  const touched = migrateLive(index);
  const before = touched.data.touches.at(-1).score;
  const baseline = distribution(prepare(touched), { ...preset, entropy: .7 }, filters());
  assert.deepEqual(baseline.leaves.map((leaf) => leaf.item.note.id), [2, 3]);
  const reference = .25 * Math.exp(baseline.leaves[1].log);
  close(before, Math.exp(baseline.beta * (.5 - reference)));
  assert.ok(before > 1);
  assert.ok(touched.pendingClaims.has(1));
  assert.ok(!("live" in touched.notes.get(1)));
  assert.ok(!("score" in touched.notes.get(1)));
  const after = itemScore(touched, touched.notes.get(1));
  assert.ok(after < 1);
});

Deno.test("No bounty updates history without changing daily or cumulative scores", () => {
  const pending = touch(configured(), 1);
  const index = claimTouch(pending, pending.data.touches.at(-1).id, { bounty: .5 });
  const now = Date.now();
  const before = scoreHistory(index.data.touches, now);
  assert.ok(before.recent.at(-1).score > 0);
  const at = now - 86400000;
  const updated = touchAndClaim(index, 1, { noBounty: true, note: "Yesterday" }, at);
  const entry = updated.touches.get("1/" + at);
  assert.equal(entry.claimNote, "Yesterday");
  assert.ok(!("score" in entry));
  assert.ok(updated.notes.get(1).touches.includes(at));
  assert.deepEqual(scoreHistory(updated.data.touches, now), before);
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

Deno.test("Contract defaults to one option, bounds each draw by eligibility and preserves occupied slots", () => {
  const base = configured();
  const initial = offer(prepare(base), preset, filters(), [], () => 0);
  assert.equal(initial.items.length, 1);
  assert.equal(initial.betas.length, 1);
  assert.equal(initial.base.leaves.length, 2);
  const data = base.data;
  for (let id = 3; id <= 6; id++) data.notes.push({ ...data.notes[1], id });
  data.info.count = data.notes.length;
  const draw = (count, keep = [], veto = false) => {
    const index = indexLibrary({
      ...withPriorities(data),
      info: { ...data.info, contractOptions: count },
    });
    const s = prepare(index);
    const p = filters();
    if (veto) p.overrides.set("Tools", false);
    const result = offer(s, preset, p, keep, () => 0);
    const ids = result.items.map((item) => item.note.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(result.scores, ids.map((id) => itemScore(index, index.notes.get(id), s.now)));
    return { ids, betas: result.betas };
  };
  const first = draw(4);
  assert.deepEqual(first.ids, [1, 2, 3, 4]);
  assert.equal(first.betas.length, 4);
  assert.deepEqual(draw(4, first.ids), { ids: first.ids, betas: [] });
  const changed = draw(4, [2, 1, 3, 4], true);
  assert.deepEqual(changed.ids, [2, 5, 3, 4]);
  assert.equal(changed.betas.length, 1);
  assert.deepEqual(draw(1, changed.ids).ids, [2]);
  assert.deepEqual(draw(Number.MAX_SAFE_INTEGER, changed.ids, true).ids, [2, 5, 3, 4, 6]);
});

Deno.test("Contract reaches target entropy, recalibrates after a draw and keeps eligible candidates", () => {
  const index = indexLibrary(withPriorities(editCard(configured(2), undefined, edit).data));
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
  const bounds = [{ op: "<=", nid: 2 }];
  assert.equal(distribution(s, { ...preset, bounds }, p).leaves.length, 2);
  assert.throws(
    () => distribution(s, { ...preset, bounds: [{ ...bounds[0], nid: 999 }] }, p),
    /Missing/,
  );
});

Deno.test("recursive probabilities multiply down the tree and Uniform gives siblings equal probability", () => {
  let i = editCard(configured(), undefined, edit);
  i = ensureFolder(i, i.folders.get(2));
  i = indexLibrary(withPriorities(i.data));
  const set = (branch) => updateParameters(i, 2, { ...i.folders.get(2).parameters, branch });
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

Deno.test("a saved nested Branch cannot split a Uniform draw into unequal groups", () => {
  let index = configured();
  index = ensureFolder(index, index.folders.get(2));
  index = addFolder(index, index.folders.get(2), "Nested");
  const nested = index.data.folders.at(-1).id;
  index = editCard(index, 2, { ...edit, folder: nested });
  index = editCard(index, undefined, { ...edit, folder: nested });
  const change = (id, branch) =>
    updateParameters(index, id, {
      ...index.folders.get(id).parameters,
      branch,
    });
  index = change(nested, "recursive");
  index = indexLibrary(withPriorities(change(2, "one").data));
  const draw = () => distribution(prepare(index), preset, filters());
  const uniform = draw();
  assert.deepEqual(uniform.tables.map((t) => t.folder.id), [1, 2]);
  assert.equal(uniform.leaves.length, 3);
  for (const leaf of uniform.leaves) close(Math.exp(leaf.log), 1 / 3);
  index = change(2, false);
  assert.deepEqual(draw().tables.map((t) => t.folder.id), [1, nested]);
});

Deno.test("preset previews use expected Priority and offers use individual card scores", () => {
  const index = configured(2);
  assert.equal(baselineEntropy(index), 4);
  // With priorities 3 and 0, the baseline odds are 3:1. The actual draw is uniform.
  index.data.info.scoreEntropy = -.75 * Math.log2(.75) - .25 * Math.log2(.25);
  const s = prepare(index);
  const uniform = { ...preset, entropy: 1 };
  const draw = offer(s, uniform, filters(), [], () => 0);
  assert.deepEqual(draw.items.map((item) => item.note.id), [1, 2]);
  close(draw.base.beta, 0);
  assert.deepEqual(draw.base.leaves.map((e) => Math.exp(e.log)), [.5, .5]);
  const baseline = distribution(s, { ...preset, entropy: baselineEntropy(index) }, filters());
  close(baseline.beta, Math.log(3) / 3, .002);
  const reference = 3 * Math.exp(baseline.leaves[0].log);
  const previews = presetScores(s, new Map([["Baseline", baseline], ["Uniform", draw.base]]));
  assert.equal(previews.get("Baseline"), 1);
  close(previews.get("Uniform"), Math.exp(baseline.beta * (1.5 - reference)));
  close(draw.scores[0], Math.exp(baseline.beta * (3 - reference)));
  close(draw.scores[1], Math.exp(baseline.beta * -reference));
  assert.ok(draw.scores[0] > 1 && draw.scores[1] < 1);
  assert.deepEqual(offer(s, uniform, filters(), [2, 1]).scores, [...draw.scores].reverse());
  // Filtering the other card away leaves the remaining item’s score unchanged.
  const onlySecond = offer(s, { ...preset, unavailable: ["Tools"] }, filters());
  assert.deepEqual(onlySecond.scores, [draw.scores[1]]);
});

Deno.test("with three distinct priorities, a choice scores exactly as Touch now", () => {
  const data = configured(2).data;
  data.info.scoreEntropy = .8;
  data.notes.push({ ...data.notes[1], id: 3 });
  data.info.count = 3;
  data.states.push({
    id: 3,
    state: { baseline_mean: 1.5, freshness_independent: true, last_rated: null },
  });
  const index = indexLibrary(data);
  const s = prepare(index);
  const cards = [1, 2, 3].map((id) => itemScore(index, index.notes.get(id), s.now));
  assert.ok(cards[0] > cards[2] && cards[2] > cards[1]);
  for (const ids of [[1, 2], [3, 1], [2, 3]]) {
    const draw = offer(s, preset, filters(), ids);
    assert.deepEqual(draw.scores, ids.map((id) => cards[id - 1]));
    for (const [k, id] of ids.entries()) {
      assert.equal(touch(index, id).data.touches.at(-1).score, draw.scores[k]);
    }
  }
});

Deno.test("manual touches use the outermost branch Priority even if one of its cards is locked", () => {
  let index = editCard(configured(), undefined, edit);
  const direct = index.data.notes.at(-1);
  index = ensureFolder(index, index.folders.get(2));
  index = addFolder(index, index.folders.get(2), "Inner");
  const inner = index.data.folders.at(-1).id;
  for (const id of [1, 2]) index = editCard(index, id, { ...edit, folder: inner });
  const data = structuredClone(index.data);
  data.info.scoreEntropy = 1.15;
  for (const folder of data.folders.filter((folder) => folder.metadata)) {
    folder.parameters.branch = "recursive";
    const nid = folder.metadata.id;
    data.states.push({
      id: nid,
      state: { baseline_mean: folder.id === 2 ? 2 : 100, freshness_independent: true },
    });
  }
  index = indexLibrary(withPriorities(data));
  const baseline = distribution(prepare(index), { ...preset, entropy: 1.15 }, filters());
  const mean = 2 * Math.exp(baseline.tables[0].entries.find((e) => e.child).log);
  const expected = Math.exp(baseline.beta * (2 - mean));
  assert.ok(expected > 1);
  close(itemScore(index, direct), Math.exp(-baseline.beta * mean));
  for (const id of [2, inner]) {
    const folder = index.folders.get(id);
    close(itemScore(index, folder.metadata), expected);
    close(touch(index, folder).data.touches.at(-1).score, expected);
  }
  for (const id of [1, 2]) {
    close(itemScore(index, index.notes.get(id)), expected);
    close(touch(index, id).data.touches.at(-1).score, expected);
  }
  data.info.scoreEntropy = .8;
  const locked = lock(indexLibrary(withPriorities(data)), {
    kind: "note",
    id: 1,
    until: Date.now() + 60000,
  });
  close(itemScore(locked, locked.notes.get(1)), itemScore(locked, locked.notes.get(2)));
  assert.ok(itemScore(locked, locked.notes.get(1)) > 1);
});

Deno.test("recursive siblings share their root score regardless of the other choice or preset", () => {
  let index = editCard(configured(2), undefined, edit);
  const direct = index.data.notes.at(-1).id;
  index = ensureFolder(index, index.folders.get(2));
  index = addFolder(index, index.folders.get(2), "Nested");
  const nested = index.data.folders.at(-1).id;
  for (const id of [2, nested]) {
    index = updateParameters(index, id, {
      ...index.folders.get(id).parameters,
      branch: "recursive",
    });
  }
  for (const id of [1, 2]) index = editCard(index, id, { ...edit, folder: nested });
  index.data.info.scoreEntropy = 1.15;
  const s = prepare(index);
  s.folders.get(2).priority = 2;
  s.folders.get(nested).priority = 100;
  s.items.get(1).priority = -7;
  s.items.get(2).priority = -8;
  s.items.get(direct).priority = 0;
  const baseline = distribution(s, { ...preset, entropy: 1.15 }, filters());
  const reference = 2 * Math.exp(baseline.tables[0].entries.find((e) => e.child).log);
  const draw = offer(s, { ...preset, entropy: 1.4 }, filters(), [1, 2]);
  assert.equal(draw.base.tables.length, 3);
  assert.notEqual(draw.base.beta, baseline.beta);
  const p = (id) => Math.exp(draw.base.leaves.find((e) => e.item.note.id === id).log);
  const preview = presetScores(s, new Map([["Recursive", draw.base]])).get("Recursive");
  close(preview, Math.exp(baseline.beta * (2 * (p(1) + p(2)) - reference)));
  const expected = Math.exp(baseline.beta * (2 - reference));
  for (const score of draw.scores) close(score, expected);
  assert.ok(preview < expected);
  const other = offer(s, preset, filters(), [direct, 1]);
  close(other.scores[1], expected);
  close(other.scores[0], Math.exp(-baseline.beta * reference));
  // A filter on the branch removes the whole subtree from the actual draw only.
  const limited = offer(s, { ...preset, bounds: [{ op: "<=", nid: direct }] }, filters());
  assert.deepEqual(limited.items.map((item) => item.note.id), [direct]);
  close(limited.scores[0], Math.exp(-baseline.beta * reference));
  // With only one root branch, changes within its subtournaments cannot change the expectation.
  const locked = lock(indexLibrary(withPriorities(index.data)), {
    kind: "note",
    id: direct,
    until: s.now + 1000,
  });
  locked.data.info.scoreEntropy = .8;
  const siblings = offer(prepare(locked, s.now), preset, filters(), [1, 2]);
  assert.ok(siblings.base.beta > 0);
  assert.deepEqual(siblings.scores, [1, 1]);
});

Deno.test("the Score baseline applies lockouts and ignores limits and requirements", () => {
  const index = indexLibrary(withPriorities(editCard(configured(2), undefined, edit).data));
  const direct = index.data.notes.at(-1).id;
  const now = Date.now();
  index.data.info.scoreEntropy = .8;
  index.data.info.lockouts = [
    { kind: "folder", id: 2, until: now + 5 },
    { kind: "note", id: direct, until: now + 1 },
  ];
  assert.deepEqual(offer(prepare(index, now), preset, filters()).scores, []);
  assert.deepEqual(offer(prepare(index, now + 1), preset, filters()).scores, [1]);
  const s = prepare(index, now + 5);
  const session = filters();
  session.overrides.set("Tools", false);
  const overridden = offer(s, preset, session, [2, direct]);
  const restricted = offer(s, { ...preset, unavailable: ["Tools"] }, filters(), [2, direct]);
  const bounded = offer(
    s,
    { ...preset, bounds: [{ op: "<=", nid: 2 }] },
    filters(),
    [2, direct],
  );
  assert.deepEqual(overridden.scores, restricted.scores);
  assert.deepEqual(bounded.scores, restricted.scores);
  assert.ok(overridden.scores.every((score) => score > 0 && score < 1));
  const scores = presetScores(
    s,
    new Map([
      ["Override", overridden.base],
      ["Requirements", restricted.base],
      ["Bound", bounded.base],
    ]),
  );
  assert.deepEqual([...scores.values()], Array(3).fill(overridden.scores[0]));
});

Deno.test("a claim for an earlier touch uses the current score and credits the earlier time", () => {
  const clock = Date.now;
  const now = new Date(2026, 11, 21, 16).getTime();
  const at = now - 2 * 3600000;
  Date.now = () => now;
  try {
    const data = withPriorities();
    data.notes[0].recurring = true;
    data.notes[0].touches = [now - 17.5 * 3600000];
    data.states[0].state.baseline_mean = .5;
    data.info.scoreEntropy = .7;
    const index = indexLibrary(data);
    const current = itemScore(index, index.notes.get(1), now);
    const earlier = itemScore(index, index.notes.get(1), at);
    assert.ok(current > 1 && earlier < 1);
    const saved = touchAndClaim(index, 1, { bounty: .5 }, at);
    const event = saved.data.touches.at(-1);
    assert.equal(event.at, at);
    assert.equal(event.claimedAt, now);
    assert.equal(event.score, current);
    assert.deepEqual(scoreHistory(saved.data.touches, now).recent, [{
      touch: event,
      score: current * .5,
    }]);
  } finally {
    Date.now = clock;
  }
});

Deno.test("a touch saves the unrounded Score from before the recurring Priority changes", () => {
  const data = withPriorities();
  data.notes[0].recurring = true;
  data.states[0].state.baseline_mean = .5;
  data.info.scoreEntropy = .7;
  const index = indexLibrary(data);
  const before = offer(prepare(index), preset, filters(), [1, 2]).scores[0];
  assert.ok(before > 1);
  const touched = touch(index, 1);
  assert.deepEqual(
    offer(prepare(touched), preset, filters(), [1, 2]).items.map((item) => item.note.id),
    [2],
  );
  const settled = claimTouch(touched, touched.data.touches.at(-1).id, { bounty: 1 });
  assert.ok(offer(prepare(settled), preset, filters(), [1, 2]).scores[0] < 1);
  assert.equal(touched.data.touches.at(-1).score, before);
  assert.equal(touched.data.touches[0].score, undefined);
});

Deno.test("Claim and Lockout distinguish months, minutes and seconds by case", () => {
  assert.equal(duration("2m"), 60 * 86400000);
  assert.equal(duration("2M"), 120000);
  assert.equal(duration("2S"), 2000);
  assert.equal(duration(" .5S "), 500);
  for (const invalid of ["2s", "2n", "0M", "1ms"]) assert.throws(() => duration(invalid));
});

Deno.test("only a new lockout sets a timestamp, including after expiry or early release", () => {
  const clock = Date.now;
  let now = clock();
  Date.now = () => now;
  try {
    const card = { kind: "note", id: 1 };
    const first = lock(configured(), { ...card, until: now + 1000 });
    assert.equal(first.data.info.lockouts[0].setAt, now);
    now += 1000;
    const second = lock(first, { ...card, until: now + 2000 });
    assert.deepEqual(second.data.info.lockouts, [{ ...card, setAt: now, until: now + 2000 }]);
    const unlocked = lock(second, { ...card, until: 0 });
    now += 500;
    const third = lock(unlocked, { ...card, until: now + 1000 });
    assert.deepEqual(third.data.info.lockouts, [{ ...card, setAt: now, until: now + 1000 }]);
    const data = structuredClone(third.data);
    for (const invalid of ["yesterday", now + 1000, -1]) {
      data.info.lockouts[0].setAt = invalid;
      assert.throws(() => readBackup(JSON.stringify(data)), /Invalid/);
    }
  } finally {
    Date.now = clock;
  }
});

Deno.test("edits and scoped lockouts control eligibility without losing original fields", () => {
  const initial = configured();
  const now = Date.now();
  let i = addFolder(initial, initial.folders.get(1), "Area");
  const folder = i.data.folders.at(-1);
  i = editFolder(i, folder, { ...edit, name: "New folder details", parentId: 1 });
  assert.equal(i.folders.get(folder.id).metadata.title, "New folder details");
  assert.equal(i.tree.byId.get(folder.id).name, "New folder details");
  assert.equal(i.folders.get(folder.id).name, "xado::New folder details");
  i = editCard(i, 1, { ...edit, folder: folder.id, tags: ["tools", "tools"] });
  assert.ok(
    distribution(prepare(i, now), preset, filters()).leaves.some((e) => e.item.note.id === 1),
  );
  assert.deepEqual(i.notes.get(1).tags, ["tools"]);
  assert.equal(i.tree.byId.get(folder.id).total, 1);
  assert.equal(initial.notes.get(1).schedules[0].folderId, 2);
  assert.throws(() => editFolder(i, folder, { ...edit, name: "", parentId: 1 }), /name/);
  i = editCard(i, 1, edit);
  const until = now + duration("1.5h");
  assert.equal(until - now, 5400000);
  assert.throws(() => duration("-1m"));
  i = lock(i, { kind: "note", id: 1, until });
  i = lock(i, { kind: "folder", id: 2, until });
  const count = (i, at) => distribution(prepare(i, at), preset, filters()).leaves.length;
  assert.equal(count(i, now), 0);
  assert.equal(count(i, until), 2);
  i = lock(i, { kind: "note", id: 1, until: 0 });
  assert.equal(count(i, now), 1);
  i = lock(i, { kind: "folder", id: 1, until });
  assert.equal(count(i, now), 0);
});

Deno.test("Live cards leave Rate and Contract before fitting and return after a claim", () => {
  const rate = (index, event) => runFit({ input: problem(index, event), exclude: [], ask: true });
  const initial = configured(2);
  const event = answer(initial, rate(initial).question, "first");
  const rated = applyFit(initial, rate(initial, event), event);
  const live = touch(rated, 1);
  const result = rate(live);
  assert.equal(result.count, 1);
  assert.deepEqual(result.summaries, []);
  assert.equal(result.question, null);
  assert.deepEqual(result.fits.map((fit) => fit.id), [2]);
  const updated = applyFit(live, result);
  assert.deepEqual(updated.data.comparisons, [event]);
  assert.deepEqual(updated.fits.get(1), rated.fits.get(1));
  const draw = offer(prepare(updated), preset, filters(), [1, 2]);
  assert.deepEqual(draw.items.map((item) => item.note.id), [2]);
  assert.equal(draw.base.beta, 0);
  assert.deepEqual(draw.scores, [1]);
  const allLive = touch(updated, 2);
  assert.deepEqual(offer(prepare(allLive), preset, filters()).items, []);
  assert.equal(itemScore(allLive, allLive.notes.get(1)), 1);
  const touched = claimTouch(updated, updated.pendingClaims.get(1)[0].id, { bounty: 1 });
  assert.ok(rate(touched).question);
  assert.equal(offer(prepare(touched), preset, filters()).items.length, 2);
});

Deno.test("temporarily locked cards without a prior fit keep their history out of new pairs", () => {
  const data = fixture();
  const now = Date.now();
  const pair = { first: { nid: 1, days: null }, second: { nid: 2, days: 1 } };
  data.comparisons = [answer(indexLibrary(data), pair, "draw", now)];
  data.info.lockouts = [{ kind: "note", id: 2, until: now + 8 * 86400000 }];
  const input = problem(indexLibrary(data), undefined, now);
  assert.equal(input.players.find((p) => p.nid === 2).tournament, "");
  const result = runFit({ input, exclude: [], ask: true });
  assert.equal(result.count, 1);
  assert.equal(result.question, null);
});

Deno.test("Rate, Contract and Score wait for the exact same lockout expiry", () => {
  const now = Date.now(), until = now + 60000;
  const initial = configured(2);
  const rate = (index, at, extra) =>
    runFit({
      input: problem(index, extra, at),
      requiredNid: 1,
      exclude: [],
      ask: true,
    });
  const entry = answer(initial, rate(initial, now).question, "first", now);
  const rated = applyFit(initial, rate(initial, now, entry), entry);
  const index = lock(rated, { kind: "note", id: 1, until });
  assert.equal(nextUnlockAt(index, now), until);
  assert.equal(nextUnlockAt(index, until), Infinity);
  const before = rate(index, until - 1);
  assert.equal(before.count, 1);
  assert.equal(before.question, null);
  assert.deepEqual(before.summaries, []);
  assert.ok(rate(index, until).question);
  const offerAt = (t) => offer(prepare(index, t), preset, filters(), [1, 2]);
  const draw = offerAt(until - 1);
  assert.deepEqual(draw.items.map((item) => item.note.id), [2]);
  assert.deepEqual(draw.scores, [1]);
  assert.equal(draw.base.beta, 0);
  assert.equal(offerAt(until).items.length, 2);
  assert.equal(rate(awaiting(index, 1), until).question, null);
});

Deno.test("comparison half-life uses elapsed time independently of the touch ages and preserves history", () => {
  const index = configured();
  const now = Date.parse("2026-12-15T12:30:00+01:00");
  const question = { first: { nid: 1, days: 7 }, second: { nid: 2, days: 30 } };
  const atAge = (days) => answer(index, question, "first", now - days * 86400000);
  const comparisons = [atAge(50), atAge(100), atAge(25), atAge(-1), {
    ...atAge(3),
    archived: true,
  }];
  const before = structuredClone(comparisons);
  const initial = indexLibrary({ ...index.data, comparisons });
  assert.equal(comparisonHalfLifeDays(initial), 50);
  const { answers } = problem(initial, atAge(0), now);
  assert.deepEqual(answers.map((a) => a.weight), [.5, .25, 2 ** -.5, 1, 1]);
  assert.ok(answers.every((a) => a.ageA === 7 && a.ageB === 30));
  assert.equal(problem(initial, undefined, now + 50 * 86400000).answers[0].weight, .25);
  const changed = indexLibrary({
    ...initial.data,
    info: { ...initial.data.info, comparisonHalfLifeDays: 12.5 },
  });
  const custom = problem(changed, undefined, now);
  assert.equal(custom.answers[0].weight, 1 / 16);
  assert.deepEqual(changed.data.comparisons, before);
});

Deno.test("a recent result outweighs an opposite result from one half-life ago in the worker", async () => {
  const i = configured();
  const now = Date.now();
  const q = { first: { nid: 1, days: null }, second: { nid: 2, days: null } };
  const old = answer(i, q, "second", now - 50 * 86400000);
  const index = indexLibrary({ ...i.data, comparisons: [old] });
  const fresh = answer(index, q, "first", now);
  const input = problem(index, fresh, now);
  const result = await fit({ input, ask: false, exclude: [] });
  const first = result.fits.find((f) => f.id === 1);
  assert.ok(first.state.baseline_mean > 0);
  assert.equal(result.count, 2);
  assert.equal(first.state.last_rated, fresh.timestamp.slice(0, 10));
  assert.ok(result.gradient < 1e-5);
});

Deno.test("each within-tournament answer refits scores and uncertainty in the offline worker", async () => {
  const index = configured();
  const request = { input: problem(index), exclude: [], ask: true };
  const first = await fit(request);
  const q = first.question;
  assert.equal(q.tournament, "xado");
  close(q.probabilities.reduce((s, v) => s + v), 1);
  assert.ok(q.gain > 0);
  assert.equal(answer(index, q, "draw").outcome, "draw");
  const event = answer(index, q, "first");
  assert.equal(event.outcome, "first");
  assert.equal(event.id, [event.at, q.first.nid, q.second.nid].join("/"));
  assert.deepEqual(Object.keys(event).sort(), [
    "archived",
    "at",
    "first",
    "id",
    "outcome",
    "second",
    "timestamp",
  ]);
  const result = await fit({
    ...request,
    input: problem(index, event),
    exclude: [q.key],
    previous: q,
  });
  assert.equal(result.question, null);
  assert.equal(result.updated.key, q.key);
  assert.ok(result.updated.fitted[0] > q.fitted[0]);
  assert.equal(result.count, 1);
  assert.ok(result.gradient < 1e-5);
  const changed = applyFit(index, result, event);
  const winner = q.first.nid;
  const loser = q.second.nid;
  const a = estimate(changed.fits.get(winner), 0), b = estimate(changed.fits.get(loser), 0);
  close(a.mean, -b.mean);
  assert.ok(a.mean > 0 && a.sigma > 0);
  assert.ok(a.sigma < estimate(first.fits.find((f) => f.id === winner), 0).sigma);
  assert.equal(index.comparisons.size, 0);
  assert.equal(changed.comparisons.size, 1);
  assert.equal(answer(index, q, "second").outcome, "second");
});

Deno.test("recurring fits share shape while learning individual totals and centring baselines", () => {
  const players = [1, 2, 3].map((nid) => ({
    nid,
    initial: [],
    recurring: true,
    tournament: "A",
    folder: "B",
    shared: "A",
  }));
  const answers = [1, 7, 30, 365].map((days) => ({
    a: 1,
    b: 2,
    ageA: days,
    ageB: days,
    outcome: "first",
    weight: 1,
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
  const index = configured(3);
  index.data.info.scoreEntropy = .75;
  index.data.info.comparisonHalfLifeDays = 37.5;
  const ask = runFit({ input: problem(index), ask: true, exclude: [] });
  const event = answer(
    index,
    ask.question,
    ask.question.first.nid === 1 ? "first" : "second",
  );
  const result = runFit({ input: problem(index, event), ask: false, exclude: [] });
  let next = applyFit(index, result, event);
  const draw = offer(prepare(next), preset, filters(), [1, 2]);
  const savedScore = draw.scores[0];
  assert.ok(savedScore > 1);
  const touchNote = "Completed first round\nNext step → review";
  const earlier = Date.now() - 3600000;
  next = touchAndClaim(next, 1, { noBounty: true, note: "Earlier visit" }, earlier);
  next = touch(next, 1, touchNote);
  const at = next.data.touches.at(-1).at;
  next = lock(next, { kind: "note", id: 2, until: Date.now() + 60000 });
  next = deleteCard(next, 1);
  assert.equal(next.notes.has(1), false);
  assert.equal(next.touches.get("1/" + at).title, "Same");
  const input = problem(next);
  assert.equal(input.answers.length, 1);
  assert.equal(input.players.find((p) => p.nid === 1).tournament, "");
  assert.equal(runFit({ input, ask: true, exclude: [] }).question, null);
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
    assert.equal(phone.library.touches.get("1/" + at).score, savedScore);
    assert.equal(phone.library.touches.get("1/" + at).note, touchNote);
    const backdated = phone.library.touches.get("1/" + earlier);
    assert.equal(backdated.claimNote, "Earlier visit");
    assert.ok(!("score" in backdated));
    assert.equal(baselineEntropy(phone.library), .75);
    assert.equal(contractOptions(phone.library), 3);
    assert.equal(comparisonHalfLifeDays(phone.library), 37.5);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("deleting a branch keeps comparisons, warns about settings and removes only its lockouts", () => {
  let index = configured();
  index = ensureFolder(index, index.folders.get(2));
  index = addFolder(index, index.folders.get(2), "Inside");
  const nested = index.data.folders.at(-1);
  const { question } = runFit({ input: problem(index), ask: true, exclude: [] });
  const event = answer(index, question, "first");
  const until = Date.now() + 60000;
  const keep = { kind: "folder", id: 1, until };
  const bounded = (label, nid) => ({ ...preset, label, bounds: [{ op: "<=", nid }] });
  const before = indexLibrary({
    ...index.data,
    comparisons: [event],
    info: {
      ...index.data.info,
      settings: {
        ...settings,
        rules: [{ ...rule, folders: [nested.name] }],
        presets: [bounded("Card", 1), bounded("Folder", nested.metadata.id), preset],
      },
      lockouts: [keep, { kind: "note", id: 1, until }, { kind: "folder", id: nested.id, until }],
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
  const result = runFit({ input: problem(after), ask: true, exclude: [] });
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
  const { question } = runFit({ input: problem(initial), exclude: [], ask: true });
  const entry = answer(initial, question, "draw");
  const { data } = touch(initial, 1);
  const loaded = readBackup(JSON.stringify({ ...data, comparisons: [entry] }));
  assert.deepEqual(loaded.data.info.settings, data.info.settings);
  assert.deepEqual(loaded.data.touches, data.touches);
  assert.deepEqual(loaded.data.comparisons, [entry]);
  loaded.data.info.model = { loss: "invalid", count: 1, at: Date.now(), draw: 0 };
  assert.throws(() => readBackup(JSON.stringify(loaded.data)), /Invalid/);
});
