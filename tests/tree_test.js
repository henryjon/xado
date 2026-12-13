import assert from "node:assert/strict";
import { indexLibrary } from "../dist/storage.js";
import { buildTree, folderLabel, folderPath, itemTitle, tournamentLabel } from "../dist/tree.js";
import { addFolder, editFolder, ensureFolder, setRecurring } from "../dist/editor.js";
import { prepare } from "../dist/contract.js";
import { qualifiedRule, relativeRule } from "../dist/rules.js";
import { fixture, fixtureDeck } from "./fixture.js";

Deno.test("Browse lists immediate children, empty decks and direct cards exactly once", () => {
  const data = fixture();
  data.decks.push(
    fixtureDeck(3, 2, "xado::Child::Nested"),
    fixtureDeck(4, 1, "xado::Group 10"),
    fixtureDeck(5, 1, "xado::Group 2"),
    fixtureDeck(6, 5, "xado::Group 2::Nested"),
  );
  data.decks.reverse();
  data.notes[0].schedules[0].did = 1;
  data.notes[1].schedules[0].did = 3;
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

Deno.test("the top level is unnamed and cannot be edited even when it has metadata", () => {
  const data = fixture();
  for (const note of data.notes) note.schedules[0].did = 1;
  data.decks[0].metadata = { ...data.notes.shift(), states: data.states };
  data.states = [];
  data.info.count = 1;
  const index = indexLibrary(data);
  const top = index.decks.get(index.tree.root.id);
  assert.ok(top.metadata);
  assert.equal(folderPath(index, top.name), "");
  assert.equal(folderLabel(index, top), "No folder");
  assert.equal(tournamentLabel(index, top.name), "Overall");
  assert.throws(() => ensureFolder(index, top), /root/);
  assert.throws(() => setRecurring(index, top, true), /root/);
  assert.throws(() => editFolder(index, top, {}), /root/);
  const selection = prepare(index);
  assert.ok(!selection.folders.has(top.id));
  assert.ok(selection.available.has(2));
  const next = addFolder(index, top, "inbox");
  const inbox = next.data.decks.at(-1);
  assert.equal(folderLabel(next, inbox), "inbox");
  const nested = addFolder(next, inbox, "next");
  assert.equal(folderLabel(nested, nested.data.decks.at(-1)), "inbox::next");
  assert.deepEqual(nested.decks.get(top.id), top);
});

Deno.test("relative and imported paths match the same subtree without changing saved records", () => {
  const data = fixture();
  data.decks.push(fixtureDeck(3, 2, "xado::Child::Inside"));
  data.notes[1].schedules[0].did = 3;
  const rule = {
    name: "Example",
    decks: ["Child::Inside"],
    tags: [],
    description: "",
    outside: false,
    detector: "manual",
    implies: [],
  };
  data.info.settings = { rules: [rule], presets: [], historical: [], homes: [] };
  const index = indexLibrary(data);
  const old = qualifiedRule(index, rule);
  assert.deepEqual(old.decks, ["xado::Child::Inside"]);
  assert.deepEqual(relativeRule(index, old), rule);
  assert.deepEqual(qualifiedRule(index, old), old);
  assert.deepEqual(prepare(index).items.get(2).needs, ["Example"]);
  assert.deepEqual(prepare(index).items.get(1).needs, []);
  assert.deepEqual(index.data.info.settings.rules[0].decks, ["Child::Inside"]);
  assert.equal(folderPath(index, "xado::Child::xado::Inside"), "Child::xado::Inside");
  assert.equal(folderPath(index, "xado2::Inside"), "xado2::Inside");
  const rep = ensureFolder(index, index.decks.get(3)).decks.get(3).metadata;
  const copy = indexLibrary({
    ...index.data,
    decks: index.data.decks.map((d) =>
      d.id === 3 ? { ...d, metadata: { ...rep, title: d.name } } : d
    ),
  });
  assert.equal(itemTitle(copy, copy.decks.get(3).metadata), "Child::Inside");
  assert.equal(
    itemTitle(copy, { ...copy.notes.get(2), title: "xado::a literal card title" }),
    "xado::a literal card title",
  );
});

Deno.test("filtered cards use the original deck inside xado or the current one inside xado", () => {
  const data = fixture();
  data.decks.push(fixtureDeck(9, null, "Outside"));
  data.notes[0].schedules[0].odid = 2;
  data.notes[0].schedules[0].did = 9;
  data.notes[1].schedules[0].odid = 9;
  const { root, byId } = buildTree(indexLibrary(data));
  assert.equal(byId.has(9), false);
  assert.deepEqual(root.children[0].cards, indexLibrary(data).data.notes);
  assert.equal(root.total, 2);
});
