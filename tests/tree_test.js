import assert from "node:assert/strict";
import { indexLibrary } from "../dist/storage.js";
import { buildTree } from "../dist/tree.js";
import { fixture } from "./fixture.js";

Deno.test("Tree lists immediate children, empty decks and direct cards exactly once", () => {
  const data = fixture();
  data.decks.push(
    { id: 3, parentId: 2, name: "xado::Child::Nested" },
    { id: 4, parentId: 1, name: "xado::Group 10" },
    { id: 5, parentId: 1, name: "xado::Group 2" },
    { id: 6, parentId: 5, name: "xado::Group 2::Nested" },
  );
  data.decks.reverse();
  data.cards[0].did = 1;
  data.cards[1].did = 3;
  const original = structuredClone(data);
  const { root, byId } = buildTree(indexLibrary(data));
  assert.equal(root.name, "xado");
  assert.deepEqual(root.children.map((d) => d.name), ["Child", "Group 2", "Group 10"]);
  assert.deepEqual(root.cards.map((c) => c.id), [101]);
  assert.equal(root.total, 2);
  assert.equal(byId.get(2).total, 1);
  assert.equal(byId.get(2).cards.length, 0);
  assert.equal(byId.get(3).name, "Nested");
  assert.equal(byId.get(3).parent, byId.get(2));
  assert.equal(byId.get(6).parent, byId.get(5));
  assert.equal(byId.get(6).total, 0);
  assert.deepEqual(byId.get(3).cards.map((c) => c.id), [102]);
  assert.deepEqual([...byId.values()].flatMap((d) => d.cards), data.cards);
  assert.deepEqual(data, original);
});

Deno.test("filtered cards use the original deck inside xado or the current one inside xado", () => {
  const data = fixture();
  data.decks.push({ id: 9, name: "Outside", parentId: null });
  data.cards[0].odid = 2;
  data.cards[0].did = 9;
  data.cards[1].odid = 9;
  const { root, byId } = buildTree(indexLibrary(data));
  assert.equal(byId.has(9), false);
  assert.deepEqual(root.children[0].cards, data.cards);
  assert.equal(root.total, 2);
});
