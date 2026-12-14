import { home } from "./editor.ts";
import { itemRecurrence } from "./parameters.ts";
import type { Index, Note } from "./storage.ts";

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

export function markRecurring<T extends HTMLElement>(target: T, index: Index, note?: Note): T {
  if (!note) return target;
  const folder = index.folderSources.get(note.id);
  const { recurring } = itemRecurrence(
    index,
    folder ?? home(index, note),
    folder ? undefined : note,
  );
  if (recurring) {
    const mark = node("b", "∞", "recurring-mark");
    mark.title = "Recurring";
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", "Recurring");
    target.append(mark);
  }
  return target;
}

export function pair(label: string, value: string | HTMLElement) {
  const line = node("div");
  const dd = node("dd");
  dd.append(value || "—");
  line.append(node("dt", label), dd);
  return line;
}

export function raw(label: string, data: unknown) {
  const details = node("details");
  details.append(node("summary", label), node("pre", JSON.stringify(data, null, 2)));
  return details;
}

export const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
});
