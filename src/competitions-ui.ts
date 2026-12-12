import type { Actions } from "./actions.ts";
import { bar, button, details, fit, message, panel, refit } from "./actions.ts";
import { answer, applyFit, problem } from "./competitions.ts";
import type { Result } from "./competitions.ts";
import { ageLabel } from "./questions.ts";
import type { Question } from "./questions.ts";
import { edit } from "./edit-ui.ts";
import { home } from "./editor.ts";
import { modelTables } from "./tables.ts";
import type { Index } from "./storage.ts";
import { node, timestamp } from "./ui.ts";

function outcomes(p: number[], lower: boolean) {
  return ["A", "B", "Draw"].map((label, i) => {
    const v = p[lower && i < 2 ? 1 - i : i];
    return label + " " + (100 * v).toFixed(1) + "%";
  }).join(" · ");
}
function changes(index: Index, after: Question, before: Question, lower: boolean, choice: string) {
  const score = (s: Question["first"]) =>
    s.mu.toFixed(3) + " ± " + Math.sqrt(s.variance).toFixed(3);
  const interval = (q: Question, i: number) =>
    q.intervals[i].map((v) => (v * 100).toFixed(1) + "%").join("–");
  const lines = ["Chose " + (choice === "first" ? "A" : choice === "second" ? "B" : "a draw")];
  for (const side of ["first", "second"] as const) {
    const s = before[side];
    lines.push(
      (side === "first" ? "A" : "B") + " · " + index.sources.get(s.nid)!.title + " · " +
        ageLabel(s.days),
      score(s) + " → " + score(after[side]),
    );
  }
  lines.push(
    "",
    "Fitted probabilities",
    outcomes(before.fitted, lower) + " → " + outcomes(after.fitted, lower),
    "",
    "With uncertainty",
    outcomes(before.probabilities, lower) + " → " + outcomes(after.probabilities, lower),
    "",
    "90% probability intervals",
  );
  for (const [i, name] of ["A", "B", "Draw"].entries()) {
    const j = lower && i < 2 ? 1 - i : i;
    lines.push(name + " · " + interval(before, j) + " → " + interval(after, j));
  }
  lines.push(
    "Remaining information · " + before.gain.toFixed(4) + " → " + after.gain.toFixed(4) + " nats",
  );
  return lines.join("\n");
}
export function competitionsView(root: HTMLElement, actions: Actions) {
  let active = "", count = 0, excluded: string[] = [];
  let feedback = "", progress = "", error = "";
  let question: Question | null = null;
  let current: Index;
  let saving = false;
  let generation = 0;
  async function ask(index: Index, skip?: Question) {
    const token = ++generation;
    progress = "Fitting " + active + " and choosing a pair…";
    error = "";
    question = null;
    render(index);
    try {
      const ignore = skip ? [...excluded, skip.key] : excluded;
      const result = await fit({
        field: active,
        input: problem(index, active),
        exclude: ignore,
        ask: true,
      });
      if (token !== generation) return;
      excluded = ignore;
      question = result.question;
    } catch (e) {
      if (token === generation) error = message(e);
    }
    if (token === generation) {
      progress = "";
      render(index);
    }
  }
  async function record(index: Index, q: Question, choice: "first" | "second" | "draw") {
    if (progress || question !== q || current !== index) return;
    const field = active;
    const entry = answer(index, field, q, choice);
    const ignore = [...excluded, q.key];
    const more = (count + 1) % 5 !== 0;
    saving = true;
    progress = "Saving answer and refitting " + field + "…";
    error = "";
    render(index);
    try {
      let result: Result;
      const next = await actions.save(index, async () => {
        result = await fit({
          field,
          input: problem(index, field, entry),
          exclude: ignore,
          ask: more,
          previous: q,
        });
        return applyFit(index, result, entry);
      });
      current = next;
      question = result!.question;
      count++;
      excluded = ignore;
      feedback = changes(
        index,
        result!.updated!,
        q,
        !!next.data.info.fields[field].selected_is_lower,
        choice,
      );
    } catch (e) {
      error = message(e);
      if (current !== index) question = null;
    } finally {
      progress = "";
      saving = false;
      render(current);
    }
  }
  function reset() {
    generation++;
    count = 0;
    active = "";
    excluded = [];
    feedback = "";
    progress = "";
    error = "";
    question = null;
  }
  function render(index: Index) {
    if (current && current !== index && !saving && active) {
      current = index;
      feedback = "";
      void ask(index);
      return;
    }
    current = index;
    const info = index.data.info;
    root.replaceChildren(node("h1", "Competitions"));
    if (error) root.append(node("p", error, "notice"));
    if (progress) {
      const status = node("p", progress);
      status.setAttribute("role", "status");
      root.append(status);
      if (!saving) {
        root.append(button("Stop", () => {
          reset();
          render(index);
        }));
      }
      return;
    }
    if (!active) {
      if (!info.settings) {
        root.append(
          node(
            "p",
            "Sync or restore a full backup with your settings before fitting historical Priority comparisons.",
          ),
          button("Settings", () => actions.go("#settings")),
        );
      }
      const fields = Object.keys(info.fields);
      for (const field of fields) {
        const config = info.fields[field], model = info.models?.[field];
        const n = model?.count ??
          index.data.comparisons.filter((c) => !c.archived && c.field === field).length;
        const box = panel(field);
        box.append(
          node("p", config.question || "Which is higher?"),
          node(
            "div",
            n + " comparisons" +
              (model
                ? " · Refit " + timestamp.format(model.at) + " · Loss " + model.loss.toFixed(5)
                : ""),
            "sub",
          ),
        );
        box.append(bar(button("Start " + field, () => {
          active = field;
          return ask(index);
        }, "action primary")));
        const charts = details("Tournament tables");
        charts.ontoggle = () => {
          if (charts.open && charts.childElementCount === 1) {
            try {
              charts.append(
                node("p", "Mean and standard deviation at touch age zero."),
                modelTables(index, field),
              );
            } catch (e) {
              charts.append(node("p", message(e)));
            }
          }
        };
        box.append(charts);
        root.append(box);
      }
      root.append(button("Refit all fields", async () => {
        saving = true;
        progress = "Refitting all fields…";
        error = "";
        render(index);
        try {
          await actions.save(index, () => refit(index, fields));
        } catch (e) {
          error = message(e);
        } finally {
          progress = "";
          saving = false;
          render(current);
        }
      }));
      return;
    }
    const q = question;
    const config = info.fields[active];
    const lower = !!config.selected_is_lower;
    root.append(
      bar(
        node("strong", active + " · " + count + " answered"),
        button("End session", () => {
          reset();
          render(index);
        }),
      ),
    );
    if (feedback) {
      root.append(details("Last answer saved · model refitted", node("p", feedback, "body-text")));
    }
    if (!q) {
      if (count && count % 5 === 0 && !error) {
        root.append(
          node("p", "Round complete."),
          button("Continue", () => ask(index), "action primary"),
        );
      } else if (error) root.append(button("Retry", () => ask(index)));
      else root.append(node("p", "No new pairs available in this session."));
      return;
    }
    root.append(
      node("h2", config.question || "Which is higher?"),
      node("div", q.tournament, "sub"),
    );
    if (q.first.days !== null || q.second.days !== null) {
      root.append(node("p", "Assume the touch ages shown for this comparison."));
    }
    const choices = node("div", undefined, "choices");
    for (const side of ["first", "second"] as const) {
      const { nid, days } = q[side];
      const note = index.sources.get(nid)!;
      const folder = index.folderSources.get(nid);
      const card = !folder ? index.data.cards.find((c) => c.nid === nid) : undefined;
      const deck = folder ?? home(index, card!);
      const box = panel();
      const letter = side === "first" ? "A" : "B";
      box.append(
        node("div", (folder ? "Folder · " : "") + deck.name, "sub"),
        node("h2", note.title || "Untitled"),
      );
      if (days !== null) box.append(node("strong", ageLabel(days), "age"));
      if (note.body || note.fields.Notes) {
        box.append(node("p", note.body || note.fields.Notes, "body-text"));
      }
      box.append(
        bar(
          button("Choose " + letter, () => record(index, q, side), "action primary"),
          button("Edit", () => edit(index, actions, deck, card, !!folder)),
        ),
      );
      choices.append(box);
    }
    root.append(
      choices,
      bar(button("Draw", () => record(index, q, "draw")), button("Skip", () => ask(index, q))),
    );
    const diagnostics = details(
      "Prediction · " + q.gain.toFixed(4) + " nats",
      node("p", "Fit only · " + outcomes(q.fitted, lower)),
      node("p", "With uncertainty · " + outcomes(q.probabilities, lower)),
      node("p", "Draw logit · " + q.draw.toFixed(4)),
      node(
        "p",
        lower ? "Your choice records the lower score." : "Your choice records the higher score.",
      ),
    );
    for (const [i, side] of [q.first, q.second].entries()) {
      const interval = q.intervals[lower ? 1 - i : i];
      diagnostics.append(
        node(
          "p",
          (i ? "B" : "A") + " · " + side.mu.toFixed(4) + " ± " +
            Math.sqrt(side.variance).toFixed(4) +
            (side.decay === null ? "" : " · Mean decay " + side.decay.toFixed(3) + " days") +
            " · 90% interval " + interval.map((v) => (100 * v).toFixed(1) + "%").join("–"),
        ),
      );
    }
    root.append(diagnostics);
  }
  return render;
}
