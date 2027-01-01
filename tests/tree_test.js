import assert from "node:assert/strict";
import { indexLibrary, readBackup } from "../dist/storage.js";
import { buildTree, folderLabel, folderPath, itemTitle, tournamentLabel } from "../dist/tree.js";
import {
  addFolder,
  editCard,
  editFolder,
  ensureFolder,
  moveCards,
  setRecurring,
} from "../dist/editor.js";
import { prepare } from "../dist/contract.js";
import { explain, parseRuleFolderPath, qualifiedRule, ruleFolderPaths } from "../dist/rules.js";
import { fixture, fixtureFolder } from "./fixture.js";

Deno.test("Tree lists immediate children, empty folders and direct cards exactly once", () => {
  const data = fixture();
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::Nested"),
    fixtureFolder(4, 1, "xado::Group 10"),
    fixtureFolder(5, 1, "xado::Group 2"),
    fixtureFolder(6, 5, "xado::Group 2::Nested"),
  );
  data.folders.reverse();
  data.notes[0].schedules[0].folderId = 1;
  data.notes[1].schedules[0].folderId = 3;
  const original = structuredClone(data);
  const { root, byId } = buildTree(indexLibrary(data));
  assert.equal(root.name, "");
  assert.deepEqual(root.children.map((d) => d.name), ["Child", "Group 2", "Group 10"]);
  assert.deepEqual(root.cards.map((c) => c.id), [1]);
  assert.equal(root.total, 2);
  assert.equal(byId.get(2).total, 1);
  assert.equal(byId.get(2).cards.length, 0);
  assert.equal(byId.get(3).name, "Nested");
  assert.equal(byId.get(3).parent, byId.get(2));
  assert.equal(byId.get(6).parent, byId.get(5));
  assert.equal(byId.get(6).total, 0);
  assert.deepEqual(byId.get(3).cards.map((c) => c.id), [2]);
  assert.deepEqual([...byId.values()].flatMap((d) => d.cards), indexLibrary(data).data.notes);
  assert.deepEqual(data, original);
});

Deno.test("folder tags follow the actual tree and stay separate from each item's own tags", () => {
  const data = fixture();
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::Inside"),
    fixtureFolder(4, 3, "xado::Child::Inside::Deep"),
    fixtureFolder(5, 1, "xado::Other"),
    fixtureFolder(6, null, "Filtered"),
  );
  Object.assign(data.notes[1].schedules[0], { folderId: 6, originalFolderId: 4 });
  data.notes[0].tags = ["shared"];
  data.info.settings = {
    rules: ["shared", "nested", "other"].map((name) => ({
      name,
      description: "",
      tags: [name],
      folders: [],
      outside: false,
      detector: "manual",
      implies: [],
    })),
    presets: [],
    historical: [],
    homes: [],
  };
  let index = indexLibrary(data);
  const update = (id, tags, parentId = index.folders.get(id).parentId) => {
    const name = index.tree.byId.get(id).name;
    index = editFolder(index, index.folders.get(id), {
      name,
      parentId,
      tags,
      url: "",
      notes: "",
      recurring: false,
    });
  };
  const needs = (id) => prepare(index).items.get(id).needs;
  update(2, ["shared", "shared"]);
  update(4, ["nested"]);
  update(5, ["other"]);
  assert.deepEqual(needs(1), ["shared"]);
  assert.deepEqual(needs(2), ["shared", "nested"]);
  assert.deepEqual(prepare(index).folders.get(4).needs, ["shared", "nested"]);
  assert.equal(index.folders.get(3).metadata, undefined);
  assert.equal(index.data.notes, data.notes);
  assert.deepEqual(index.folders.get(2).metadata.tags, ["shared"]);
  assert.deepEqual(index.folders.get(4).metadata.tags, ["nested"]);
  assert.throws(() => update(2, ["Live"]), /Live is automatic/);
  update(2, []);
  assert.deepEqual(needs(1), ["shared"]);
  assert.deepEqual(needs(2), ["nested"]);
  update(2, ["shared"]);
  update(3, [], 5);
  assert.deepEqual(needs(2), ["nested", "other"]);
  index = moveCards(index, new Set([1]), 4);
  assert.deepEqual(needs(1), ["shared", "nested", "other"]);
  index = editCard(index, 1, { tags: [] });
  index = readBackup(JSON.stringify(index.data));
  assert.deepEqual(needs(1), ["nested", "other"]);
  assert.deepEqual(index.notes.get(1).tags, []);
  assert.deepEqual(index.notes.get(2).tags, []);
  index = editCard(index, 1, { folder: 1 });
  assert.deepEqual(needs(1), []);
});

Deno.test("the top level is unnamed and cannot be edited even when it has metadata", () => {
  const data = fixture();
  for (const note of data.notes) note.schedules[0].folderId = 1;
  data.folders[0].metadata = { ...data.notes.shift(), states: data.states };
  data.folders[0].metadata.tags = ["hidden"];
  data.states = [];
  data.info.count = 1;
  const index = indexLibrary(data);
  const top = index.folders.get(index.tree.root.id);
  assert.ok(top.metadata);
  assert.equal(index.tree.root.tagSources.size, 0);
  assert.equal(folderPath(index, top.name), "");
  assert.equal(folderLabel(index, top), "No folder");
  assert.equal(tournamentLabel(index, top.name), "Overall");
  assert.throws(() => ensureFolder(index, top), /root/);
  assert.throws(() => setRecurring(index, top, true), /root/);
  assert.throws(() => editFolder(index, top, {}), /root/);
  const selection = prepare(index);
  assert.ok(!selection.folders.has(top.id));
  assert.deepEqual([...selection.items.keys()], [2]);
  const next = addFolder(index, top, "inbox");
  const inbox = next.data.folders.at(-1);
  assert.equal(folderLabel(next, inbox), "inbox");
  const nested = addFolder(next, inbox, "next");
  assert.equal(folderLabel(nested, nested.data.folders.at(-1)), "inbox/next");
  assert.deepEqual(nested.folders.get(top.id), top);
});

Deno.test("relative and imported paths match the same subtree without changing saved records", () => {
  const data = fixture();
  data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
  data.notes[1].schedules[0].folderId = 3;
  const rule = {
    name: "Example",
    folders: ["Child::Inside"],
    tags: [],
    description: "",
    outside: false,
    detector: "manual",
    implies: [],
  };
  data.info.settings = { rules: [rule], presets: [], historical: [], homes: [] };
  const index = indexLibrary(data);
  const old = qualifiedRule(index, rule);
  assert.deepEqual(old.folders, ["xado::Child::Inside"]);
  assert.deepEqual(ruleFolderPaths(index, old), ["Child/Inside"]);
  assert.deepEqual(ruleFolderPaths(index, rule), ["Child/Inside"]);
  assert.equal(explain(index, rule), "In Child/Inside (including subfolders)");
  assert.equal(parseRuleFolderPath(index, "Child/Inside"), old.folders[0]);
  assert.deepEqual(qualifiedRule(index, old), old);
  assert.deepEqual(prepare(index).items.get(2).needs, ["Example"]);
  assert.deepEqual(prepare(index).items.get(1).needs, []);
  assert.deepEqual(index.data.info.settings.rules[0].folders, ["Child::Inside"]);
  assert.equal(folderPath(index, "xado::Child::xado::Inside"), "Child/xado/Inside");
  assert.equal(folderPath(index, "xado2::Inside"), "xado2/Inside");
  assert.equal(tournamentLabel(index, old.folders[0]), "Child/Inside");
  const metadata = ensureFolder(index, index.folders.get(3)).folders.get(3).metadata;
  delete metadata.titleMode; // Existing folder with a generated full-path title.
  const copy = indexLibrary({
    ...index.data,
    folders: index.data.folders.map((d) =>
      d.id === 3 ? { ...d, metadata: { ...metadata, title: d.name } } : d
    ),
  });
  assert.equal(itemTitle(copy, copy.folders.get(3).metadata), "Child/Inside");
  assert.equal(
    itemTitle(copy, { ...copy.notes.get(2), title: "xado::a literal card title" }),
    "xado::a literal card title",
  );
});

Deno.test("folder paths distinguish the root, nested folders and literal slashes in existing names", () => {
  const data = fixture();
  data.folders.push(
    fixtureFolder(3, 2, "xado::Child::AC/DC"),
    fixtureFolder(4, 2, "xado::Child::AC"),
    fixtureFolder(5, 4, "xado::Child::AC::DC"),
    fixtureFolder(6, 2, "xado::Child::a\\b"),
  );
  const index = indexLibrary(data);
  const folders = [1, 3, 5, 6].map((id) => index.folders.get(id).name);
  const paths = ruleFolderPaths(index, { folders });
  assert.deepEqual(paths, ["/", "Child/AC\\/DC", "Child/AC/DC", "Child/a\\\\b"]);
  assert.deepEqual(paths.map((path) => parseRuleFolderPath(index, path)), folders);
  assert.equal(folderLabel(index, index.folders.get(3)), paths[1]);
});

Deno.test("filtered cards use the original folder inside xado or the current one inside xado", () => {
  const data = fixture();
  data.folders.push(fixtureFolder(9, null, "Outside"));
  data.notes[0].schedules[0].originalFolderId = 2;
  data.notes[0].schedules[0].folderId = 9;
  data.notes[1].schedules[0].originalFolderId = 9;
  const { root, byId } = buildTree(indexLibrary(data));
  assert.equal(byId.has(9), false);
  assert.deepEqual(root.children[0].cards, indexLibrary(data).data.notes);
  assert.equal(root.total, 2);
});
