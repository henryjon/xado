import type { Index } from "./storage.ts";
import { bar, button, deleteComparison, input } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { touchActions } from "./edit-ui.ts";
import type { Comparison, Participant, Touch } from "./history.ts";
import { bountyOf, earnedScore, itemTouchTimes, needsClaim } from "./history.ts";
import { ageLabel } from "./questions.ts";
import { folderPath, itemTitle } from "./tree.ts";
import { element, markActivity, node, pair, raw, scoreLabel, timestamp } from "./ui.ts";

export function activityPage(route: string) {
  const match = /^#(touches|comparisons)(?:\/([1-9]\d*))?$/.exec(route);
  if (!match) return;
  const nid = match[2] ? Number(match[2]) : undefined;
  if (nid !== undefined && !Number.isSafeInteger(nid)) return;
  const touches = match[1] === "touches";
  return { name: touches ? "Touches" : "Comparisons", touches, nid };
}

function involves(c: Comparison, nid?: number) {
  return nid === undefined || c.first.nid === nid || c.second.nid === nid;
}

// The main history list and Statistics each own their paging button. Keep
// the observer independent of the current list and its library snapshot.
const observer = typeof IntersectionObserver === "undefined"
  ? undefined
  : new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      const more = target as HTMLButtonElement;
      if (!more.isConnected || more.hidden) observer.unobserve(more);
      else if (isIntersecting) more.click();
    }
  }, { rootMargin: "500px" });

export function prepareActivity(
  index: Index | null,
  route: string,
  saved?: { field: string; scope: string },
) {
  const more = element<HTMLButtonElement>("more-history");
  observer?.unobserve(more);
  more.hidden = true;
  more.onclick = null;
  const fields = element<HTMLSelectElement>("history-field");
  const page = activityPage(route);
  element("history-filters").hidden = !page || page.touches;
  fields.replaceChildren();
  fields.value = "";
  element<HTMLSelectElement>("history-scope").value = saved?.scope ?? "";
  if (page && !page.touches && index) {
    const names = new Set<string>();
    // Removing the final match should leave the filtered list empty.
    if (saved?.field) names.add(saved.field);
    for (const c of index.data.comparisons) {
      if (involves(c, page.nid)) names.add(c.field);
    }
    for (const field of ["", ...[...names].sort()]) {
      const option = node("option", field || "All fields");
      option.value = field;
      fields.append(option);
    }
    fields.value = saved?.field ?? "";
  }
}

type Event = Touch | Comparison;

export function eventTitle(index: Index, p: Participant | Touch) {
  // Recorded titles are snapshots, including any literal path-like text.
  if (p.title) return p.title;
  const source = index.sources.get(p.nid);
  return source ? itemTitle(index, source) : "Note " + p.nid;
}

function eventDetails(event: Event, index: Index, actions: Actions, nid?: number) {
  const fields = node("dl");
  function note(id: number) {
    const source = index.sources.get(id);
    const folder = index.folderSources.get(id);
    const path = folder && folderPath(index, folder.name);
    return String(id) + (path ? " · " + path : source ? "" : " · No longer in library");
  }
  if ("nid" in event) {
    fields.append(
      pair("Note ID", note(event.nid)),
      pair("Source", event.source),
      pair("Time (UTC)", new Date(event.at).toISOString()),
    );
    if (event.score !== undefined) {
      const bounty = bountyOf(event);
      fields.append(
        pair("Score at touch", String(event.score)),
        pair("Bounty", bounty === null ? "Pending" : String(bounty)),
      );
      const earned = earnedScore(event);
      if (earned !== undefined) fields.append(pair("Points earned", String(earned)));
    }
    if (event.claimedAt !== undefined) {
      if (event.score === undefined) fields.append(pair("Bounty", "No bounty"));
      fields.append(pair("Claim time", timestamp.format(event.claimedAt)));
    }
  } else {
    const side = (name: string, p: Participant) => {
      fields.append(
        pair(
          name,
          markActivity(node("span", eventTitle(index, p)), index, index.sources.get(p.nid)),
        ),
        pair("Note ID", note(p.nid)),
        pair("Touch age", p.days === null ? "N/A" : p.days + (p.days === 1 ? " day" : " days")),
      );
    };
    fields.append(
      pair("Recorded", event.timestamp),
      pair(
        "Result",
        event.outcome === "draw"
          ? "Draw"
          : event.outcome === "first"
          ? "First rated higher"
          : "Second rated higher",
      ),
    );
    side("First", event.first);
    side("Second", event.second);
    fields.append(
      pair("History", event.archived ? "Archived · outside current model" : "Current model"),
    );
  }
  const panel = node("div", undefined, "event-details");
  panel.append(fields);
  if ("originalRatings" in event && event.originalRatings) {
    panel.append(raw("Original ratings and titles", event.originalRatings));
  }
  if ("nid" in event) {
    if (nid === event.nid && index.sources.has(nid)) {
      panel.append(touchActions(index, actions, event, eventTitle(index, event)));
    }
  } else {
    const remove = button("Delete comparison", async () => {
      const names = "“" + eventTitle(index, event.first) + "” and “" +
        eventTitle(index, event.second) + "”";
      if (
        !confirm(
          "Delete the " + event.field + " comparison between " + names + " from " +
            timestamp.format(event.at) +
            "?\n\nThis removes it from both items’ histories and synced devices.",
        )
      ) return;
      remove.textContent = "Deleting…";
      try {
        await actions.save(index, () => deleteComparison(index, event.id));
      } finally {
        remove.textContent = "Delete comparison";
      }
    }, "action danger");
    panel.append(bar(remove));
  }
  return panel;
}

function eventRow(event: Event, index: Index, actions: Actions, nid?: number) {
  const details = node("details", undefined, "event");
  const summary = node("summary");
  const line = node("span", undefined, "event-meta");
  const time = node("time", timestamp.format(event.at));
  time.dateTime = new Date(event.at).toISOString();
  if ("nid" in event) {
    line.append(node("span", event.source, "event-label"));
    const earned = earnedScore(event);
    if (needsClaim(event)) line.append(node("span", "Awaiting claim", "sub"));
    else if (earned !== undefined) line.append(scoreLabel(earned));
    else if (event.claimedAt !== undefined) line.append(node("span", "No bounty", "sub"));
    line.append(time);
    const title = eventTitle(index, event);
    const label = node("span", title.replace(/<br\s*\/?>/gi, " "), "event-title");
    summary.append(line, markActivity(label, index, index.sources.get(event.nid)));
    if (event.note) summary.append(node("span", event.note, "touch-note"));
    if (event.claimNote) summary.append(node("span", "Claim · " + event.claimNote, "touch-note"));
  } else {
    line.append(node("span", event.field, "event-label"));
    if (event.archived) line.append(node("span", "Archived", "archived"));
    line.append(time);
    summary.append(line);
    for (const side of ["first", "second"] as const) {
      const participant = event[side];
      const won = event.outcome === side;
      const text = event.outcome === "draw" ? "Draw" : won ? "Higher" : "Lower";
      const row = node("span", undefined, "contestant" + (won ? " higher" : ""));
      const title = node("span", eventTitle(index, participant));
      if (participant.nid === nid) title.append(node("span", "This item", "item-label"));
      row.append(
        node("small", text),
        markActivity(title, index, index.sources.get(participant.nid)),
        node("small", ageLabel(participant.days), "touch-age"),
      );
      summary.append(row);
    }
  }
  details.append(summary);
  details.ontoggle = () => {
    if (details.open && details.children.length === 1) {
      details.append(eventDetails(event, index, actions, nid));
    }
  };
  return details;
}

// The log retains the original source and title. Include any additional times
// kept on the item for scoring, without changing the stored history.
function itemTouches(index: Index, nid: number): Touch[] {
  return itemTouchTimes(index, nid).map((at) => {
    const id = nid + "/" + at;
    return index.touches.get(id) ??
      { id, nid, at, title: itemTitle(index, index.sources.get(nid)!), source: "Library" };
  });
}

export function selectEvents(
  index: Index,
  route: string,
  query: string,
  descending: boolean,
  field: string,
  scope: string,
) {
  const page = activityPage(route);
  if (!page) return [];
  const matches = (n: Participant | Touch) =>
    !query || n.title.toLocaleLowerCase().includes(query) ||
    String(n.nid).includes(query) ||
    !!index.sources.get(n.nid)?.title.toLocaleLowerCase().includes(query);
  const events: Event[] = page.touches
    ? (page.nid === undefined ? index.data.touches : itemTouches(index, page.nid)).filter((t) =>
      matches(t) || t.note?.toLocaleLowerCase().includes(query) ||
      t.claimNote?.toLocaleLowerCase().includes(query)
    )
    : index.data.comparisons.filter((c) =>
      involves(c, page.nid) && (!field || field === c.field) &&
      (!scope || c.archived === (scope === "archived")) && (matches(c.first) || matches(c.second))
    );
  return events.sort((a, b) => (descending ? -1 : 1) * (a.at - b.at || a.id.localeCompare(b.id)));
}

export function renderActivity(
  index: Index,
  route: string,
  query: string,
  descending: boolean,
  actions: Actions,
  initialRows = 0,
) {
  const page = activityPage(route)!;
  const field = element<HTMLSelectElement>("history-field").value;
  const scope = element<HTMLSelectElement>("history-scope").value;
  const events = selectEvents(index, route, query, descending, field, scope);
  const count = element("count");
  count.hidden = false;
  count.textContent = events.length.toLocaleString();
  const sort = element("sort");
  sort.hidden = false;
  sort.textContent = descending ? "Date ↓" : "Date ↑";
  const none = element("none");
  none.hidden = events.length > 0;
  none.textContent = query || field || scope
    ? "No matching events."
    : "No " + page.name.toLowerCase() + " yet.";
  renderRows(
    events,
    (event) => eventRow(event, index, actions, page.nid),
    element("rows"),
    element<HTMLButtonElement>("more-history"),
    initialRows,
  );
}

function renderRows(
  events: Event[],
  row: (event: Event) => HTMLElement,
  rows: HTMLElement,
  more: HTMLButtonElement,
  initialRows = 0,
) {
  rows.replaceChildren();
  let shown = 0;
  observer?.unobserve(more);
  function next() {
    const batch = events.slice(shown, Math.max(shown + 80, initialRows));
    rows.append(...batch.map(row));
    shown += batch.length;
    more.hidden = shown === events.length;
    if (more.hidden) observer?.unobserve(more);
    else {
      more.textContent = "Show more · " + shown.toLocaleString() + " of " +
        events.length.toLocaleString();
    }
  }
  next();
  more.onclick = next;
  if (!more.hidden) observer?.observe(more);
}

// Keep the full log independent of the charts' time ranges and refresh timer.
// Wait until the first expansion to sort and render the library's touches.
export function touchHistory(actions: Actions) {
  const panel = node("details", undefined, "paper touch-history");
  const summary = node("summary", "Touches");
  const search = input("", "Search titles, notes or IDs");
  search.type = "search";
  search.setAttribute("aria-label", "Search touches by title, touch note, claim note or note ID");
  const box = node("label", undefined, "search");
  box.append(search);
  const rows = node("div");
  const more = node("button", "Show more", "more-history");
  more.type = "button";
  more.hidden = true;
  const none = node("p");
  none.setAttribute("role", "status");
  const sort = node("button", "Date ↓");
  sort.type = "button";
  sort.title = "Change date order";
  const header = node("div", undefined, "columns");
  header.append(box, sort);
  panel.append(summary, header, rows, more, none);

  let descending = true;
  let index: Index;
  let rendered = false;
  function show() {
    const query = search.value.trim().toLocaleLowerCase();
    const events = selectEvents(index, "#touches", query, descending, "", "");
    const matches = query ? events.length.toLocaleString() + " of " : "";
    summary.textContent = "Touches · " + matches + index.data.touches.length.toLocaleString();
    none.hidden = events.length > 0;
    none.textContent = query ? "No matching touches." : "No touches yet.";
    sort.textContent = descending ? "Date ↓" : "Date ↑";
    renderRows(events, (event) => eventRow(event, index, actions), rows, more);
    rendered = true;
  }
  search.oninput = show;
  sort.onclick = () => {
    descending = !descending;
    show();
  };
  panel.ontoggle = () => {
    if (panel.open && !rendered) show();
  };
  function update(next: Index) {
    if (index === next) return;
    index = next;
    summary.textContent = "Touches · " + index.data.touches.length.toLocaleString();
    if (panel.open) show();
    else if (rendered) {
      observer?.unobserve(more);
      rows.replaceChildren();
      more.onclick = null;
      more.hidden = true;
      rendered = false;
    }
  }
  return { panel, update };
}
