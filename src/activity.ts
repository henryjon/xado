import type { Index } from "./storage.ts";
import { bar, button, deleteComparison } from "./actions.ts";
import type { Actions } from "./actions.ts";
import type { Comparison, Participant, Touch } from "./history.ts";
import { ageLabel } from "./questions.ts";
import { folderPath, itemTitle } from "./tree.ts";
import { element, node, pair, raw, scoreLabel, timestamp } from "./ui.ts";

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

let observer: IntersectionObserver | undefined;

export function prepareActivity(
  index: Index | null,
  route: string,
  saved?: { field: string; scope: string },
) {
  observer?.disconnect();
  observer = undefined;
  const more = element<HTMLButtonElement>("more-history");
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

function eventTitle(index: Index, p: Participant | Touch) {
  // Recorded titles are snapshots, including any literal path-like text.
  if (p.title) return p.title;
  const source = index.sources.get(p.nid);
  return source ? itemTitle(index, source) : "Note " + p.nid;
}

function eventDetails(event: Event, index: Index, actions: Actions) {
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
    if (event.score !== undefined) fields.append(pair("Score at touch", String(event.score)));
  } else {
    const side = (name: string, p: Participant) => {
      fields.append(
        pair(name, eventTitle(index, p)),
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
  if (!("nid" in event)) {
    const remove = button("Delete comparison", async () => {
      const names = "“" + eventTitle(index, event.first) + "” and “" +
        eventTitle(index, event.second) + "”";
      if (
        !confirm(
          "Delete the " + event.field + " comparison between " + names + " from " +
            itemTime.format(event.at) +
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

const itemTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium" });

function eventRow(event: Event, index: Index, actions: Actions, nid?: number) {
  const details = node("details", undefined, "event");
  const summary = node("summary");
  const line = node("span", undefined, "event-meta");
  const time = node("time", (nid === undefined ? timestamp : itemTime).format(event.at));
  time.dateTime = new Date(event.at).toISOString();
  if ("nid" in event) {
    line.append(node("span", event.source, "event-label"));
    if (event.score !== undefined) line.append(scoreLabel(event.score));
    line.append(time);
    const title = eventTitle(index, event);
    summary.append(line, node("span", title.replace(/<br\s*\/?>/gi, " "), "event-title"));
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
        title,
        node("small", ageLabel(participant.days), "touch-age"),
      );
      summary.append(row);
    }
  }
  details.append(summary);
  details.ontoggle = () => {
    if (details.open && details.children.length === 1) {
      details.append(eventDetails(event, index, actions));
    }
  };
  return details;
}

// The log retains the original source and title. Include any additional times
// kept on the item for scoring, without changing the stored history.
function itemTouches(index: Index, nid: number): Touch[] {
  const events = index.data.touches.filter((t) => t.nid === nid);
  const note = index.sources.get(nid);
  if (note) {
    for (const at of new Set(note.touches)) {
      const id = nid + "/" + at;
      if (!index.touches.has(id)) {
        events.push({ id, nid, at, title: itemTitle(index, note), source: "Library" });
      }
    }
  }
  return events;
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
    ? (page.nid === undefined ? index.data.touches : itemTouches(index, page.nid)).filter(matches)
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
  const rows = element("rows");
  rows.replaceChildren();
  const more = element<HTMLButtonElement>("more-history");
  let shown = 0;
  observer?.disconnect();
  observer = undefined;
  function next() {
    const batch = events.slice(shown, Math.max(shown + 80, initialRows));
    rows.append(...batch.map((event) => eventRow(event, index, actions, page.nid)));
    shown += batch.length;
    more.hidden = shown === events.length;
    if (more.hidden) observer?.disconnect();
    else {
      more.textContent = "Show more · " + shown.toLocaleString() + " of " +
        events.length.toLocaleString();
    }
  }
  next();
  more.onclick = next;
  if (!more.hidden && typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && more.onclick === next) next();
    }, { rootMargin: "500px" });
    observer.observe(more);
  }
}
