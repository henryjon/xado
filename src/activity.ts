import type { Index } from "./storage.ts";
import type { Comparison, Participant, Touch } from "./history.ts";
import { folderPath } from "./tree.ts";
import { element, node, pair, raw, timestamp } from "./ui.ts";

export function activityName(route: string) {
  return route === "#touches" ? "Touches" : route === "#comparisons" ? "Comparisons" : "";
}

let observer: IntersectionObserver | undefined;

export function prepareActivity(index: Index | null, route: string) {
  observer?.disconnect();
  observer = undefined;
  const more = element<HTMLButtonElement>("more-history");
  more.hidden = true;
  more.onclick = null;
  const fields = element<HTMLSelectElement>("history-field");
  const compare = route === "#comparisons";
  element("history-filters").hidden = !compare;
  fields.replaceChildren();
  element<HTMLSelectElement>("history-scope").value = "";
  if (compare && index) {
    for (const field of ["", ...[...new Set(index.data.comparisons.map((c) => c.field))].sort()]) {
      const option = node("option", field || "All fields");
      option.value = field;
      fields.append(option);
    }
    fields.value = "";
  }
}

type Event = Touch | Comparison;

function eventTitle(index: Index, p: Participant | Touch) {
  const title = p.title || index.sources.get(p.nid)?.title || "Note " + p.nid;
  if (index.notes.has(p.nid)) return title;
  return folderPath(index, title) || "Top level";
}

function eventDetails(event: Event, index: Index) {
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
  if ("legacy" in event && event.legacy) {
    panel.append(raw("Original ratings and titles", event.legacy));
  }
  return panel;
}

function eventRow(event: Event, index: Index) {
  const details = node("details", undefined, "event");
  const summary = node("summary");
  const line = node("span", undefined, "event-meta");
  const time = node("time", timestamp.format(event.at));
  time.dateTime = new Date(event.at).toISOString();
  if ("nid" in event) {
    line.append(node("span", event.source, "event-label"), time);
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
      row.append(node("small", text), node("span", eventTitle(index, participant)));
      summary.append(row);
    }
  }
  details.append(summary);
  details.ontoggle = () => {
    if (details.open && details.children.length === 1) details.append(eventDetails(event, index));
  };
  return details;
}

export function selectEvents(
  index: Index,
  route: string,
  query: string,
  descending: boolean,
  field: string,
  scope: string,
) {
  const matches = (n: Participant | Touch) =>
    !query || n.title.toLocaleLowerCase().includes(query) ||
    String(n.nid).includes(query) ||
    !!index.sources.get(n.nid)?.title.toLocaleLowerCase().includes(query);
  const events: Event[] = route === "#touches"
    ? index.data.touches.filter(matches)
    : index.data.comparisons.filter((c) =>
      (!field || field === c.field) &&
      (!scope || c.archived === (scope === "archived")) && (matches(c.first) || matches(c.second))
    );
  return events.sort((a, b) => (descending ? -1 : 1) * (a.at - b.at || a.id.localeCompare(b.id)));
}

export function renderActivity(index: Index, route: string, query: string, descending: boolean) {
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
    : "No " + activityName(route).toLowerCase() + " yet.";
  const rows = element("rows");
  rows.replaceChildren();
  const more = element<HTMLButtonElement>("more-history");
  let shown = 0;
  observer?.disconnect();
  observer = undefined;
  function next() {
    const batch = events.slice(shown, shown + 80);
    rows.append(...batch.map((event) => eventRow(event, index)));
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
