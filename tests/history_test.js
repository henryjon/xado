import assert from "node:assert/strict";
import {
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  updateParameters,
  writeLocal,
} from "../dist/storage.js";
import { activityPage, selectEvents } from "../dist/activity.js";
import { deleteComparison, refit } from "../dist/actions.js";
import { changeTouch, claimTouch, touch, touchAndClaim } from "../dist/editor.js";
import { bountyOf, earnedScore, needsClaim } from "../dist/history.js";
import { cardGapHistory, gapsAt } from "../dist/gaps.js";
import { scoreHistory, todayScoreLabel } from "../dist/statistics.js";
import { syncOnce } from "../dist/sync.js";
import { database } from "./indexed_db.js";
import { fixture } from "./fixture.js";
import { server } from "./server.js";

function exampleBackup() {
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
  const data = fixture();
  data.notes[0].touches.unshift(at);
  return {
    ...data,
    touches: [
      { id: "1/86400000", nid: 1, title: "Before rename", at: 86400000, source: "Review" },
      {
        id: "1/" + at,
        nid: 1,
        title: "Current touch",
        at,
        source: "Pythonista",
      },
      { id: "44/" + at, nid: 44, title: "Missing", at, source: "Pythonista" },
    ],
    comparisons: [
      comparison("Priority", 44, false),
      comparison("Priority", 45, false),
      comparison("Retired", 45, true),
    ],
  };
}

Deno.test("opening a library preserves the touch log independently of reviews and timestamps", () => {
  const data = fixture();
  data.notes[0].schedules[0].reviews = [{ id: 86400000 }];
  data.notes[1].touches = [12345];
  const base = indexLibrary(data);
  assert.equal(base.touches.size, 1);
  assert.equal(base.touches.get("1/86400000").source, "Library");
  assert.deepEqual(base.notes.get(2).touches, [12345]);
});

Deno.test("the claim cutoff uses Vienna midnight even for earlier versions of the app", () => {
  const start = Date.parse("2026-12-19T00:00:00+01:00");
  const data = fixture();
  const scored = (at) => ({ ...data.touches[0], at, id: "1/" + at, score: 2 });
  const old = scored(start - 1), pending = scored(start);
  const unscored = { ...pending, score: undefined, at: start + 1, id: "1/" + (start + 1) };
  data.touches = [unscored, pending, old];
  const index = readBackup(JSON.stringify(data));
  assert.deepEqual(index.data.touches.filter(needsClaim), [pending]);
  assert.equal(earnedScore(unscored), undefined);
  assert.equal(earnedScore(pending), undefined);
  assert.equal(bountyOf(old), 1);
  assert.equal(earnedScore(old), 2);
  assert.deepEqual(scoreHistory(data.touches, start + 2, "2d").recent, [{ touch: old, score: 2 }]);
  for (const t of [unscored, old]) {
    assert.throws(() => claimTouch(index, t.id, { bounty: 1 }), /not waiting/);
  }
  const zero = claimTouch(index, pending.id, { bounty: 0 });
  assert.ok(!zero.data.touches.some(needsClaim));
  assert.equal(earnedScore(zero.touches.get(pending.id)), 0);
  assert.throws(() => claimTouch(zero, pending.id, { bounty: 1 }), /not waiting/);
  assert.throws(() => claimTouch(index, "missing", { bounty: 1 }), /no longer exists/);
  for (const bounty of [-.01, 1.01, NaN, Infinity, "1", null]) {
    assert.throws(() => claimTouch(index, pending.id, { bounty }), /between 0 and 1/);
  }
  for (
    const bad of [
      { bounty: -.1, claimedAt: start },
      { bounty: 1.01, claimedAt: start },
      { bounty: 1 },
      { bounty: null, claimedAt: start },
      { claimNote: "No claim" },
      { bounty: .2, claimedAt: 0 },
      { bounty: 0, claimedAt: start, claimNote: 1 },
      { score: undefined, bounty: 1, claimedAt: start },
    ]
  ) {
    assert.throws(() => readBackup(JSON.stringify({ ...data, touches: [{ ...pending, ...bad }] })));
  }
});

Deno.test("No bounty closes a pending touch with no score and keeps both notes after restore", () => {
  const pending = touch(indexLibrary(fixture()), 1, "Planned");
  const { id } = pending.data.touches.at(-1);
  const closed = claimTouch(pending, id, { noBounty: true, note: "Cancelled" });
  const restored = readBackup(JSON.stringify(closed.data));
  const event = restored.touches.get(id);
  assert.ok(!("bounty" in event) && !("score" in event));
  assert.equal(earnedScore(event), undefined);
  assert.equal(needsClaim(event), false);
  assert.ok(event.claimedAt >= event.at);
  assert.equal(event.note, "Planned");
  assert.equal(event.claimNote, "Cancelled");
  assert.deepEqual(restored.notes.get(1).touches, pending.notes.get(1).touches);
  assert.throws(() => claimTouch(restored, id, { bounty: 1 }), /not waiting/);
});

Deno.test("claiming credits the original touch day and survives restart, backup and sync", async () => {
  const original = globalThis.indexedDB, clock = Date.now;
  const monday = new Date(2026, 11, 21, 12).getTime(), tuesday = monday + 86400000;
  globalThis.indexedDB = database();
  try {
    Date.now = () => monday;
    const pending = touch(indexLibrary(fixture()), 1, "Plan");
    const event = pending.data.touches.at(-1);
    assert.equal(event.bounty, null);
    assert.equal(event.claimedAt, undefined);
    assert.equal(todayScoreLabel(pending.data.touches, monday), "0.0000");
    assert.deepEqual(scoreHistory(pending.data.touches, monday).recent, []);
    const db = await openLibrary();
    const local = await writeLocal(db, await loadLocal(db), pending, null);
    const secret = "1c".repeat(24);
    using host = await server(secret);
    const start = { secret, revision: 0, pending: true, checked: 0 };
    const mac = await syncOnce(pending, start, undefined, host.fetch);
    const phone = await syncOnce(null, { ...start, pending: false }, undefined, host.fetch);
    assert.ok(needsClaim(phone.library.touches.get(event.id)));
    Date.now = () => tuesday;
    const claimed = claimTouch(phone.library, event.id, { bounty: .375, note: "  Result  " });
    const saved = claimed.touches.get(event.id);
    assert.deepEqual(saved, { ...event, bounty: .375, claimedAt: tuesday, claimNote: "Result" });
    assert.ok(needsClaim(event));
    assert.equal(claimed.data.notes, phone.library.data.notes);
    assert.deepEqual(selectEvents(claimed, "#touches/1", "result", true, "", ""), [saved]);
    await syncOnce(claimed, { ...phone.link, pending: true }, undefined, host.fetch);
    const received = await syncOnce(pending, mac.link, undefined, host.fetch);
    await writeLocal(db, local, received.library, received.link);
    db.close();
    const reopened = await openLibrary();
    const { library } = await loadLocal(reopened);
    reopened.close();
    assert.deepEqual(library.data, claimed.data);
    assert.deepEqual(readBackup(JSON.stringify(library.data)).data, claimed.data);
    const earned = event.score * .375;
    assert.equal(todayScoreLabel(library.data.touches, tuesday), "0.0000");
    const stats = scoreHistory(library.data.touches, tuesday, "2d");
    assert.deepEqual(stats.days.slice(-2).map((d) => d.score), [earned, 0]);
    assert.deepEqual(stats.recent, [{ touch: saved, score: earned }]);
    const moved = changeTouch(library, saved, { at: monday + 1 });
    const corrected = moved.touches.get("1/" + (monday + 1));
    assert.equal(corrected.claimedAt, tuesday);
    assert.equal(earnedScore(corrected), earned);
    const removed = changeTouch(moved, corrected, { delete: true });
    assert.deepEqual(scoreHistory(removed.data.touches, tuesday, "2d").recent, []);
    const immediate = touchAndClaim(library, 1, { bounty: 1 });
    assert.equal(immediate.touches.size, library.touches.size + 1);
    assert.equal(immediate.touches.get(event.id), library.touches.get(event.id));
    assert.equal(immediate.data.touches.at(-1).claimedAt, tuesday);
    assert.equal(earnedScore(immediate.data.touches.at(-1)), immediate.data.touches.at(-1).score);
  } finally {
    Date.now = clock;
    globalThis.indexedDB = original;
  }
});

Deno.test("item touches combine exact note timestamps and logged events once, newest first", () => {
  const data = exampleBackup();
  data.notes[0].touches = [86400000, 12345, 12345];
  data.touches.push({ ...data.touches[0], id: "11/86400000", nid: 11, title: "Same" });
  const original = structuredClone(data);
  const index = indexLibrary(data);
  const touches = selectEvents(index, "#touches/1", "", true, "", "");
  assert.deepEqual(touches.map((t) => t.at), [data.touches[1].at, 86400000, 12345]);
  assert.deepEqual(touches.map((t) => t.source), ["Pythonista", "Review", "Library"]);
  assert.deepEqual(selectEvents(index, "#touches/1", "before", false, "", ""), [data.touches[0]]);
  assert.deepEqual(selectEvents(index, "#touches/2", "", true, "", ""), []);
  assert.equal(selectEvents(index, "#touches", "", true, "", "").length, 4);
  assert.deepEqual(index.data, original);
});

Deno.test("touch corrections handle times saved on the card, in the log or both", () => {
  const data = exampleBackup();
  const [both, logged] = data.touches;
  const onlyOnCard = { nid: 1, at: 12345 };
  data.notes[0].touches = [both.at, both.at, onlyOnCard.at];
  data.notes[0].live = true;
  const before = structuredClone(data);
  const index = indexLibrary(data);
  for (const at of [0, NaN, Date.now() + 86400000, logged.at, onlyOnCard.at]) {
    assert.throws(() => changeTouch(index, both, { at }));
  }
  assert.throws(() => touchAndClaim(index, 1, { noBounty: true }, onlyOnCard.at), /already/);
  assert.equal(changeTouch(index, both, { at: both.at }), index);
  const times = (i) => selectEvents(i, "#touches/1", "", true, "", "").map((t) => t.at);
  const first = changeTouch(index, onlyOnCard, { at: 1234 });
  assert.equal(first.data.touches, index.data.touches);
  assert.deepEqual(times(first), [logged.at, both.at, 1234]);
  const second = changeTouch(first, logged, { at: 2345 });
  assert.deepEqual(times(second), [both.at, 2345, 1234]);
  assert.deepEqual(second.notes.get(1).touches, times(second));
  assert.ok(!("score" in second.touches.get("1/2345")));
  const third = changeTouch(second, both, { delete: true });
  assert.deepEqual(times(third), [2345, 1234]);
  assert.throws(() => changeTouch(third, both, { delete: true }), /no longer/);
  const fourth = changeTouch(third, { nid: 1, at: 1234 }, { delete: true });
  assert.deepEqual(times(fourth), [2345]);
  assert.equal(fourth.notes.get(1).live, true);
  assert.equal(fourth.notes.get(2), index.notes.get(2));
  assert.equal(fourth.data.comparisons, data.comparisons);
  assert.deepEqual(data, before);
});

Deno.test("moving and deleting a scored touch updates gaps and charts across restart and sync", async () => {
  const now = new Date(2025, 6, 12, 12).getTime(), day = 86400000;
  const data = fixture();
  data.notes[0].recurring = true;
  const at = now - 12345, earlier = now - 2 * day;
  const event = {
    nid: 1,
    at,
    id: "1/" + at,
    source: "Xado",
    title: "Original",
    note: "Keep me",
    score: 2.5,
  };
  data.touches = [event];
  data.notes[0].touches = [at, earlier];
  const base = indexLibrary(data);
  const secret = "1a".repeat(24);
  using host = await server(secret);
  const start = { secret, revision: 0, pending: true, checked: 0 };
  let phone = await syncOnce(base, start, undefined, host.fetch);
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    let local = await writeLocal(db, await loadLocal(db), base, phone.link);
    db.close();
    const roundTrip = async (next) => {
      const db = await openLibrary();
      await writeLocal(db, local, next, { ...phone.link, pending: true });
      db.close();
      const reopened = await openLibrary();
      local = await loadLocal(reopened);
      reopened.close();
      assert.deepEqual(local.library.data, next.data);
      await syncOnce(local.library, local.link, undefined, host.fetch);
      phone = await syncOnce(phone.library, phone.link, undefined, host.fetch);
      assert.deepEqual(phone.library.data, next.data);
      return phone.library;
    };
    const moved = now - day;
    const updated = await roundTrip(changeTouch(base, event, { at: moved }));
    const corrected = updated.touches.get("1/" + moved);
    assert.deepEqual(corrected, { ...event, id: "1/" + moved, at: moved });
    assert.ok(!updated.touches.has(event.id));
    const stats = gapsAt(cardGapHistory(updated, updated.notes.get(1)), now);
    assert.equal(stats.last, moved);
    assert.equal(stats.gap, day);
    assert.ok(stats.avgGap > day && stats.avgGap < 2 * day);
    assert.ok(stats.stdGap > 0 && stats.zScore < 0);
    const chart = scoreHistory(updated.data.touches, now, "2d");
    assert.deepEqual(chart.days.slice(-2).map((d) => d.score), [2.5, 0]);
    assert.deepEqual(chart.recent, [{ touch: corrected, score: 2.5 }]);
    const deleted = await roundTrip(changeTouch(updated, corrected, { delete: true }));
    assert.equal(deleted.touches.size, 0);
    assert.deepEqual(deleted.notes.get(1).touches, [earlier]);
    assert.deepEqual(gapsAt(cardGapHistory(deleted, deleted.notes.get(1)), now), {
      last: earlier,
      avgGap: 4 * day,
      stdGap: undefined,
      gap: 2 * day,
      zScore: undefined,
    });
    assert.deepEqual(scoreHistory(deleted.data.touches, now), scoreHistory([], now));
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("item comparisons match either side by exact ID, including archived draws", () => {
  const data = exampleBackup();
  const [first, other, archived] = data.comparisons;
  const at = first.at + 1;
  const second = {
    ...first,
    id: "Frog/" + at + "/2/1",
    at,
    timestamp: new Date(at).toISOString(),
    field: "Frog",
    first: { nid: 2, title: "Same", days: null },
    second: { nid: 1, title: "Same", days: 3 },
  };
  const unrelated = {
    ...second,
    id: "Frog/" + at + "/2/11",
    second: { ...second.second, nid: 11 },
  };
  data.comparisons.push(second, unrelated);
  const index = indexLibrary(data);
  const select = (query = "", field = "", scope = "") =>
    selectEvents(index, "#comparisons/1", query, true, field, scope);
  assert.deepEqual(select(), [second, archived, other, first]);
  assert.deepEqual(select("no longer", "Priority", "active"), [other, first]);
  assert.deepEqual(select("", "", "archived"), [archived]);
  assert.deepEqual(select("", "Frog"), [second]);
  assert.deepEqual(selectEvents(index, "#comparisons/11", "", true, "", ""), [unrelated]);
  assert.equal(selectEvents(index, "#comparisons", "", true, "", "").length, 5);
  assert.equal(activityPage("#comparisons/1x"), undefined);
  assert.equal(activityPage("#touches/0"), undefined);
});

Deno.test("full backups preserve settings, deleted participants and comparisons in the same second", () => {
  const base = indexLibrary(exampleBackup());
  const edited = updateParameters(base, 2, {
    ...base.folders.get(2).parameters,
    branch: "recursive",
    allRecurring: true,
  });
  const lib = readBackup(JSON.stringify(edited.data));
  assert.deepEqual(lib.data, edited.data);
  assert.equal(lib.touches.size, 3);
  assert.equal(lib.comparisons.size, 3);
  assert.equal(lib.touches.get("1/86400000").title, "Before rename");
  assert.deepEqual(lib.notes.get(1).touches, [lib.data.touches[1].at, 86400000]);
  assert.equal(lib.notes.has(44), false);
  assert.equal(selectEvents(lib, "#touches", "before", true, "", "").length, 1);
  assert.equal(selectEvents(lib, "#touches", "", false, "", "")[0].at, 86400000);
  assert.equal(selectEvents(lib, "#comparisons", "", true, "Priority", "active").length, 2);
  assert.equal(selectEvents(lib, "#comparisons", "45", true, "", "archived")[0].outcome, "draw");
  assert.equal(selectEvents(lib, "#comparisons", "old title", true, "", "").length, 3);
});

Deno.test("restore rejects standalone card and history files, invalid events and duplicates", () => {
  const { touches, comparisons } = exampleBackup();
  assert.throws(() => readBackup(JSON.stringify({ notes: fixture().notes })));
  assert.throws(() => readBackup(JSON.stringify({ touches, comparisons })));
  for (
    const corrupt of [
      (f) => delete f.touches,
      (f) => delete f.comparisons,
      (f) => f.format = "other",
      (f) => f.touches[0].at = -1,
      (f) => f.touches[0].score = -0.01,
      (f) => f.touches[0].score = 0,
      (f) => f.touches[0].score = "0.5",
      (f) => f.touches[0].score = null,
      (f) => f.touches[0].note = 42,
      (f) => f.touches[0].note = null,
      (f) => f.info.scoreEntropy = -1,
      (f) => f.info.scoreEntropy = "4",
      (f) => f.info.ratingPower = .99,
      (f) => f.info.ratingPower = "2",
      (f) => f.info.ratingPower = null,
      (f) => f.info.variancePerCard = -1,
      (f) => f.info.variancePerCard = "20",
      (f) => f.info.variancePerCard = null,
      (f) => f.info.comparisonHalfLifeDays = 0,
      (f) => f.info.comparisonHalfLifeDays = -5,
      (f) => f.info.comparisonHalfLifeDays = "50",
      (f) => f.info.comparisonHalfLifeDays = null,
      (f) => f.touches.push(f.touches[0]),
      (f) => f.comparisons[0].first.days = -1,
      (f) => f.comparisons[0].outcome = "bogus",
      (f) => f.comparisons[0].second.nid = 0,
      (f) => f.comparisons.push(f.comparisons[0]),
      (f) => f.comparisons[0].timestamp = "invalid",
      (f) => f.comparisons[0].archived = null,
      (f) => f.comparisons[0].totalVariance = null,
      (f) => f.comparisons[0].totalVariance = { before: 12 },
      (f) => f.comparisons[0].totalVariance = { before: -1, after: 12 },
      (f) => f.comparisons[0].totalVariance = { before: 5, after: "3" },
      (f) => f.comparisons[0].totalVariance = { before: 5, after: 3, fields: ["Frog"] },
      (f) => f.comparisons[0].totalVariance = { before: 5, after: 3, fields: "Priority" },
    ]
  ) {
    const file = exampleBackup();
    corrupt(file);
    assert.throws(() => readBackup(JSON.stringify(file)));
  }
});

Deno.test("a failed comparison refit leaves the original library intact", async () => {
  const data = exampleBackup();
  data.info.settings = { rules: [], historical: [], presets: [], homes: [] };
  const index = indexLibrary(data);
  const before = structuredClone(index.data);
  const worker = globalThis.Worker;
  try {
    globalThis.Worker = class {
      constructor() {
        throw new Error("Fit failed");
      }
    };
    await assert.rejects(deleteComparison(index, data.comparisons[0].id), /Fit failed/);
    assert.deepEqual(index.data, before);
  } finally {
    globalThis.Worker = worker;
  }
});

Deno.test("deleting by comparison ID refits just that field, survives restart and syncs", async () => {
  const data = exampleBackup();
  data.info.settings = { rules: [], historical: [], presets: [], homes: [] };
  data.info.ratingLockoutWindowDays = .5;
  data.info.variancePerCard = 21.75;
  data.info.ratingPower = 1.75;
  data.info.fields.Frog = {};
  for (const folder of data.folders) folder.parameters.one.Frog = false;
  for (const note of data.notes) note.ratings.Frog = { source: null, atExport: null };
  const base = await refit(indexLibrary(data), ["Priority", "Frog"]);
  const [first, second, archived] = data.comparisons;
  const sent = await deleteComparison(base, archived.id);
  assert.equal(sent.data.info.models, base.data.info.models);
  assert.equal(sent.data.states, base.data.states);
  assert.deepEqual(sent.data.comparisons, [first, second]);
  assert.equal(sent.data.info.models.Priority.count, 2);
  const next = await deleteComparison(sent, second.id);
  assert.equal(next.data.info.models.Priority.count, 1);
  assert.equal(next.data.info.models.Frog, sent.data.info.models.Frog);
  assert.equal(next.fits.get("Frog/1"), sent.fits.get("Frog/1"));
  assert.notEqual(next.fits.get("Priority/1"), sent.fits.get("Priority/1"));
  assert.equal(next.data.touches, base.data.touches);
  assert.deepEqual(next.data.comparisons, [first]);
  assert.deepEqual(base.data.comparisons, [first, second, archived]);
  await assert.rejects(deleteComparison(next, second.id), /no longer exists/);
  const secret = "1b".repeat(24);
  using host = await server(secret);
  const old = await syncOnce(
    base,
    { secret, revision: 0, pending: true, checked: 0 },
    undefined,
    host.fetch,
  );
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const before = await writeLocal(db, await loadLocal(db), base, old.link);
    await writeLocal(db, before, next, { ...old.link, pending: true });
    db.close();
    const reopened = await loadLocal(await openLibrary());
    assert.deepEqual(reopened.library.data, next.data);
    await syncOnce(reopened.library, reopened.link, undefined, host.fetch);
    const phone = await syncOnce(base, old.link, undefined, host.fetch);
    assert.deepEqual(phone.library.data, next.data);
    assert.ok(!("ratingLockoutWindowDays" in phone.library.data.info));
    assert.equal(phone.library.data.info.variancePerCard, 21.75);
    assert.equal(phone.library.data.info.ratingPower, 1.75);
    assert.deepEqual(selectEvents(phone.library, "#comparisons/45", "", true, "", ""), []);
    const empty = await deleteComparison(phone.library, first.id);
    assert.equal(empty.data.info.models.Priority.count, 0);
    assert.equal(empty.comparisons.size, 0);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("history persists through offline restart, encrypted transfer, simultaneous edits and removal", async () => {
  const secret = "b2".repeat(24);
  using host = await server(secret);
  const start = { secret, checked: 0, pending: true, revision: 0 };
  const base = indexLibrary(fixture());
  const old = await syncOnce(base, start, undefined, host.fetch);
  const data = exampleBackup();
  data.comparisons[0].totalVariance = { before: 1357.299961, after: 1318.916761 };
  data.comparisons[1].totalVariance = { before: 20, after: 15, fields: ["Priority"] };
  const library = readBackup(JSON.stringify(data));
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
    assert.deepEqual(
      phone.library.data.comparisons[0].totalVariance,
      data.comparisons[0].totalVariance,
    );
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
