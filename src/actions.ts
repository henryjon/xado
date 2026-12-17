import type { Index } from "./storage.ts";
import type { Comparison } from "./history.ts";
import { indexLibrary } from "./storage.ts";
import type { RankedTournament, Request, Result } from "./competitions.ts";
import {
  applyFit,
  problem,
  rankTournaments,
  totalVariance,
  tournamentCache,
} from "./competitions.ts";
import { element, node } from "./ui.ts";

export interface Actions {
  go: (route: string) => void;
  save: (from: Index, change: () => Index | Promise<Index>, refit?: string[]) => Promise<Index>;
}

export function fit(request: Request): Promise<Result> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./fit-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = worker.onmessageerror = () => {
      worker.terminate();
      reject(new Error("The fitting worker could not run. Check Ready offline and reopen xado."));
    };
    worker.postMessage(request);
  });
}

// Recover the joint uncertainty in the worker without writing to the library.
// Run fields sequentially to bound memory, especially on phones.
async function tournamentSummaries(index: Index, now: number, progress?: (field: string) => void) {
  const { fields, until } = tournamentCache(index, now);
  const totals = new Map<string, Result["summaries"]>();
  const failures: string[] = [];
  for (const field of Object.keys(index.data.info.fields)) {
    progress?.(field);
    let task = fields.get(field);
    try {
      if (!task) {
        task = fit({
          field,
          input: problem(index, field, undefined, now),
          exclude: [],
          ask: false,
        }).then((result) => result.summaries);
        fields.set(field, task);
      }
      totals.set(field, await task);
    } catch (e) {
      if (fields.get(field) === task) fields.delete(field);
      failures.push(field + " · " + message(e));
    }
  }
  return { totals, failures, until };
}

export async function tournamentRankings(
  index: Index,
  progress?: (field: string) => void,
): Promise<{ rows: RankedTournament[]; failures: string[]; at: number }> {
  const at = Date.now();
  const { totals, failures, until } = await tournamentSummaries(index, at, progress);
  if (Date.now() >= until) return tournamentRankings(index, progress);
  return { rows: rankTournaments(totals, at), failures, at };
}

// Evaluate both sides at the answer time. A refit can change other tournaments
// in the same field, while every other field keeps its cached covariance.
export async function withTotalVariance(index: Index, entry: Comparison, result: Result) {
  const { totals, failures } = await tournamentSummaries(index, entry.at);
  // A failure in an unrelated field must not lose the answer or log a partial sum.
  if (failures.length) return entry;
  const sum = (summaries: Result["summaries"]) =>
    summaries.reduce((v, t) => v + totalVariance(t.entries, entry.at), 0);
  let unchanged = 0;
  for (const [field, summaries] of totals) {
    if (field !== result.field) unchanged += sum(summaries);
  }
  const before = unchanged + sum(totals.get(result.field)!);
  const after = unchanged + sum(result.summaries);
  return { ...entry, totalVariance: { before, after } };
}

export async function refit(index: Index, fields: string[]) {
  const now = Date.now();
  for (const field of fields) {
    const result = await fit({
      field,
      input: problem(index, field, undefined, now),
      exclude: [],
      ask: false,
    });
    index = applyFit(index, result, undefined, now);
  }
  return index;
}

// Build the replacement library before save commits it. A failed model fit
// must leave both the old comparison and its fitted parameters in place.
export async function deleteComparison(index: Index, id: string) {
  const entry = index.comparisons.get(id);
  if (!entry) throw new Error("This comparison no longer exists.");
  const comparisons = index.data.comparisons.filter((c) => c.id !== id);
  const next = indexLibrary({ ...index.data, comparisons });
  if (entry.archived || !Object.hasOwn(index.data.info.fields, entry.field)) return next;
  return await refit(next, [entry.field]);
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "Could not save changes. Try again.";
}
export function button(label: string, action: () => unknown, style = "action") {
  const b = node("button", label, style);
  b.type = "button";
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      await action();
    } catch (error) {
      alert(message(error));
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
export function bar(...items: HTMLElement[]) {
  const row = node("div", undefined, "tools");
  row.append(...items);
  return row;
}
export function panel(title?: string) {
  const block = node("section", undefined, "paper panel");
  if (title) block.append(node("h2", title));
  return block;
}
export function details(label: string, ...content: HTMLElement[]) {
  const el = node("details");
  el.append(node("summary", label), ...content);
  return el;
}
export function label(text: string, input: HTMLElement) {
  const el = node("label", text, "control");
  el.append(input);
  return el;
}
export function input(value = "", placeholder = "") {
  const el = node("input");
  el.value = value;
  el.placeholder = placeholder;
  el.autocomplete = "off";
  return el;
}
export function area(value: string, rows = 4) {
  const el = node("textarea");
  el.value = value;
  el.rows = rows;
  return el;
}
export function toggle(text: string, value: boolean) {
  const el = input();
  el.type = "checkbox";
  el.checked = value;
  const control = node("label", undefined, "check");
  control.append(el, text);
  return { el, control };
}
export function switchControl(text: string, checked: boolean) {
  const control = node("label", undefined, "switch");
  const el = node("input");
  el.type = "checkbox";
  el.setAttribute("role", "switch");
  el.checked = checked;
  control.append(node("span", text), el);
  return { el, control };
}
export function segmentedOptions(name: string) {
  const control = node("div", undefined, "segmented-options");
  function option(value: string, text: string, checked: boolean) {
    const radio = node("input");
    radio.type = "radio";
    radio.name = name;
    radio.value = value;
    radio.checked = checked;
    const choice = node("label");
    choice.append(radio, node("span", text));
    control.append(choice);
    return radio;
  }
  return { control, option };
}
export function select(options: [string | number, string][], value?: string | number) {
  const el = node("select");
  for (const [v, text] of options) {
    const o = node("option", text);
    o.value = String(v);
    el.append(o);
  }
  if (value !== undefined) el.value = String(value);
  return el;
}
export function modal(
  title: string,
  controls: HTMLElement[],
  submit: () => unknown,
  caption = "Save",
  extra?: HTMLButtonElement,
) {
  const dialog = element<HTMLDialogElement>("edit-dialog");
  const form = node("form"), fields = node("fieldset");
  const status = node("p", undefined, "notice");
  status.setAttribute("role", "status");
  const submitButton = node("button", caption, "action primary");
  submitButton.type = "submit";
  const buttons = bar(submitButton, button("Cancel", () => dialog.close()));
  if (extra) buttons.append(extra);
  fields.append(...controls, status, buttons);
  form.append(fields);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (fields.disabled) return;
    fields.disabled = true;
    status.textContent = "Saving…";
    try {
      await submit();
      dialog.close();
    } catch (error) {
      status.textContent = message(error);
    } finally {
      fields.disabled = false;
    }
  };
  dialog.oncancel = (e) => {
    if (fields.disabled) e.preventDefault();
  };
  dialog.onclose = () => dialog.replaceChildren();
  const heading = node("h2", title);
  heading.id = "edit-heading";
  dialog.replaceChildren(heading, form);
  dialog.showModal();
}
