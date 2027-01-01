import assert from "node:assert/strict";
import { migrateLive, upgradeCopy } from "../dist/live-upgrade.js";
import { indexLibrary, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import {
  changeTouch,
  claimTouch,
  editCard,
  ensureFolder,
  touch,
  touchAndClaim,
} from "../dist/editor.js";
import { defaultPresets, inactiveUntil, offer, prepare } from "../dist/contract.js";
import { ratingPool } from "../dist/competitions.js";
import { earnedScore } from "../dist/history.js";
import { syncOnce } from "../dist/sync.js";
import { addPending, fixture, withPriorities } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

const now = Date.parse("2026-12-30T10:00:00Z");
const secret = "f0".repeat(24);
const start = { secret, revision: 0, pending: true, checked: 0 };

function legacy() {
  const data = fixture();
  for (const note of data.notes) note.live = true;
  // A real outstanding claim and a manually marked Live card with no fit.
  const first = addPending(data, 1, now - 5000);
  first.note = "Keep me";
  first.score = 3.25;
  data.info.lockouts = [{ kind: "note", id: 2, until: now + 10000 }];
  return indexLibrary(data);
}

Deno.test("Live conversion reuses pending touches, keeps lockouts and assigns 1 only as a fallback", () => {
  const index = legacy(), original = structuredClone(index.data);
  const next = migrateLive(index, now);
  assert.deepEqual(index.data, original);
  assert.equal(next.data.info, index.data.info);
  assert.equal(next.data.states, index.data.states);
  assert.equal(next.touches.size, index.touches.size + 1);
  assert.equal(next.pendingClaims.size, 2);
  assert.deepEqual(next.pendingClaims.get(1), [original.touches.at(-1)]);
  assert.deepEqual(next.notes.get(1).touches, index.notes.get(1).touches);
  assert.deepEqual(next.notes.get(2).touches, [now]);
  const [fresh] = next.pendingClaims.get(2);
  assert.equal(fresh.at, now);
  assert.equal(fresh.bounty, null);
  assert.equal(fresh.score, 1);
  assert.equal(earnedScore(fresh), undefined);
  assert.ok(next.data.notes.every((note) => !("live" in note)));
  assert.equal(migrateLive(next, now + 1000), next);
  const reopened = readBackup(JSON.stringify(next.data));
  assert.equal(migrateLive(reopened), reopened);
  const claimed = claimTouch(reopened, fresh.id, { bounty: .5 });
  assert.equal(earnedScore(claimed.touches.get(fresh.id)), .5);
  assert.equal(inactiveUntil(claimed, claimed.notes.get(2)), now + 10000);
  assert.equal(migrateLive(claimed), claimed);
  assert.throws(() => touch(claimed, 2), /Priority is missing/);
});

Deno.test("pending and completed history determines Live after edits, deletion and backup", () => {
  const data = withPriorities();
  const first = addPending(data, 1, now - 5000);
  const second = addPending(data, 1, now - 1000);
  data.notes[0].live = false;
  const index = migrateLive(indexLibrary(data));
  assert.equal(index.touches.size, data.touches.length);
  const paid = claimTouch(index, second.id, { bounty: 0 });
  assert.equal(paid.pendingClaims.get(1).length, 1);
  assert.throws(() => touch(paid, 1), /Claim the existing/);
  assert.throws(() => touchAndClaim(paid, 1, { bounty: 1 }, now - 100000), /Claim the existing/);
  const moved = changeTouch(paid, first, { at: now - 20 * 86400000 });
  const [corrected] = moved.pendingClaims.get(1);
  assert.equal(earnedScore(corrected), undefined);
  const deleted = changeTouch(moved, corrected, { delete: true });
  assert.equal(deleted.pendingClaims.size, 0);
  assert.ok(ratingPool(deleted).has(1));
  const skipped = claimTouch(moved, corrected.id, { noBounty: true });
  assert.equal(skipped.pendingClaims.size, 0);
  assert.equal(earnedScore(skipped.touches.get(corrected.id)), undefined);
  assert.equal(readBackup(JSON.stringify(skipped.data)).pendingClaims.size, 0);
});

Deno.test("a touched branch pauses its entries until claimed and leaves other branches active", () => {
  const data = fixture();
  data.notes[1].schedules[0].folderId = 1;
  data.folders[1].parameters.branch = "recursive";
  const initial = indexLibrary(data);
  const index = indexLibrary(withPriorities(ensureFolder(initial, initial.folders.get(2)).data));
  const live = touch(index, index.folders.get(2));
  const event = live.data.touches.at(-1);
  const choices = (i) =>
    offer(prepare(i), defaultPresets[0], { overrides: new Map(), laptop: false }).base.leaves.map(
      (e) => e.item.note.id,
    );
  assert.deepEqual([...live.pendingClaims.keys()], [event.nid]);
  assert.deepEqual(choices(live), [2]);
  assert.deepEqual([...ratingPool(live)], [2]);
  assert.equal(inactiveUntil(live, live.notes.get(1)), Infinity);
  assert.throws(() => touch(live, event.nid), /Claim the existing/);
  const claimed = claimTouch(live, event.id, { bounty: .5 });
  assert.deepEqual(choices(claimed).sort(), [1, 2]);
  assert.ok(ratingPool(claimed).has(event.nid));
});

Deno.test("two clean devices converting offline keep one set of touches even on simultaneous uploads", async () => {
  using host = await server(secret);
  const sent = await syncOnce(legacy(), start, undefined, host.fetch);
  const library = sent.library;
  const old = globalThis.indexedDB;
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const local = await writeLocal(db, await loadLocal(db), library, sent.link);
    const first = upgradeCopy(local.library, local.link, now - 1000);
    await writeLocal(db, local, first.library, first.link);
    db.close();
    const reopened = await openLibrary();
    const mac = await loadLocal(reopened);
    reopened.close();
    assert.equal(mac.link.liveUpgrade, true);
    assert.equal(mac.link.pending, false);
    assert.equal(migrateLive(mac.library), mac.library);
    const phone = upgradeCopy(library, sent.link, now);
    assert.notEqual(
      phone.library.pendingClaims.get(2)[0].id,
      mac.library.pendingClaims.get(2)[0].id,
    );
    let winner;
    const race = async (path, options) => {
      if (options.method === "PUT") {
        winner = await syncOnce(mac.library, mac.link, undefined, host.fetch);
      }
      return host.fetch(path, options);
    };
    const result = await syncOnce(phone.library, phone.link, undefined, race);
    assert.equal(winner.link.revision, 2);
    assert.equal(result.link.revision, 2);
    assert.equal(result.link.liveUpgrade, undefined);
    assert.deepEqual(result.library.data, winner.library.data);
    assert.equal(result.library.touches.size, library.touches.size + 1);
    const paid = claimTouch(result.library, result.library.pendingClaims.get(2)[0].id, {
      bounty: 1,
    });
    await syncOnce(paid, { ...result.link, pending: true }, undefined, host.fetch);
    const updated = await syncOnce(mac.library, winner.link, undefined, host.fetch);
    assert.equal(updated.library.pendingClaims.has(2), false);
    assert.equal(updated.library.touches.size, library.touches.size + 1);
    const stale = await syncOnce(phone.library, phone.link, undefined, host.fetch);
    assert.deepEqual(stale.library.data, updated.library.data);
    const edited = editCard(phone.library, 1, { title: "Offline edit" });
    const conflict = await syncOnce(
      edited,
      { ...phone.link, pending: true },
      undefined,
      host.fetch,
    );
    assert.equal(conflict.conflict.revision, 3);
  } finally {
    globalThis.indexedDB = old;
  }
});
