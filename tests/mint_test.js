import assert from "node:assert/strict";
import {
  databaseVersion,
  indexLibrary,
  loadLocal,
  openLibrary,
  readBackup,
  updateParameters,
} from "../dist/storage.js";
import { editCard, editFolder, home, moveCards, setFolderMint } from "../dist/editor.js";
import { mintMinutes, mintOwner } from "../dist/parameters.js";
import { pendingMint } from "../dist/mint-ui.js";
import { cardTournament } from "../dist/competitions.js";
import { defaultPresets, distribution, offer, prepare } from "../dist/contract.js";
import { server } from "./server.js";
import { database } from "./indexed_db.js";
import { syncOnce } from "../dist/sync.js";
import { fixture, fixtureFolder } from "./fixture.js";

const details = { notes: "", url: "", tags: [], recurring: false };
const share = (index, id, oneMint) =>
  updateParameters(index, id, { ...index.folders.get(id).parameters, oneMint });

Deno.test("Mint defaults to zero minutes with no tournament or fitted parameter", () => {
  let index = indexLibrary(fixture());
  index = editCard(index, undefined, { ...details, title: "New", folder: 2 });
  assert.equal(index.data.notes.at(-1).mint, 0);
  assert.deepEqual(mintMinutes, [0, 1, 5, 15, 30, 60, 120]);
  for (const mint of mintMinutes) {
    index = editCard(index, 1, { mint });
    assert.equal(index.notes.get(1).mint, mint);
    assert.equal(readBackup(JSON.stringify(index.data)).notes.get(1).mint, mint);
  }
  for (const mint of [null, -1, 1.5, 2, 90, "5", ""]) {
    assert.throws(() => editCard(index, 1, { mint }));
  }
  assert.equal(cardTournament(index, index.notes.get(1), "Mint"), undefined);
  assert.ok(!index.layouts.has("Mint"));
  assert.ok(!("Mint" in prepare(index).items.get(1).values));
  assert.throws(() => share(index, 1, true), /root/);
  assert.throws(() => setFolderMint(index, 2, 30), /sharing/);
  assert.throws(() => setFolderMint(share(index, 2, true), 2, 45));
});

Deno.test("Contract applies inclusive Mint limits to effective durations before drawing", () => {
  const data = fixture();
  data.info.contractOptions = 2;
  data.folders.push(fixtureFolder(3, 2, "xado::Child::Nested"));
  data.notes[0].schedules[0].originalFolderId = 3;
  data.notes[0].mint = 120;
  let index = indexLibrary(data);
  const session = { laptop: false, limits: new Map(), overrides: new Map() };
  const atLeast = { field: "Mint", op: ">=", minutes: 5 };
  const atMost = { field: "Mint", op: "<=", minutes: 15 };
  function eligible(...bounds) {
    const preset = { ...defaultPresets[0], bounds };
    const s = prepare(index);
    const ids = distribution(s, preset, session).leaves.map((e) => e.item.note.id).sort();
    const draw = offer(s, preset, session, [1, 2]);
    assert.deepEqual(draw.items.map((item) => item.note.id).sort(), ids);
    return ids;
  }
  assert.deepEqual(eligible(atMost), [2]);
  assert.deepEqual(eligible(atLeast), [1]);
  assert.deepEqual(eligible(atLeast, atMost), []);
  index = setFolderMint(share(index, 3, true), 3, 15);
  index = updateParameters(index, 3, { ...index.folders.get(3).parameters, branch: "recursive" });
  assert.deepEqual(eligible(atLeast, atMost), [1]);
  index = share(index, 2, true);
  assert.deepEqual(eligible({ ...atMost, minutes: 0 }), [1, 2]);
  index = setFolderMint(index, 2, 5);
  assert.deepEqual(eligible(atLeast, atMost), [1, 2]);
  index = setFolderMint(index, 2, 60);
  assert.deepEqual(eligible(atMost), []);
  index = share(index, 2, false);
  assert.deepEqual(eligible(atLeast, atMost), [1]);
  assert.deepEqual(eligible(), [1, 2]);
});

Deno.test("Mint preset limits require a valid duration and no reference ID", () => {
  const data = fixture();
  const valid = { field: "Mint", op: "<=", minutes: 0 };
  const preset = { ...defaultPresets[0], bounds: [valid] };
  data.info.settings = { rules: [], homes: [], historical: [], presets: [preset] };
  for (const minutes of mintMinutes) {
    preset.bounds = [{ ...valid, minutes }];
    const saved = readBackup(JSON.stringify(data)).data.info.settings.presets[0];
    assert.deepEqual(saved.bounds, preset.bounds);
  }
  for (
    const change of [
      { op: ">" },
      { minutes: 2 },
      { minutes: "5" },
      { minutes: undefined },
      { nid: 1 },
      { field: "Priority", nid: 1 },
    ]
  ) {
    preset.bounds = [{ ...valid, ...change }];
    assert.throws(() => readBackup(JSON.stringify(data)), /settings/);
  }
});

Deno.test("blank card and folder durations open as zero from backup and offline storage", async () => {
  const data = setFolderMint(share(indexLibrary(fixture()), 2, true), 2, 30).data;
  data.notes[0].mint = null;
  data.notes[1].mint = 60;
  data.folders[1].metadata.mint = null;
  function check(index) {
    assert.equal(index.notes.get(1).mint, 0);
    assert.equal(index.notes.get(2).mint, 60);
    assert.equal(index.folders.get(2).metadata.mint, 0);
    assert.deepEqual(pendingMint(index).map((row) => row.folder.id), [2]);
    assert.deepEqual(pendingMint(setFolderMint(index, 2, 1)), []);
    assert.deepEqual(pendingMint(share(index, 2, false)).map((row) => row.card.id), [1]);
  }
  check(readBackup(JSON.stringify(data)));
  const previous = globalThis.indexedDB;
  const { format, info, ...records } = data;
  globalThis.indexedDB = database(databaseVersion, {
    ...records,
    info: [{ format, ...info }],
    sync: [],
  });
  try {
    const db = await openLibrary();
    const local = await loadLocal(db);
    db.close();
    check(local.library);
  } finally {
    globalThis.indexedDB = previous;
  }
});

Deno.test("One Mint preserves personal and nested values through moves, backup and encrypted sync", async () => {
  const data = fixture();
  const bounds = [{ field: "Mint", op: ">=", minutes: 30 }, {
    field: "Priority",
    op: "<=",
    nid: 1,
  }];
  data.info.settings = {
    rules: [],
    homes: [],
    historical: [],
    presets: [{ ...defaultPresets[0], bounds }],
  };
  data.folders.push(fixtureFolder(3, 2, "xado::Child::Nested"));
  data.notes[0].schedules[0].originalFolderId = 3;
  let index = editCard(indexLibrary(data), 1, { mint: 5 });
  index = setFolderMint(share(index, 3, true), 3, 15);
  index = setFolderMint(share(index, 2, true), 2, 60);
  const owner = (i) => mintOwner(i, home(i, i.notes.get(1)));
  assert.equal(owner(index).id, 2);
  assert.equal(owner(index).metadata.mint, 60);
  assert.throws(() => share(index, 3, false), /inherited/);
  assert.throws(() => editCard(index, 1, { mint: 1 }), /inherited/);
  assert.throws(() => setFolderMint(index, 3, 0), /sharing/);
  assert.throws(() =>
    editFolder(index, index.folders.get(3), {
      ...details,
      name: "Nested",
      parentId: 2,
      mint: 1,
    }), /sharing/);
  index = setFolderMint(index, 2, 0);
  assert.equal(owner(index).metadata.mint, 0);
  index = setFolderMint(index, 2, 30);
  const restored = readBackup(JSON.stringify(index.data));
  const secret = "52".repeat(24);
  using host = await server(secret);
  const link = { secret, revision: 0, pending: true, checked: 0 };
  await syncOnce(restored, link, undefined, host.fetch);
  const { library } = await syncOnce(null, { ...link, pending: false }, undefined, host.fetch);
  assert.deepEqual(library.data.info.settings.presets[0].bounds, bounds);
  assert.equal(owner(library).metadata.mint, 30);
  assert.equal(library.notes.get(2).mint, 0);
  const moved = moveCards(library, new Set([1]), 1);
  assert.equal(owner(moved), undefined);
  assert.equal(moved.notes.get(1).mint, 5);
  const outside = editFolder(library, library.folders.get(3), {
    ...details,
    name: "Nested",
    parentId: 1,
  });
  assert.equal(owner(outside).metadata.mint, 15);
  const nested = share(library, 2, false);
  assert.equal(owner(nested).metadata.mint, 15);
  const individual = share(nested, 3, false);
  assert.equal(owner(individual), undefined);
  assert.equal(individual.notes.get(1).mint, 5);
  assert.equal(owner(share(individual, 2, true)).metadata.mint, 30);
});
