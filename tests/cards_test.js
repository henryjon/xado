import assert from "node:assert/strict";
import { indexLibrary, replaceLibrary, score } from "../dist/storage.js";

function fixture() {
  return {
    format: "xado-cards-v1",
    info: {
      id: "sample",
      profile: "Example",
      count: 2,
      created: "2026-01-03T00:00:00Z",
      root: "xado",
      fields: { Priority: {} },
    },
    decks: [{ id: 1, name: "xado", parentId: null }, { id: 2, name: "xado::Child", parentId: 1 }],
    cards: [1, 2].map((id) => ({
      id: 100 + id,
      nid: id,
      did: 2,
      odid: 0,
      template: "Task",
      mod: 123,
      reviews: [],
    })),
    notes: [1, 2].map((id) => ({
      id,
      title: "Same",
      fields: { Title: "Same", Notes: "<br>", ShowAfter: "" },
      tags: [],
      typeName: "active",
      touches: id === 1 ? [86400000] : [],
      ratings: { Priority: { source: 1, atExport: 2 } },
    })),
    states: [{
      id: "Priority/1",
      nid: 1,
      field: "Priority",
      state: {
        baseline_mean: 3,
        freshness_independent: false,
        decay_weights_mean: [1, 0, 0, 0, 0],
        decay_timescales_days: [1, 2, 3, 4, 5],
        last_rated: null,
      },
    }],
  };
}

Deno.test("duplicate titles stay distinct, inherited scores use the representative's age", () => {
  const lib = indexLibrary(JSON.parse(JSON.stringify(fixture())));
  assert.equal(lib.cards.size, 2);
  const child = lib.notes.get(lib.cards.get(102).nid);
  const source = lib.notes.get(child.ratings.Priority.source);
  const fit = lib.fits.get("Priority/1");
  assert.equal(score(fit, source, 86400000), 2);
  assert.equal(score(fit, source, 172800000), 3 - Math.exp(-1));
  assert.equal(score(fit, { touches: [] }, 1), 3 - Math.exp(-7));
  fit.state.freshness_independent = true;
  assert.equal(score(fit, source, 1), 3);
  assert.equal(child.fields.Notes, "<br>");
});

Deno.test("reject broken snapshots before starting a database write", () => {
  for (
    const corrupt of [
      (x) => x.format = "other",
      (x) => x.cards.pop(),
      (x) => x.cards[1].id = x.cards[0].id,
      (x) => x.cards[0].nid = 999,
      (x) => x.decks.pop(),
      (x) => x.states.pop(),
      (x) => x.states[0].state.decay_timescales_days[0] = 0,
      (x) => x.notes[0].ratings.Priority.source = 42,
      (x) => x.notes[0].fields.Title = [],
    ]
  ) {
    const data = fixture();
    corrupt(data);
    assert.throws(() => indexLibrary(data));
  }
});

Deno.test("abort before clearing any store if the current library has changed", async () => {
  const first = indexLibrary(fixture());
  const other = indexLibrary(fixture());
  other.data.info.id = "other";
  let cleared = false;
  const db = {
    transaction() {
      const store = {
        getAll() {
          const read = { result: [first.data.info] };
          queueMicrotask(() => read.onsuccess());
          return read;
        },
        clear() {
          cleared = true;
        },
      };
      return {
        objectStore: () => store,
        abort() {
          this.onabort();
        },
      };
    },
  };
  await assert.rejects(replaceLibrary(db, other, first), /Library changed/);
  await assert.rejects(replaceLibrary(db, null, other), /Library changed/);
  assert.equal(cleared, false);
});
