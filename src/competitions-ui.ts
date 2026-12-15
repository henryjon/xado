import type { Actions } from "./actions.ts";
import { bar, button, details, fit, label, message, panel, refit, select } from "./actions.ts";
import {
  answer,
  applyFit,
  cardTournament,
  problem,
  rankTournaments,
  ratingPool,
  ratingsPerRound,
  ratingWindowMs,
  uncertaintyPower,
} from "./competitions.ts";
import type { RankedTournament, Result } from "./competitions.ts";
import { cardLockouts, nextUnlockAt } from "./contract.ts";
import { ageLabel } from "./questions.ts";
import type { Question } from "./questions.ts";
import { edit } from "./edit-ui.ts";
import { home } from "./editor.ts";
import { modelTables } from "./tables.ts";
import type { Index, Note } from "./storage.ts";
import { folderLabel, itemNotes, itemTitle, tournamentLabel } from "./tree.ts";
import { markTitle, node, timestamp } from "./ui.ts";

export function ratePage(route: string) {
  const match = /^#competitions(?:\/([1-9]\d*))?$/.exec(route);
  if (!match) return;
  const nid = match[1] ? Number(match[1]) : undefined;
  if (nid !== undefined && !Number.isSafeInteger(nid)) return;
  return { nid };
}

export function rateShortcut(root: HTMLElement, event: KeyboardEvent) {
  if (
    event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey
  ) {
    return;
  }
  const key = event.key === " " ? "Space" : event.key.toUpperCase();
  if (key !== "A" && key !== "B" && key !== "Space") return;
  const focus = document.activeElement;
  if (
    document.querySelector("dialog[open]") ||
    focus?.closest("input, textarea, select, [contenteditable]")
  ) return;
  // Keep normal Space activation for controls such as Edit, Skip and details.
  if (key === "Space" && focus?.closest("button:not([aria-keyshortcuts]), summary, a")) return;
  const choice = root.querySelector<HTMLButtonElement>(`button[aria-keyshortcuts="${key}"]`);
  if (!choice) return;
  event.preventDefault();
  if (!event.repeat) choice.click();
}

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
      (side === "first" ? "A" : "B") + " · " + itemTitle(index, index.sources.get(s.nid)!) + " · " +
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
function rankedList(
  index: Index,
  rows: RankedTournament[],
  start: (row: RankedTournament) => void,
) {
  const list = node("div", undefined, "paper uncertainty-list");
  const header = node("div", undefined, "uncertainty-row uncertainty-head");
  for (const title of ["Field", "Tournament", "Uncertainty", "Parameters"]) {
    header.append(node("span", title));
  }
  list.append(header);
  for (const row of rows) {
    const name = tournamentLabel(index, row.tournament);
    const score = row.score.toFixed(6);
    const choice = button("", () => start(row), "uncertainty-row");
    choice.setAttribute(
      "aria-label",
      "Start " + row.field + " in " + name + ", uncertainty " + score + ", " +
        row.parameters + " parameters",
    );
    choice.append(
      node("span", row.field),
      node("span", name),
      node("span", score),
      node("span", String(row.parameters)),
    );
    list.append(choice);
  }
  return list;
}

function fieldTables(index: Index, refitAll: () => Promise<void>) {
  const info = index.data.info;
  const fields = Object.keys(info.fields);
  const picker = select(fields.map((field) => [field, field]), fields[0]);
  const view = node("div");
  const charts = details(
    "Tournament tables and model fits",
    bar(label("Field", picker), button("Refit all fields", refitAll)),
    view,
  );
  function show() {
    const field = picker.value;
    const model = info.models?.[field];
    const n = model?.count ??
      index.data.comparisons.filter((c) => !c.archived && c.field === field).length;
    view.replaceChildren(
      node(
        "p",
        n + " comparisons" +
          (model
            ? " · Refit " + timestamp.format(model.at) + " · Loss " + model.loss.toFixed(5)
            : ""),
        "sub",
      ),
    );
    try {
      view.append(
        node("p", "Mean and standard deviation at touch age zero."),
        modelTables(index, field),
      );
    } catch (e) {
      view.append(node("p", message(e)));
    }
  }
  charts.ontoggle = () => {
    if (charts.open) show();
  };
  picker.onchange = show;
  return charts;
}

export function competitionsView(root: HTMLElement, actions: Actions, requiredNid?: number) {
  let active = "", tournamentId = 0, roundComplete = false, count = 0, excluded: string[] = [];
  let feedback = "", progress = "", error = "";
  let question: Question | null = null;
  let current: Index;
  let saving = false;
  let generation = 0;
  let rankedIndex: Index | undefined;
  let rankedUntil = Infinity;
  let totals = new Map<string, Result["summaries"]>();
  let failures: string[] = [];

  function startRound(index: Index, field: string, id: number) {
    active = field;
    tournamentId = id;
    scrollTo(0, 0);
    return ask(index);
  }
  function showFields(index: Index, note: Note) {
    root.append(markTitle(node("h2", note.title || "Untitled"), index, note));
    if (note.live) {
      root.append(node("p", "Live cards sit out of Rate. Turn off Live on the card to rate it."));
      return;
    }
    const now = Date.now();
    const eligible = ratingPool(index, now);
    if (!eligible.has(note.id)) {
      const last = cardLockouts(index, note, now)[0];
      root.append(node(
        "p",
        "Locked out. Available in Rate from " +
          timestamp.format(last.until - ratingWindowMs(index)) + ".",
      ));
      return;
    }
    const picker = panel("Choose a field");
    const size = ratingsPerRound(index);
    picker.append(node("p", size + (size === 1 ? " rating" : " ratings") + " per round", "sub"));
    for (const field of Object.keys(index.data.info.fields)) {
      const match = cardTournament(index, note, field, eligible);
      const choice = button(field, () => {
        if (match?.opponents) return startRound(index, field, match.tournament.id);
      }, "match");
      choice.disabled = !match?.opponents;
      let description = "Unavailable";
      if (match?.tournament) {
        const n = match.opponents;
        const opponents = n ? n + (n === 1 ? " opponent" : " opponents") : "No eligible opponents";
        description = tournamentLabel(index, match.tournament.name) + " · " + opponents;
      } else if (match?.owner) {
        description = "Shared by " + folderLabel(index, match.owner);
      }
      choice.append(node("small", description, "sub"));
      picker.append(choice);
    }
    root.append(picker);
  }

  // The joint covariance isn't part of an exported library. Recover it in
  // the worker without writing to storage or triggering sync on a page view.
  async function loadTournaments(index: Index) {
    const token = ++generation;
    const status = node("p");
    status.setAttribute("role", "status");
    root.append(status);
    const loaded = new Map<string, Result["summaries"]>();
    const problems: string[] = [];
    const now = Date.now();
    const until = nextUnlockAt(index, now, ratingWindowMs(index));
    for (const field of Object.keys(index.data.info.fields)) {
      status.textContent = "Calculating tournament uncertainty · " + field + "…";
      try {
        const result = await fit({
          field,
          input: problem(index, field, undefined, now),
          exclude: [],
          ask: false,
        });
        loaded.set(field, result.summaries);
      } catch (e) {
        problems.push(field + " · " + message(e));
      }
      if (token !== generation || current !== index) return;
    }
    rankedIndex = index;
    rankedUntil = until;
    totals = loaded;
    failures = problems;
    render(index);
  }
  function showTournaments(index: Index) {
    if (rankedIndex !== index || Date.now() >= rankedUntil) {
      void loadTournaments(index);
      return;
    }
    const power = uncertaintyPower();
    const rows = rankTournaments(totals, power);
    function start(row: RankedTournament) {
      const folder = index.data.folders.find((f) => f.name === row.tournament)!;
      return startRound(index, row.field, folder.id);
    }
    root.append(fieldTables(index, async () => {
      saving = true;
      progress = "Refitting all fields…";
      error = "";
      render(index);
      try {
        await actions.save(index, () => refit(index, Object.keys(index.data.info.fields)));
      } catch (e) {
        error = message(e);
      } finally {
        progress = "";
        saving = false;
        render(current);
      }
    }));
    const heading = bar(node("h2", "Tournament uncertainty"));
    heading.className = "tools uncertainty-title";
    if (rows.length) {
      heading.append(button("Start highest", () => start(rows[0]), "action primary"));
    }
    const formula = node("p", "Total parameter variance / n", "sub");
    formula.append(
      node("sup", power.toFixed(3)),
      " · n is the parameter count. Higher means less certain.",
    );
    root.append(heading, formula);
    if (failures.length) {
      for (const failure of failures) root.append(node("p", failure, "notice"));
      root.append(button("Retry", () => {
        rankedIndex = undefined;
        render(index);
      }));
    }
    if (rows.length) root.append(rankedList(index, rows, start));
    else if (!failures.length) {
      root.append(node("p", "No tournament has two eligible participants."));
    }
  }
  async function ask(index: Index, skip?: Question) {
    const token = ++generation;
    const tournament = index.folders.get(tournamentId)!.name;
    roundComplete = false;
    progress = "Fitting " + active + " and choosing a pair in " +
      tournamentLabel(index, tournament) + "…";
    error = "";
    question = null;
    render(index);
    try {
      const ignore = skip ? [...excluded, skip.key] : excluded;
      const result = await fit({
        field: active,
        tournament,
        requiredNid,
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
    const more = (count + 1) % ratingsPerRound(index) !== 0;
    saving = true;
    progress = "Saving answer and refitting " + field + "…";
    error = "";
    render(index);
    try {
      let result: Result;
      const next = await actions.save(index, async () => {
        result = await fit({
          field,
          tournament: index.folders.get(tournamentId)!.name,
          requiredNid,
          input: problem(index, field, entry, entry.at),
          exclude: ignore,
          ask: more,
          previous: q,
        });
        return applyFit(index, result, entry);
      });
      if (rankedIndex === index) {
        rankedIndex = next;
        totals.set(field, result!.summaries);
      }
      roundComplete = !more;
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
    tournamentId = 0;
    roundComplete = false;
    excluded = [];
    feedback = "";
    progress = "";
    error = "";
    question = null;
  }
  function render(index: Index) {
    const target = requiredNid === undefined ? undefined : index.notes.get(requiredNid);
    if (active && !saving && current !== index) {
      // Editing or syncing can move the card to another tournament, make its
      // rating inherited, mark it Live, or remove it entirely.
      if (requiredNid !== undefined) {
        const match = target && cardTournament(index, target, active);
        if (match?.opponents) tournamentId = match.tournament.id;
        else reset();
      } else if (!index.folders.has(tournamentId) || !index.layouts.has(active)) reset();
      if (active && !roundComplete) {
        current = index;
        feedback = "";
        void ask(index);
        return;
      }
    }
    current = index;
    const info = index.data.info;
    root.className = question && !progress ? "rate-active" : "";
    root.replaceChildren(node("h1", "Rate"));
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
      if (requiredNid === undefined) showTournaments(index);
      else if (target) showFields(index, target);
      else root.append(node("p", "This card no longer exists."));
      return;
    }
    const q = question;
    const config = info.fields[active];
    const lower = !!config.selected_is_lower;
    const session = bar(
      node("strong", active + " · " + count + " answered"),
      button("End session", () => {
        reset();
        render(index);
      }),
    );
    session.className = "tools rate-session";
    const tournament = index.folders.get(tournamentId)!.name;
    root.append(session, node("div", tournamentLabel(index, tournament), "sub rate-tournament"));
    if (feedback) {
      root.append(details("Last answer saved · model refitted", node("p", feedback, "body-text")));
    }
    if (!q) {
      if (roundComplete && !error) {
        root.append(
          node("p", "Round complete."),
          button("Continue", () => ask(index), "action primary"),
        );
      } else if (error) root.append(button("Retry", () => ask(index)));
      else root.append(node("p", "No new pairs available in this session."));
      return;
    }
    const matchup = node("div", undefined, "rate-matchup");
    matchup.append(node("h2", config.question || "Which is higher?"));
    const choices = node("div", undefined, "choices rate-choices");
    for (const side of ["first", "second"] as const) {
      const { nid, days } = q[side];
      const note = index.sources.get(nid)!;
      const participantFolder = index.folderSources.get(nid);
      const folder = participantFolder ?? home(index, note);
      const box = node("div", undefined, "rate-item");
      const letter = side === "first" ? "A" : "B";
      const title = itemTitle(index, note) || "Untitled";
      const card = button("", () => record(index, q, side), "paper panel rate-choice");
      card.setAttribute("aria-keyshortcuts", letter);
      card.title = "Press " + letter + " to choose this item";
      card.append(
        node(
          "span",
          letter + " · " + (participantFolder ? "Folder · " : "") + folderLabel(index, folder),
          "sub",
        ),
      );
      if (days !== null) card.append(node("strong", ageLabel(days), "age"));
      const copy = node("span", undefined, "rate-copy");
      copy.append(markTitle(node("strong", title, "rate-title"), index, note));
      const maction = note.fields.Maction?.trim();
      if (maction) copy.append(node("span", maction, "rate-maction"));
      const body = itemNotes(note);
      if (body) copy.append(node("span", body, "body-text"));
      card.append(copy);
      const editItem = button(
        "Edit",
        () =>
          edit(index, actions, folder, participantFolder ? undefined : note, !!participantFolder),
      );
      editItem.setAttribute("aria-label", "Edit " + title);
      box.append(card, editItem);
      choices.append(box);
      if (side === "first") {
        const draw = button("Draw", () => record(index, q, "draw"), "paper draw-choice");
        draw.setAttribute("aria-keyshortcuts", "Space");
        draw.title = "Press Space for a draw";
        choices.append(draw);
      }
    }
    matchup.append(choices);
    const skip = bar(button("Skip", () => ask(index, q)));
    skip.className = "tools rate-skip";
    root.append(matchup, skip);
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
