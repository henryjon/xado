import type { Index } from "./storage.ts";
import type { FitProgress } from "./model.ts";
import type { Comparison } from "./history.ts";
import { indexLibrary } from "./storage.ts";
import type { RankedTournament, Request, Result, TournamentTotals } from "./competitions.ts";
import {
  applyFit,
  deferPriority,
  problem,
  rankTournaments,
  savedPriority,
  totalVariance,
  tournamentCache,
  tournamentTotals,
} from "./competitions.ts";
import { element, node } from "./ui.ts";

export interface Actions {
  go: (route: string) => void;
  save: (
    from: Index,
    change: (step?: SaveStep) => Index | Promise<Index>,
    invalidatesPriority?: boolean,
    action?:
      | "Add card"
      | "Edit card"
      | "Move cards"
      | "Delete card"
      | "Edit folder"
      | "Rate answer",
  ) => Promise<Index>;
}

let fitLog: ((line: string, issue: boolean) => void) | undefined;
export function setFitLog(log: typeof fitLog) {
  fitLog = log;
}

export type SaveStep = (stage: string, previousDetails?: string[]) => void;

export async function fit(
  request: Request,
  signal?: AbortSignal,
  step?: SaveStep,
  progress?: FitProgress,
): Promise<Result> {
  signal?.throwIfAborted();
  const started = performance.now();
  let stage = "starting the worker", failure = "failed";
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  let worker: Worker | undefined;

  function report(status: string, issue = false) {
    const ms = Math.round(performance.now() - started);
    fitLog?.(`Rate · ${status} · ${ms} ms`, issue);
  }

  try {
    const result = await new Promise<Result>((resolve, reject) => {
      worker = new Worker(new URL("./fit-worker.ts", import.meta.url), { type: "module" });
      // Starting a local worker is normally quick. Allow more time for large
      // tournaments on a phone, with a fresh deadline for each calculation.
      function waitForStep(ms: number) {
        clearTimeout(deadline);
        deadline = setTimeout(() => {
          failure = "timed out";
          reject(new Error("Timed out while " + stage + ". Try again."));
        }, ms);
      }
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      worker.onmessage = ({ data }) => {
        if (data?.phase === "fitting" || data?.phase === "choosing") {
          stage = data.phase === "fitting" ? "fitting the model" : "choosing a pair";
          step?.(data.phase === "fitting" ? "Priority fit" : "pair search", data.timing);
          waitForStep(60000);
        } else if (data?.progress) {
          const { stage, done, total } = data.progress;
          progress?.(stage, done, total);
        } else if (data?.result) {
          step?.("apply fit", data.timing);
          resolve(data.result);
        } else reject(new Error(data?.error || "No fitting result received. Try again."));
      };
      worker.onerror = worker.onmessageerror = () => {
        reject(new Error("The fitting worker could not run. Check Ready offline and reopen xado."));
      };
      waitForStep(10000);
      worker.postMessage({ ...request, measure: !!step, reportProgress: !!progress });
    });
    if (request.ask) report("pair search complete");
    return result;
  } catch (error) {
    if (signal?.aborted) report("stopped while " + stage);
    else report(failure + " while " + stage, true);
    throw error;
  } finally {
    clearTimeout(deadline);
    if (cancel) signal?.removeEventListener("abort", cancel);
    worker?.terminate();
  }
}

// Reuse the worker's joint fit inside Rate until the next change
// in eligibility. Recompute the variances at the current touch ages.
async function tournamentSummaries(index: Index, now: number) {
  const cache = tournamentCache(index, now);
  const task = cache.summaries ??= fit({
    input: problem(index, undefined, now),
    exclude: [],
    ask: false,
  }).then((result) => result.summaries);
  try {
    return await task;
  } catch (error) {
    if (cache.summaries === task) delete cache.summaries;
    throw error;
  }
}

export async function tournamentRankings(index: Index): Promise<{
  rows: RankedTournament[];
  at: number;
  total: TournamentTotals;
}> {
  const at = Date.now();
  if (index.data.info.model && !index.data.info.priorityPending) {
    const saved = savedPriority(index, at);
    if (!saved.missing) return saved;
  }
  const { until } = tournamentCache(index, at);
  const summaries = await tournamentSummaries(index, at);
  if (Date.now() >= until) return tournamentRankings(index);
  const rows = rankTournaments(summaries, at);
  return { rows, at, total: tournamentTotals(index, rows) };
}

// Compare both fits at the same instant, across every Priority tournament.
export async function withTotalVariance(index: Index, entry: Comparison, result: Result) {
  const sum = (summaries: Result["summaries"]) =>
    summaries.reduce((v, t) => v + totalVariance(t.entries, entry.at), 0);
  const before = sum(await tournamentSummaries(index, entry.at));
  const after = sum(result.summaries);
  return { ...entry, totalVariance: { before, after } };
}

export async function refit(index: Index, step?: SaveStep, progress?: FitProgress) {
  step?.("prepare Priority");
  const now = Date.now();
  const input = problem(index, undefined, now);
  step?.("worker start", [`${input.answers.length} comparisons`]);
  const result = await fit({ input, exclude: [], ask: false }, undefined, step, progress);
  return applyFit(index, result, undefined, now);
}

export function deleteComparison(index: Index, id: string) {
  const entry = index.comparisons.get(id);
  if (!entry) throw new Error("This comparison no longer exists.");
  const comparisons = index.data.comparisons.filter((c) => c.id !== id);
  const next = indexLibrary({ ...index.data, comparisons });
  return entry.archived ? next : deferPriority(next);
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
    if (fields.disabled || submitButton.disabled) return;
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
  return submitButton;
}
