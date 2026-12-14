export function fixtureFolder(id, parentId, name) {
  return {
    id,
    parentId,
    name,
    parameters: { one: {}, branch: false, allRecurring: false, shareDecay: false },
  };
}

export function fixture() {
  return {
    format: "xado-cards-v10",
    info: {
      id: "sample",
      profile: "Example",
      count: 2,
      created: "2026-01-03T00:00:00Z",
      root: "xado",
      fields: { Priority: {} },
    },
    folders: [fixtureFolder(1, null, "xado"), fixtureFolder(2, 1, "xado::Child")],
    touches: [{ id: "1/86400000", nid: 1, at: 86400000, title: "Same", source: "Library" }],
    comparisons: [],
    notes: [1, 2].map((id) => ({
      id,
      schedules: [{
        folderId: 2,
        originalFolderId: 0,
        template: "Task",
        mod: 123,
        queue: 0,
        reviews: [],
      }],
      title: "Same",
      fields: { Title: "Same", Notes: "<br>" },
      tags: [],
      recurring: false,
      live: false,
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
