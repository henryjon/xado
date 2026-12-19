import type { Index, Note } from "./storage.ts";
import { estimate } from "./storage.ts";
import { modeFor } from "./parameters.ts";
import { problem } from "./competitions.ts";
import type { Distribution, Item } from "./contract.ts";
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
export function samplingTables(
  index: Index,
  results: Map<string, Distribution>,
  sort: string,
  unrestricted: Distribution,
  go: Actions["go"],
) {
  const fields = Object.keys(index.data.info.fields);
  const columns = [...results.keys()];
  const items = new Map<string, Map<number, Item>>();
  const logs = new Map<string, Map<number, number>>();
  for (const [name, d] of new Map([["", unrestricted], ...results])) {
    const weights = new Map<number, number>();
    logs.set(name, weights);
    for (const t of d.tables) {
      if (!t.entries.length) continue;
      const rows = items.get(t.folder.name) ?? new Map<number, Item>();
      items.set(t.folder.name, rows);
      for (const { item, log } of t.entries) {
        rows.set(item.note.id, item);
        weights.set(item.note.id, log);
      }
    }
  }
  const value = (i: Item, name: string) => logs.get(name)?.get(i.note.id) ?? -Infinity;
  const groups: Groups = new Map();
  for (const [name, rows] of items) {
    const sorted = [...rows.values()].sort((a, b) =>
      value(b, sort) - value(a, sort) ||
      itemTitle(index, a.note).localeCompare(itemTitle(index, b.note))
    );
    groups.set(
      name,
      sorted.map((i) => [
        i.note,
        ...fields.map((f) => !i.isFolder || modeFor(index, i.folder, f) ? i.values[f] : ""),
        ...columns.map((c) => Number.isFinite(value(i, c)) ? value(i, c) : "−∞"),
      ]),
    );
  }
  return tables(index, ["Title", ...fields, ...columns.map((c) => "ln P · " + c)], groups, go);
}
export function modelTables(index: Index, field: string, go: Actions["go"]) {
  const groups: Groups = new Map();
  for (const player of problem(index, field).players) {
    if (!player.tournament) continue;
    const rows = groups.get(player.tournament) ?? [];
    const fit = index.fits.get(field + "/" + player.nid);
    const value = fit && estimate(fit, 0);
    rows.push([
      0,
      value?.mean ?? "—",
      value?.sigma ?? "—",
      index.sources.get(player.nid)!,
    ]);
    groups.set(player.tournament, rows);
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) =>
      Number(b[1]) - Number(a[1]) ||
      cellText(index, a[3]).localeCompare(cellText(index, b[3]))
    );
    rows.forEach((row, i) => row[0] = i + 1);
  }
  return tables(index, ["Rank", "Mu", "Sigma", "Title"], groups, go);
}
