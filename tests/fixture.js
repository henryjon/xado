export function fixture() {
  return {
    format: "xado-cards-v4",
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
      recurring: false,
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

// Build an older snapshot to exercise the automatic upgrade and restore paths.
export function asLegacy(data, version) {
  const cards = [];
  let next = 100;
  function legacy({ schedules, ...note }, folder = false) {
    for (const schedule of schedules) {
      const row = { ...schedule, id: ++next, nid: note.id };
      if (folder) return { ...note, scheduling: row };
      cards.push(row);
    }
    return note;
  }
  const notes = data.notes.map((n) => legacy(n));
  const decks = data.decks.map((d) =>
    d.metadata ? { ...d, metadata: legacy(d.metadata, true) } : d
  );
  return {
    ...data,
    format: "xado-cards-v" + version,
    info: { ...data.info, count: cards.length },
    cards,
    notes,
    decks,
  };
}
