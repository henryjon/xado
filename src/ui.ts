import { home } from "./editor.ts";
import { inactiveUntil } from "./contract.ts";
import { itemRecurrence, startsPriorityTournament } from "./parameters.ts";
import { folderLabel, itemNotes, urlField } from "./tree.ts";
import type { FolderNode } from "./tree.ts";
import type { Folder, Index, Note } from "./storage.ts";

export function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

export function node<T extends keyof HTMLElementTagNameMap>(
  tag: T,
  text?: string,
  className?: string,
) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

export function itemIcon(index: Index, item: Note | Folder) {
  const card = "schedules" in item;
  const tournament = !card && startsPriorityTournament(index, item.id);
  const image = node("img");
  image.src = card ? "./cards.svg" : tournament ? "./tournament.svg" : "./folder.svg";
  image.alt = card ? "Card" : tournament ? "Priority tournament folder" : "Folder";
  image.width = 26;
  image.height = 24;
  return image;
}

export function folderRoute(folder: FolderNode) {
  return folder.parent ? "#tree/" + folder.id : "#tree";
}

export function itemRoute(index: Index, nid: number) {
  const folder = index.folderSources.get(nid);
  return folder ? "#tree/" + folder.id : "#card/" + nid;
}

export function folderBreadcrumbs(parent: FolderNode | null, visit: (route: string) => void) {
  const buttons = [];
  for (let folder = parent; folder; folder = folder.parent) {
    const button = node("button", folder.parent ? folder.name : "Tree");
    const route = folderRoute(folder);
    button.onclick = () => visit(route);
    buttons.push(button);
  }
  return buttons.reverse();
}

function clearInactive(target: HTMLElement) {
  target.removeAttribute("data-inactive-until");
  target.removeAttribute("aria-description");
}

// History keeps its original titles. Only the availability marker is current.
export function markActivity<T extends HTMLElement>(
  target: T,
  index: Index,
  item?: Note | Folder,
): T {
  const until = item ? inactiveUntil(index, item) : 0;
  if (until > Date.now()) {
    target.setAttribute("data-inactive-until", String(until));
    target.setAttribute(
      "aria-description",
      until === Infinity ? "Inactive · Live" : "Inactive until " + timestamp.format(until),
    );
  } else if (target.dataset?.inactiveUntil) clearInactive(target);
  return target;
}

export function refreshActivity(now = Date.now()) {
  for (const label of document.querySelectorAll<HTMLElement>("[data-inactive-until]")) {
    if (Number(label.dataset.inactiveUntil) <= now) clearInactive(label);
  }
}

export function markTitle<T extends HTMLElement>(target: T, index: Index, item?: Note | Folder): T {
  markActivity(target, index, item);
  const note = item && "schedules" in item ? item : item?.metadata;
  if (!note) return target;
  const folder = index.folderSources.get(note.id);
  const { recurring } = itemRecurrence(
    index,
    folder ?? home(index, note),
    folder ? undefined : note,
  );
  function marker(label: string, text: string, className: string) {
    const mark = node("b", text, className);
    mark.title = label;
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", label);
    target.append(mark);
  }
  if (recurring) marker("Recurring", "∞", "recurring-mark");
  if (index.pendingClaims.has(note.id)) marker("Live", "", "live-mark");
  return target;
}

export function cardTable(label: string, style: string, columns: string[]) {
  const wrap = node("div", undefined, "table-view");
  const table = node("table", undefined, style);
  table.setAttribute("aria-label", label);
  const head = node("thead"), headers = node("tr"), body = node("tbody");
  for (const name of columns) {
    const header = node("th", name);
    header.scope = "col";
    headers.append(header);
  }
  head.append(headers);
  table.append(head, body);
  wrap.append(table);
  return { wrap, body };
}

const shortDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "short" });
const clockTime = new Intl.DateTimeFormat("en-GB", { timeStyle: "medium", hourCycle: "h23" });

export function dateTimeCell(at?: number) {
  if (at === undefined) return node("td", "Unknown", "sub");
  const cell = node("td");
  const time = node("time", shortDate.format(at));
  time.dateTime = new Date(at).toISOString();
  time.append(" ", node("span", clockTime.format(at)));
  cell.append(time);
  return cell;
}

export function editLabel(label: string, edit: () => void) {
  const control = node("button", label, "edit-label");
  control.type = "button";
  control.setAttribute("aria-label", "Edit " + label);
  control.onclick = edit;
  return control;
}

export function pair(label: string, value: string | HTMLElement, edit?: () => void) {
  const line = node("div");
  const dd = node("dd");
  dd.append(value || "—");
  const dt = node("dt");
  if (edit) {
    dt.append(editLabel(label, edit));
    line.className = "editable-field";
    dd.onclick = (event) => {
      if ((event.target as HTMLElement).closest("a") || document.getSelection()?.toString()) return;
      edit();
    };
  } else dt.textContent = label;
  line.append(dt, dd);
  return line;
}

export function tagDisplay(
  index: Index,
  parentId: number | null,
  own: string[] = [],
  inline = false,
) {
  const container = inline ? "span" : "div";
  const list = node(container);
  const chip = (tag: string) => node("span", tag, "tag");
  for (const tag of own) list.append(chip(tag));
  const sources = parentId === null ? undefined : index.tree.byId.get(parentId)?.tagSources;
  const groups = new Map<Folder, HTMLElement>();
  for (const [tag, source] of sources ?? []) {
    if (own.includes(tag)) continue;
    let group = groups.get(source);
    if (!group) {
      group = node(container, undefined, "inherited-tags");
      group.append(
        node(
          container,
          "Inherited from " + folderLabel(index, source),
          inline ? "tag-source" : "sub",
        ),
      );
      groups.set(source, group);
      list.append(group);
    }
    group.append(chip(tag));
  }
  return list;
}

export type CardField = "Title" | "Folder" | "Tags" | "Maction" | "Notes" | "URL" | "Domain";

export function detailFields(note: Note, isFolder: boolean, edit?: (field: CardField) => void) {
  // Keep the two card text fields together regardless of storage order.
  const values = isFolder ? note.fields : {
    Maction: "",
    Notes: "",
    [urlField(note)]: "",
    Domain: "",
    ...note.fields,
  };
  const rows = [];
  for (const [key, value] of Object.entries(values)) {
    if (key === "Title") continue;
    const name = key.toLowerCase() === "url" ? "URL" : key;
    const content = name === "URL" ? webLink(value) : name === "Notes" ? itemNotes(note) : value;
    const editable = name === "Maction" || name === "Notes" || name === "URL" || name === "Domain";
    rows.push(pair(name, content, editable && edit && !isFolder ? () => edit(name) : undefined));
  }
  return rows;
}

// Fixed decimals even for magnitudes where Number.toFixed switches to exponents.
function scoreFormat(digits: number) {
  return new Intl.NumberFormat("en-GB", {
    useGrouping: false,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
export const cardScoreFormat = scoreFormat(3);
export const homeScoreFormat = scoreFormat(4);

export function scoreLabel(score: number, label = "Score") {
  const rounded = Number(score.toPrecision(4));
  const value = String(Number.isFinite(rounded) ? rounded : score);
  const text = node("small", label ? label + " " + value : value, "card-score");
  text.title = String(score);
  return text;
}

export function webLink(value: string) {
  // Some URLs still have HTML-escaped separators between query parameters.
  const text = value.trim().replace(/&amp;(?=[^&=#?\s]+=)/g, "&");
  if (!/^https?:\/\//i.test(text)) return value;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return value;
  }
  if (url.username || url.password) return value;
  const link = node("a", text, "web-link");
  link.href = url.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

export function raw(label: string, data: unknown) {
  const details = node("details");
  details.append(node("summary", label), node("pre", JSON.stringify(data, null, 2)));
  return details;
}

export const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
});
