import assert from "node:assert/strict";
import { syncOnce } from "../dist/sync.js";
import { indexLibrary } from "../dist/storage.js";
import { decryptSnapshot, downloadSnapshot, summary } from "../tools/snapshot.ts";
import { server } from "./server.js";
import { fixture } from "./fixture.js";

const secret = "fb".repeat(24);
const initial = { secret, revision: 0, pending: true, checked: 0 };

Deno.test("manual snapshot is a read-only download, stores ciphertext and counts suspensions offline", async () => {
  using host = await server(secret);
  const data = fixture();
  data.notes[0].schedules[0].queue = -1;
  data.notes[0].title = "Keep this title private";
  data.notes[1].schedules.push({ ...data.notes[1].schedules[0], queue: -1 });
  data.notes[1].live = true;
  data.info.lockouts = [{ kind: "note", id: 2, until: Date.now() + 60000 }];
  const sent = await syncOnce(indexLibrary(data), initial, undefined, host.fetch);
  let downloads = 0;
  const readOnly = (url, opts) => {
    downloads++;
    assert.equal(url, "https://xado.hjgiles001.workers.dev/api/sync");
    assert.equal(opts.method, "GET");
    assert.equal(opts.body, undefined);
    assert.equal(opts.redirect, "error");
    const headers = new Headers(opts.headers);
    assert.equal(headers.get("X-Xado-Revision"), "0");
    assert.equal(headers.has("X-Xado-Inbox"), false);
    assert.equal(headers.has("X-Xado-Captures"), false);
    assert.ok(!headers.get("Authorization").includes(secret));
    return host.fetch("/api/sync", opts);
  };
  const { encrypted, snapshot } = await downloadSnapshot(secret, readOnly);
  assert.equal(downloads, 1);
  const stored = JSON.parse(encrypted);
  const row = host.db.prepare("SELECT revision, payload FROM library").get();
  assert.equal(row.revision, sent.link.revision);
  assert.equal(stored.revision, row.revision);
  assert.deepEqual(Uint8Array.fromBase64(stored.payload), new Uint8Array(row.payload));
  assert.ok(!encrypted.includes(secret));
  assert.ok(!encrypted.includes(data.notes[0].title));
  const offline = await decryptSnapshot(encrypted, secret);
  assert.deepEqual(offline.library.data, data);
  assert.equal(summary(offline), summary(snapshot));
  assert.match(summary(offline), /2 cards · 1 suspended/);
  assert.ok(!summary(offline).includes(data.notes[0].title));
  await assert.rejects(decryptSnapshot(encrypted, "0".repeat(48)), /verify/);
  await assert.rejects(
    decryptSnapshot(JSON.stringify({ ...stored, revision: 2 }), secret),
    /verify/,
  );
  const edited = structuredClone(data);
  edited.notes[0].schedules[0].queue = 0;
  await syncOnce(indexLibrary(edited), { ...sent.link, pending: true }, undefined, host.fetch);
  const updated = await downloadSnapshot(secret, readOnly);
  assert.equal(updated.snapshot.revision, 2);
  assert.match(summary(updated.snapshot), /2 cards · 0 suspended/);
  assert.match(summary(offline), /2 cards · 1 suspended/);
});

Deno.test("an empty, unauthorised or unverifiable download cannot produce a snapshot", async () => {
  using host = await server(secret);
  await assert.rejects(downloadSnapshot(secret, host.fetch), /No synced library/);
  await assert.rejects(downloadSnapshot("11".repeat(24), host.fetch), /not recognised/);
  await assert.rejects(
    downloadSnapshot(secret, () => new Response("no revision")),
    /complete synced/,
  );
  await syncOnce(indexLibrary(fixture()), initial, undefined, host.fetch);
  host.db.exec("UPDATE library SET payload=randomblob(90)");
  await assert.rejects(downloadSnapshot(secret, host.fetch), /verify/);
});
