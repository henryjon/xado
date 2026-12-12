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
