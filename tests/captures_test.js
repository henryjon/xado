import assert from "node:assert/strict";
import { captureCredentials, sealCapture } from "../dist/captures.js";
import { deriveKeys, syncOnce } from "../dist/sync.js";
import { indexLibrary, loadLocal, openLibrary, readBackup, writeLocal } from "../dist/storage.js";
import { deleteCard, home, setLive, setRecurring } from "../dist/editor.js";
import { itemRecurrence, resolvePriority } from "../dist/parameters.js";
import { problem } from "../dist/competitions.js";
import { server } from "./server.js";
import { fixture, fixtureFolder } from "./fixture.js";
import { database } from "./indexed_db.js";

const secret = "0123456789ab".repeat(4);
const key = await captureCredentials(secret);
const auth = await deriveKeys(secret);
const start = { secret, pending: true, checked: 0, revision: 0 };
const empty = { ...start, pending: false };
const sample = {
  title: "Private sample title",
  date: "2026-01-03",
  url: "https://www.example.org/page?src=private",
  notes: "Personal notes | additional info",
};
async function send(host, record, item = sample, token = key.token) {
  const { id, body } = await sealCapture(item, key, record);
  const response = await host.fetch("/api/captures", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "X-Xado-Capture": id },
    body,
  });
  return { status: response.status, id };
}
const pending = (host) =>
  host.db.prepare("SELECT id,payload FROM captures WHERE payload IS NOT NULL").all();
const sync = (host, lib, link) => syncOnce(lib, link, undefined, host.fetch);

Deno.test("capture credentials are upload-only and the queue holds no plaintext", async () => {
  using host = await server(secret);
  const headers = { Authorization: "Bearer " + key.token, "X-Xado-Revision": "0" };
  for (const method of ["GET", "PUT"]) {
    assert.equal((await host.fetch("/api/sync", { method, headers })).status, 401);
  }
  assert.equal((await send(host, "1", sample, auth.token)).status, 401);
  assert.equal((await send(host, "1", sample, "0".repeat(64))).status, 401);
  assert.equal((await host.fetch("/api/captures", { method: "GET", headers })).status, 405);
  assert.equal((await host.fetch("/api/captures", { method: "POST", headers })).status, 400);
  const { id, status } = await send(host, "1");
  assert.equal(status, 204);
  assert.equal((await send(host, "1", { ...sample, title: "Another title" })).id, id);
  const rows = pending(host);
  assert.equal(rows.length, 1);
  const stored = new TextDecoder().decode(rows[0].payload);
  for (const value of Object.values(sample)) assert.ok(!stored.includes(value));
  assert.equal((await sync(host, null, empty)).library, null);
  assert.equal(pending(host).length, 1);
  await assert.rejects(sealCapture({ ...sample, url: "file:///etc/hosts" }, key, "1"), /Invalid/);
});

Deno.test("clean sync adds typed cards, reuses folders, leaves Priority to Rate and survives restart", async () => {
  using host = await server(secret);
  const data = fixture();
  data.info.settings = { rules: [], presets: [], historical: [], homes: [] };
  const initial = indexLibrary(data);
  const mac = await sync(host, initial, start);
  const phone = await sync(host, null, empty);
  const urls = [
    sample.url,
    "https://youtu.be/123",
    "https://www.youtube.com/watch?v=456",
    "https://m.youtube.com/watch?v=789",
    "https://example.net/?q=www.youtube.com",
    sample.url,
  ];
  for (const [i, url] of urls.entries()) await send(host, String(i), { ...sample, url });
  const old = await host.fetch("/api/sync", {
    method: "GET",
    headers: {
      Authorization: "Bearer " + auth.token,
      "X-Xado-Revision": "1",
    },
  });
  assert.equal(old.status, 204);
  const next = await sync(host, mac.library, mac.link);
  assert.equal(next.link.revision, 2);
  assert.equal(next.link.pending, false);
  assert.equal(next.library.notes.size, 8);
  assert.equal(initial.notes.size, 2);
  assert.deepEqual(next.library.data.touches, data.touches);
  assert.deepEqual(next.library.data.comparisons, []);
  assert.equal(next.library.data.info.model, undefined);
  assert.deepEqual(next.library.data.states, data.states);
  assert.equal(next.library.folders.size, 6);
  for (const [i, note] of next.library.data.notes.slice(2).entries()) {
    assert.equal(
      home(next.library, note).name,
      [1, 2, 3].includes(i) ? "xado::link::video::inbox" : "xado::link::inbox",
    );
    assert.equal(note.title, sample.title);
    assert.equal(note.body, sample.notes);
    assert.equal(note.fields.Maction, "");
    assert.equal(note.fields.Notes, sample.notes);
    assert.equal(note.fields.Url, urls[i]);
    assert.equal(note.fields.CaptureDate, sample.date);
    assert.equal(note.fields.Domain, new URL(urls[i]).host.replace(/^www\./, ""));
    assert.equal(note.live, false);
    assert.equal(note.recurring, false);
  }
  assert.equal(pending(host).length, 0);
  const other = await sync(host, phone.library, phone.link);
  assert.deepEqual(other.library.data, next.library.data);
  assert.deepEqual(readBackup(JSON.stringify(next.library.data)).data, next.library.data);
  globalThis.indexedDB = database();
  try {
    const db = await openLibrary();
    const before = await writeLocal(db, await loadLocal(db), mac.library, mac.link);
    await writeLocal(db, before, next.library, next.link);
    const cold = await loadLocal(db);
    assert.deepEqual(cold.library.data, next.library.data);
  } finally {
    delete globalThis.indexedDB;
  }
});

Deno.test("synced links stay one-off in existing recurring Uniform inboxes", async () => {
  using host = await server(secret);
  const data = fixture();
  data.info.settings = { rules: [], presets: [], historical: [], homes: [] };
  data.folders.push(
    fixtureFolder(3, 1, "xado::link"),
    fixtureFolder(4, 3, "xado::link::inbox"),
    fixtureFolder(5, 3, "xado::link::video"),
    fixtureFolder(6, 5, "xado::link::video::inbox"),
  );
  for (const folder of data.folders) {
    if (folder.name.endsWith("::inbox")) folder.parameters.branch = "one";
  }
  let index = indexLibrary(data);
  for (const id of [4, 6]) index = setRecurring(index, index.folders.get(id), true);
  const mac = await sync(host, index, start);
  await send(host, "link");
  await send(host, "video", { ...sample, url: "https://youtu.be/123" });
  await sync(host, mac.library, mac.link);
  const { library } = await sync(host, null, empty);
  const players = problem(library).players.filter((p) => p.tournament);
  for (const id of [4, 6]) {
    const folder = library.folders.get(id);
    const [note] = library.tree.byId.get(id).cards;
    assert.equal(note.recurring, false);
    assert.equal(itemRecurrence(library, folder, note).recurring, false);
    assert.equal(itemRecurrence(library, folder).recurring, true);
    const priority = resolvePriority(library, folder, note);
    assert.equal(priority.source, folder.metadata);
    assert.equal(priority.sourceRecurring, true);
    assert.equal(priority.fit, undefined);
    assert.equal(players.some((p) => p.nid === note.id), false);
    assert.equal(players.find((p) => p.nid === folder.metadata.id).recurring, true);
  }
});

Deno.test("lost responses, replay after deletion and simultaneous imports do not duplicate cards", async () => {
  using host = await server(secret);
  const mac = await sync(host, indexLibrary(fixture()), start);
  const phone = await sync(host, null, empty);
  await send(host, "1");
  let winner;
  const loser = await syncOnce(mac.library, mac.link, undefined, async (path, init) => {
    if (init.method === "PUT") winner = await sync(host, phone.library, phone.link);
    return host.fetch(path, init);
  });
  assert.equal(winner.library.notes.size, 3);
  assert.equal(loser.link.revision, 2);
  assert.deepEqual(loser.library.data, winner.library.data);
  await send(host, "2");
  await assert.rejects(
    syncOnce(loser.library, loser.link, undefined, async (path, init) => {
      const response = await host.fetch(path, init);
      if (init.method === "PUT") throw new Error("offline");
      return response;
    }),
    /offline/,
  );
  const recovered = await sync(host, loser.library, loser.link);
  assert.equal(recovered.library.notes.size, 4);
  const deleted = deleteCard(recovered.library, recovered.library.data.notes.at(-1).id);
  const saved = await sync(host, deleted, { ...recovered.link, pending: true });
  await send(host, "2");
  assert.equal(pending(host).length, 0);
  assert.equal((await sync(host, saved.library, saved.link)).library.notes.size, 3);
});

Deno.test("pending edits and conflicts take priority, damaged or interrupted batches are retained", async () => {
  using host = await server(secret);
  let mac = await sync(host, indexLibrary(fixture()), start);
  const phone = await sync(host, null, empty);
  const { id } = await send(host, "one");
  const second = await send(host, "two");
  mac = await sync(host, setLive(mac.library, 1, true), { ...mac.link, pending: true });
  assert.equal(mac.library.notes.size, 2);
  const conflict = await sync(host, setLive(phone.library, 2, true), {
    ...phone.link,
    pending: true,
  });
  assert.equal(conflict.conflict.revision, 2);
  assert.equal(pending(host).length, 2);
  await assert.rejects(
    syncOnce(mac.library, mac.link, undefined, (path, init) => {
      if (init.method === "PUT") throw new Error("before commit");
      return host.fetch(path, init);
    }),
    /before commit/,
  );
  assert.equal(pending(host).length, 2);
  host.db.prepare(
    "UPDATE captures SET payload=(SELECT payload FROM captures WHERE id=?) WHERE id=?",
  ).run(id, second.id);
  await assert.rejects(sync(host, mac.library, mac.link), /still queued/);
  assert.equal(pending(host).length, 2);
  assert.equal(host.db.prepare("SELECT revision FROM library").get().revision, 2);
});

Deno.test("links arriving during a batch and the remainder past the batch limit are not lost", async () => {
  using host = await server(secret);
  const mac = await sync(host, indexLibrary(fixture()), start);
  for (let i = 0; i < 17; i++) await send(host, String(i));
  const first = await syncOnce(mac.library, mac.link, undefined, async (path, init) => {
    if (init.method === "PUT") await send(host, "during");
    return host.fetch(path, init);
  });
  assert.equal(first.library.notes.size, mac.library.notes.size + 16);
  assert.equal(pending(host).length, 2);
  const next = await sync(host, first.library, first.link);
  assert.equal(next.library.notes.size, mac.library.notes.size + 18);
  assert.equal(pending(host).length, 0);
});

Deno.test("a failing library write rolls back its capture acknowledgement", async () => {
  using host = await server(secret);
  const mac = await sync(host, indexLibrary(fixture()), start);
  await send(host, "1");
  host.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON library
    BEGIN SELECT RAISE(ABORT, 'storage full'); END;`);
  await assert.rejects(sync(host, mac.library, mac.link), /storage full/);
  assert.equal(pending(host).length, 1);
  host.db.exec("DROP TRIGGER broken");
  const next = await sync(host, mac.library, mac.link);
  assert.equal(next.library.notes.size, mac.library.notes.size + 1);
  assert.equal(pending(host).length, 0);
});
