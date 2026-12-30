import type { Index, Note } from "./storage.ts";
import { estimate } from "./storage.ts";
import { modeFor } from "./parameters.ts";
import { participants, ratingPool, tournamentFields } from "./competitions.ts";
import type { Distribution, Selection } from "./contract.ts";
import { bar, button, label, select } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { itemRoute, markTitle, node } from "./ui.ts";
import { itemTitle, tournamentLabel } from "./tree.ts";

type Cell = string | number | Note;
type Groups = Map<string, Cell[][]>;

function cellText(index: Index, value: Cell) {
  return typeof value === "object" ? itemTitle(index, value) : String(value);
}

function csvCell(index: Index, cell: Cell) {
  let value = cellText(index, cell);
  if (typeof cell === "number") return value;
  // Keep a user-entered title from turning into a spreadsheet formula.
  if (/^\s*[=+@-]/.test(value)) value = "'" + value;
  return '"' + value.replaceAll('"', '""') + '"';
}
function download(index: Index, headers: string[], groups: Groups) {
  const rows: Cell[][] = [["Tournament", ...headers]];
  for (const [name, values] of groups) {
    const tournament = tournamentLabel(index, name);
    for (const row of values) rows.push([tournament, ...row]);
  }
  const text = rows.map((row) => row.map((cell) => csvCell(index, cell)).join(",")).join("\r\n");
  const a = node("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = "xado-tournaments.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function tables(index: Index, headers: string[], groups: Groups, go: Actions["go"]) {
  const root = node("div");
  const options = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  if (!options.length) return node("p", "No participants.");
  const picker = select(options.map((name) => [name, tournamentLabel(index, name)]), options[0]);
  picker.disabled = options.length === 1;
  const wrap = node("div", undefined, "table-view");
  function draw() {
    const table = node("table"), head = node("tr");
    head.append(...headers.map((h) => node("th", h)));
    table.append(head);
    for (const row of groups.get(picker.value) ?? []) {
      const tr = node("tr", undefined, "tournament-entry");
      for (const v of row) {
        if (typeof v === "object") {
          // The title button's keyboard and pointer clicks bubble to the row.
          const title = node("button", itemTitle(index, v) || "Untitled", "match");
          title.type = "button";
          const cell = node("td", undefined, "entry-title");
          cell.append(markTitle(title, index, v));
          tr.append(cell);
          tr.onclick = () => go(itemRoute(index, v.id));
        } else {
          const text = typeof v === "number" && !Number.isInteger(v) ? v.toFixed(4) : String(v);
          tr.append(node("td", text));
        }
      }
      table.append(tr);
    }
    wrap.replaceChildren(table);
  }
  picker.onchange = draw;
  root.append(
    bar(
      label("Tournament", picker),
      button("Export all as CSV", () => download(index, headers, groups)),
    ),
    wrap,
  );
  draw();
  return root;
}
function groupedParticipants(index: Index, field: string, eligible: Set<number>) {
  const groups = new Map<string, Note[]>();
  for (const { nid, tournament } of participants(index, field, eligible)) {
    const name = index.folders.get(tournament)!.name;
    const group = groups.get(name) ?? [];
    group.push(index.sources.get(nid)!);
    groups.set(name, group);
  }
  return groups;
}

function samplingLogs(index: Index, field: string, d: Distribution) {
  const weights = new Map<number, number>();
  if (field === "Priority") {
    // Contract already computes the mass of each branch in its parent tournament.
    for (const table of d.tables) {
      for (const { item, log } of table.entries) weights.set(item.note.id, log);
    }
  } else {
    // A shared field can span several Priority tournaments. Sum only the leaf
    // probabilities, once per card, and stay in log space for rare outcomes.
    const { inheritedFrom } = index.layouts.get(field)!;
    for (const { item, log } of d.leaves) {
      const owner = inheritedFrom.get(item.folder.id);
      const nid = owner === undefined ? item.note.id : index.folders.get(owner)?.metadata?.id;
      if (nid === undefined || !Number.isFinite(log)) continue;
      const previous = weights.get(nid);
      weights.set(
        nid,
        previous === undefined
          ? log
          : Math.max(previous, log) + Math.log1p(Math.exp(-Math.abs(previous - log))),
      );
    }
  }
  return weights;
}

export function samplingTables(
  { index, items }: Selection,
  results: Map<string, Distribution>,
  sort: string,
  unrestricted: Distribution,
  go: Actions["go"],
) {
  const fields = tournamentFields(index);
  if (!fields.length) return node("p", "No fields.");
  const picker = select(
    fields.map((f) => [f, f]),
    fields.includes("Priority") ? "Priority" : fields[0],
  );
  picker.disabled = fields.length === 1;
  const root = node("div"), view = node("div");
  const columns = [...results.keys()];
  function show() {
    const field = picker.value;
    const ordered = [field, ...fields.filter((f) => f !== field)];
    const logs = new Map<string, Map<number, number>>();
    const eligible = new Set<number>();
    for (const [name, d] of new Map([["", unrestricted], ...results])) {
      const weights = samplingLogs(index, field, d);
      logs.set(name, weights);
      for (const nid of weights.keys()) eligible.add(nid);
    }
    const value = (note: Note, name: string) => logs.get(name)?.get(note.id) ?? -Infinity;
    const groups: Groups = new Map();
    for (const [name, rows] of groupedParticipants(index, field, eligible)) {
      rows.sort((a, b) =>
        value(b, sort) - value(a, sort) ||
        itemTitle(index, a).localeCompare(itemTitle(index, b))
      );
      groups.set(
        name,
        rows.map((note) => {
          const i = items.get(note.id)!;
          return [
            note,
            ...ordered.map((f) => !i.isFolder || modeFor(index, i.folder, f) ? i.values[f] : ""),
            ...columns.map((c) => Number.isFinite(value(note, c)) ? value(note, c) : "−∞"),
          ];
        }),
      );
    }
    const headers = ["Title", ...ordered, ...columns.map((c) => "ln P · " + c)];
    view.replaceChildren(tables(index, headers, groups, go));
  }
  picker.onchange = show;
  root.append(bar(label("Field", picker)), view);
  show();
  return root;
}
export function modelTables(index: Index, field: string, go: Actions["go"]) {
  const groups: Groups = new Map();
  for (const [name, notes] of groupedParticipants(index, field, ratingPool(index))) {
    const rows = notes.map((note) => {
      const fit = index.fits.get(field + "/" + note.id);
      const value = fit && estimate(fit, 0);
      return [0, value?.mean ?? "—", value?.sigma ?? "—", note];
    });
    rows.sort((a, b) =>
      Number(b[1]) - Number(a[1]) ||
      cellText(index, a[3]).localeCompare(cellText(index, b[3]))
    );
    rows.forEach((row, i) => row[0] = i + 1);
    groups.set(name, rows);
  }
  return tables(index, ["Rank", "Mu", "Sigma", "Title"], groups, go);
}
