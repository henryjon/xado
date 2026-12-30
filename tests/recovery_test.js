import assert from "node:assert/strict";
import { indexLibrary, loadLocal, openLibrary } from "../dist/storage.js";
import { openSyncedLibrary, syncOnce } from "../dist/sync.js";
import { fixture } from "./fixture.js";
import { database } from "./indexed_db.js";
import { server } from "./server.js";

const secret = "ab".repeat(24);
const link = { secret, revision: 1, pending: false, checked: 1 };
const old = {
  info: [{ id: "sample", profile: "Example", format: "old" }],
  notes: [{ id: 1, title: "Phone only" }],
  sync: [{ id: "current", stamp: "before", link }],
};

async function seed(host, data = fixture()) {
  return await syncOnce(
    indexLibrary(data),
    { ...link, revision: 0, pending: true },
    undefined,
    host.fetch,
  );
}

function unchanged() {
  assert.equal(indexedDB.version, 11);
  assert.deepEqual(indexedDB.rows("notes"), old.notes);
  assert.deepEqual(indexedDB.rows("info"), old.info);
}

Deno.test("a clean phone that missed an upgrade pulls a verified copy, then opens offline", async () => {
  using host = await server(secret);
  const mac = await seed(host);
  const data = fixture();
  data.notes[0].title = "Latest from Mac";
  await syncOnce(indexLibrary(data), { ...mac.link, pending: true }, undefined, host.fetch);
  globalThis.indexedDB = database(11, old);
  try {
    const calls = [];
    const db = await openSyncedLibrary(() => {}, (path, init) => {
      calls.push(init.method);
      assert.equal(init.headers.get("X-Xado-Inbox"), null);
      unchanged();
      return host.fetch(path, init);
    });
    assert.deepEqual(calls, ["GET"]);
    assert.equal(db.version, 12);
    db.close();
    const cold = await openSyncedLibrary(() => {}, () => assert.fail("Unexpected network access"));
    const local = await loadLocal(cold);
    assert.deepEqual(local.library.data, data);
    assert.equal(local.link.revision, 2);
    assert.equal(local.link.pending, false);
    assert.notEqual(local.stamp, "before");
    cold.close();
    assert.equal(host.db.prepare("SELECT revision FROM library").get().revision, 2);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("pending, unlinked and newer databases stay intact without contacting sync", async () => {
  try {
    for (
      const [version, saved, reason] of [
        [9, { ...link, pending: true }, /unsynced/],
        [9, null, /confirm a synced library/],
        [9, { ...link, revision: 0 }, /confirm a synced library/],
        [13, link, /app is older/],
      ]
    ) {
      const state = { ...old, sync: [{ ...old.sync[0], link: saved }] };
      globalThis.indexedDB = database(version, state);
      await assert.rejects(
        openSyncedLibrary(() => {}, () => assert.fail("Unexpected request")),
        (error) => {
          assert.ok(error.message.includes("Device database " + version + " · App database 12"));
          assert.match(error.message, reason);
          assert.ok(!error.message.includes(secret));
          return true;
        },
      );
      assert.equal(indexedDB.version, version);
      assert.deepEqual(indexedDB.rows("notes"), old.notes);
      assert.deepEqual(indexedDB.rows("sync"), state.sync);
    }
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("failed, malformed, missing, mismatched and older downloads never replace the phone", async () => {
  using host = await server(secret);
  try {
    globalThis.indexedDB = database(11, old);
    const attempt = (transport = host.fetch) => openSyncedLibrary(() => {}, transport);
    await assert.rejects(
      attempt(() => {
        throw new Error("Offline");
      }),
      /Reconnect/,
    );
    unchanged();
    await assert.rejects(attempt(), /No current copy/);
    unchanged();
    const data = fixture();
    data.info.id = "different";
    await seed(host, data);
    await assert.rejects(attempt(), /different library/);
    unchanged();
    await assert.rejects(
      attempt(() => new Response("broken", { headers: { "X-Xado-Revision": "2" } })),
      /verify/,
    );
    unchanged();
    const saved = { ...old.sync[0], link: { ...link, revision: 2 } };
    globalThis.indexedDB = database(11, { ...old, sync: [saved] });
    await assert.rejects(attempt(), /No current copy/);
    unchanged();
    assert.deepEqual(indexedDB.rows("sync"), [saved]);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("a failed upgrade commit rolls back both the old rows and the sync checkpoint", async () => {
  using host = await server(secret);
  await seed(host);
  globalThis.indexedDB = database(11, old);
  try {
    indexedDB.failUpgradeCommit = true;
    await assert.rejects(openSyncedLibrary(() => {}, host.fetch), /Could not save/);
    unchanged();
    assert.deepEqual(indexedDB.rows("sync"), old.sync);
    indexedDB.failUpgradeCommit = false;
    const db = await openSyncedLibrary(() => {}, host.fetch);
    assert.equal(db.version, 12);
    assert.deepEqual((await loadLocal(db)).library.data, fixture());
    db.close();
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("a concurrent edit during download aborts the upgrade and keeps the device changes", async () => {
  using host = await server(secret);
  await seed(host);
  globalThis.indexedDB = database(11, old);
  try {
    const concurrent = { id: "current", stamp: "changed", link: { ...link, pending: true } };
    await assert.rejects(
      openSyncedLibrary(() => {}, async (path, init) => {
        await new Promise((resolve) => {
          const request = indexedDB.open("xado-cards");
          request.onsuccess = () => {
            const tx = request.result.transaction(["sync"], "readwrite");
            tx.objectStore("sync").put(concurrent);
            tx.oncomplete = () => {
              request.result.close();
              resolve();
            };
          };
        });
        return host.fetch(path, init);
      }),
      /Could not save/,
    );
    unchanged();
    assert.deepEqual(indexedDB.rows("sync"), [concurrent]);
    await assert.rejects(openLibrary(), { name: "VersionError" });
  } finally {
    delete globalThis.indexedDB;
  }
});
