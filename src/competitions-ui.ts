import type { FitProgress } from "./model.ts";
import type { Actions } from "./actions.ts";
import {
  bar,
  button,
  details,
  fit,
  message,
  refit,
  tournamentRankings,
  withTotalVariance,
} from "./actions.ts";
import {
  answer,
  applyFit,
  cardTournament,
  problem,
  ratingPool,
  ratingsPerRound,
  retainQuestion,
  savedPriority,
  totalVariance,
  tournamentCache,
} from "./competitions.ts";
import type { RankedTournament, Result } from "./competitions.ts";
import { inactiveUntil } from "./contract.ts";
import { ageLabel } from "./questions.ts";
import type { Question } from "./questions.ts";
import { edit, lockoutButton } from "./edit-ui.ts";
import { home } from "./editor.ts";
import { mintRateRoute, pendingMint } from "./mint-ui.ts";
import { modelTable } from "./tables.ts";
import { varianceChart } from "./rate-chart.ts";
import type { Index, Note } from "./storage.ts";
import { folderLabel, itemNotes, itemTitle, tournamentLabel } from "./tree.ts";
import { markTitle, node, tagDisplay, timestamp } from "./ui.ts";

export function ratePage(route: string) {
  const match = /^#competitions(?:\/([1-9]\d*))?$/.exec(route);
  if (!match) return;
  const nid = match[1] ? Number(match[1]) : undefined;
  if (nid !== undefined && !Number.isSafeInteger(nid)) return;
  return { nid };
}

export function rateBadge(tile: HTMLElement, badge: HTMLElement) {
  return (index: Index | null) => {
    const saved = index && savedPriority(index);
    const description = saved?.missing
      ? "Open Rate to fit missing Priority parameters"
      : saved && saved.total.variance > saved.total.threshold
      ? "Total variance is above the threshold"
      : "";
    badge.hidden = !description;
    tile.title = description;
    tile.setAttribute("aria-label", description ? "Rate, " + description : "Rate");
  };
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

function outcomes(p: number[]) {
  return ["A", "B", "Draw"].map((label, i) => {
    const v = p[i];
    return label + " " + (100 * v).toFixed(1) + "%";
  }).join(" · ");
}
function pairScore(q: Question) {
  if (!Number.isFinite(q.gain)) return "> 10³⁰⁸";
  return q.gain > 0 && q.gain < .0001 ? "< 0.0001" : q.gain.toFixed(4);
}
function changes(index: Index, after: Question, before: Question, choice: string) {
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
    outcomes(before.fitted) + " → " + outcomes(after.fitted),
    "",
    "With uncertainty",
    outcomes(before.probabilities) + " → " + outcomes(after.probabilities),
    "",
    "90% probability intervals",
  );
  for (const [i, name] of ["A", "B", "Draw"].entries()) {
    lines.push(name + " · " + interval(before, i) + " → " + interval(after, i));
  }
  lines.push(
    "Pair score · " + pairScore(before) + " → " + pairScore(after),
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
  for (const title of ["Tournament", "Total variance", "Variance per card", "Cards"]) {
    header.append(node("span", title));
  }
  list.append(header);
  for (const row of rows) {
    const name = tournamentLabel(index, row.tournament);
    const score = row.score.toFixed(1);
    const perCard = (row.score / row.cards).toFixed(1);
    const choice = button("", () => start(row), "uncertainty-row");
    choice.setAttribute(
      "aria-label",
      "Start " + name + ", total variance " + score +
        ", variance per card " + perCard + ", " + row.cards + " cards",
    );
    choice.append(
      node("span", name),
      node("span", score),
      node("span", perCard),
      node("span", String(row.cards)),
    );
    list.append(choice);
  }
  return list;
}

function priorityDetails(index: Index, go: Actions["go"], onRefit: () => Promise<void>) {
  const view = node("div");
  const charts = details(
    "Priority table and model fit",
    bar(button("Refit tournaments", onRefit)),
    view,
  );
  charts.ontoggle = () => {
    if (!charts.open) return;
    const model = index.data.info.model;
    const n = model?.count ?? index.data.comparisons.filter((c) => !c.archived).length;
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
        modelTable(index, go),
      );
    } catch (e) {
      view.append(node("p", message(e)));
    }
  };
  return charts;
}

// The optimiser and disk writes have no known duration. For the bounded
// calculations the meter reports actual work within the named stage.
export function rateProgress(initial: string) {
  const status = node("p");
  status.setAttribute("role", "status");
  const meter = node("progress", undefined, "rate-progress");
  function show(text: string, done = 0, total = 0) {
    if (status.textContent !== text) {
      status.textContent = text;
      meter.setAttribute("aria-label", text);
    }
    if (total) {
      meter.max = total;
      meter.value = done;
    } else meter.removeAttribute("value");
  }
  show(initial);
  const update: FitProgress = (stage, done, total) => {
    if (stage === "pairs" && done === total) return show("Refining the next question…");
    const label = {
      factor: "Estimating Priority uncertainty…",
      project: "Calculating item variances…",
      pairs: "Searching for the next pair…",
    }[stage];
    show(label, done, total);
  };
  return { status, meter, show, update };
}

export function competitionsView(root: HTMLElement, actions: Actions, requiredNid?: number) {
  const chart = varianceChart();
  let tournamentId = 0, roundComplete = false, count = 0, excluded: string[] = [];
  let feedback = "", error = "";
  let progress: ReturnType<typeof rateProgress> | undefined;
  let question: Question | null = null;
  let variance: { total: number; change?: number } | undefined;
  let current: Index;
  let saving = false;
  let generation = 0;
  let pendingPair: AbortController | undefined;

  function cancelPair() {
    generation++;
    pendingPair?.abort();
    pendingPair = undefined;
  }

  function startRound(index: Index, id: number) {
    tournamentId = id;
    scrollTo(0, 0);
    return ask(index);
  }
  function rateCard(index: Index, note: Note) {
    root.append(markTitle(node("h2", note.title || "Untitled"), index, note));
    if (inactiveUntil(index, note) === Infinity) {
      root.append(
        node("p", "Live cards sit out of Rate. Claim the pending touch under Live cards on Home."),
      );
      return;
    }
    const now = Date.now();
    const eligible = ratingPool(index, now);
    if (!eligible.has(note.id)) {
      const until = inactiveUntil(index, note);
      root.append(node(
        "p",
        "Locked out. Available in Rate from " +
          timestamp.format(until) + ".",
      ));
      return;
    }
    const match = cardTournament(index, note, eligible);
    if (match?.tournament) return startRound(index, match.tournament.id);
    root.append(
      node(
        "p",
        match?.owner
          ? "Priority is shared by " + folderLabel(index, match.owner) + "."
          : "No eligible opponents.",
      ),
    );
  }

  async function showTournaments(index: Index) {
    const token = ++generation;
    const status = node("p");
    status.setAttribute("role", "status");
    root.append(status);
    status.textContent = "Calculating tournament uncertainty…";
    let rankings;
    try {
      rankings = await tournamentRankings(index);
    } catch (e) {
      if (token !== generation || current !== index) return;
      status.textContent = message(e);
      root.append(button("Retry", () => render(index)));
      return;
    }
    if (token !== generation || current !== index) return;
    status.hidden = true;
    const { rows, at, total } = rankings;
    root.append(chart(index.data.comparisons, total, at));
    function start(row: RankedTournament) {
      const folder = index.data.folders.find((f) => f.name === row.tournament)!;
      return startRound(index, folder.id);
    }
    root.append(priorityDetails(index, actions.go, async () => {
      saving = true;
      const loading = progress = rateProgress("Refitting tournaments…");
      error = "";
      render(index);
      try {
        await actions.save(index, () => refit(index, undefined, loading.update));
      } catch (e) {
        error = message(e);
      } finally {
        progress = undefined;
        saving = false;
        await render(current);
      }
    }));
    const heading = bar(node("h2", "Tournament uncertainty"));
    heading.className = "tools uncertainty-title";
    if (rows.length) {
      heading.append(button("Start highest", () => start(rows[0]), "action primary"));
    }
    root.append(heading);
    if (rows.length) root.append(rankedList(index, rows, start));
    else {
      root.append(node("p", "No tournament has two eligible participants."));
    }
  }
  function showFit(result: Result, tournament: string, now: number) {
    question = result.question;
    const summary = result.summaries.find((s) => s.tournament === tournament);
    if (!summary) {
      variance = undefined;
      return;
    }
    const total = totalVariance(summary.entries, now);
    const change = result.updated && variance ? total - variance.total : undefined;
    variance = { total, change };
  }
  async function ask(index: Index, skip?: Question) {
    cancelPair();
    const token = generation;
    pendingPair = new AbortController();
    const tournament = index.folders.get(tournamentId)!.name;
    roundComplete = false;
    const loading = progress = rateProgress(
      "Fitting Priority in " +
        tournamentLabel(index, tournament) + "…",
    );
    error = "";
    question = null;
    variance = undefined;
    render(index);
    try {
      if (skip) excluded = [...excluded, skip.key];
      const now = Date.now();
      const result = await fit(
        {
          tournament,
          requiredNid,
          input: problem(index, undefined, now),
          exclude: excluded,
          ask: true,
        },
        pendingPair.signal,
        undefined,
        loading.update,
      );
      if (token !== generation) return;
      // Starting Rate from a card can bypass both the badge and tournament list.
      tournamentCache(index, now).summaries ??= Promise.resolve(result.summaries);
      showFit(result, tournament, now);
    } catch (e) {
      if (token === generation) error = message(e);
    }
    if (token === generation) {
      pendingPair = undefined;
      progress = undefined;
      render(index);
    }
  }
  async function record(index: Index, q: Question, choice: "first" | "second" | "draw") {
    if (progress || question !== q || current !== index) return;
    const tournament = index.folders.get(tournamentId)!.name;
    const entry = answer(index, q, choice);
    const ignore = [...excluded, q.key];
    const more = (count + 1) % ratingsPerRound(index) !== 0;
    saving = true;
    const loading = progress = rateProgress("Waiting to save your answer…");
    error = "";
    render(index);
    try {
      let result: Result;
      const next = await actions.save(
        index,
        async (step) => {
          loading.show("Refitting Priority…");
          const input = problem(index, entry, entry.at);
          step?.("worker start", [`${input.answers.length} comparisons`]);
          result = await fit(
            {
              tournament,
              requiredNid,
              input,
              exclude: ignore,
              ask: more,
              previous: q,
            },
            undefined,
            step,
            loading.update,
          );
          loading.show("Updating variance history…");
          step?.("variance history");
          const logged = await withTotalVariance(index, entry, result);
          loading.show("Saving answer on this device…");
          step?.("apply answer");
          return applyFit(index, result, logged);
        },
        false,
        "Rate answer",
      );
      roundComplete = !more;
      current = next;
      showFit(result!, tournament, entry.at);
      count++;
      excluded = ignore;
      feedback = changes(index, result!.updated!, q, choice);
    } catch (e) {
      error = message(e);
      if (current !== index) question = null;
    } finally {
      progress = undefined;
      saving = false;
      render(current);
    }
  }
  function reset() {
    cancelPair();
    count = 0;
    tournamentId = 0;
    roundComplete = false;
    excluded = [];
    feedback = "";
    progress = undefined;
    error = "";
    question = null;
    variance = undefined;
  }
  function end(index: Index) {
    reset();
    if (requiredNid !== undefined) return actions.go("#card/" + requiredNid);
    return render(index);
  }
  function render(index: Index): void | Promise<void> {
    const target = requiredNid === undefined ? undefined : index.notes.get(requiredNid);
    if (
      tournamentId && !saving && current !== index && !(question && retainQuestion(current, index))
    ) {
      // Editing or syncing can move the card to another tournament, make its
      // rating inherited, mark it Live, or remove it entirely.
      if (requiredNid !== undefined) {
        const match = target && cardTournament(index, target);
        if (match?.tournament) tournamentId = match.tournament.id;
        else reset();
      } else if (!index.folders.has(tournamentId)) reset();
      if (tournamentId && !roundComplete) {
        current = index;
        feedback = "";
        void ask(index);
        return;
      }
    }
    current = index;
    root.className = question && !progress ? "rate-active" : "";
    const heading = node("div", undefined, "rate-heading");
    heading.append(node("h1", "Rate"));
    if (variance) {
      const { total, change } = variance;
      const metric = node("div", undefined, "rate-variance");
      metric.setAttribute("role", "status");
      metric.append(node("span", "Total variance", "sub"), node("strong", total.toFixed(1)));
      if (change !== undefined) {
        const delta = (change > 0 ? "+" : "") + change.toFixed(1);
        metric.append(node("span", "(" + delta + ")", "sub"));
      }
      heading.append(metric);
    }
    root.replaceChildren(heading);
    if (error) root.append(node("p", error, "notice"));
    if (progress) {
      root.append(progress.status, progress.meter);
      if (!saving) {
        root.append(button("Stop", () => end(index)));
      }
      return;
    }
    if (!tournamentId) {
      if (requiredNid === undefined) {
        const pending = pendingMint(index).length;
        if (pending) {
          heading.append(bar(
            button("Mint", () => actions.go(mintRateRoute)),
            node("span", pending + " to set", "sub"),
          ));
        }
        return showTournaments(index);
      }
      if (target) return rateCard(index, target);
      else root.append(node("p", "This card no longer exists."));
      return;
    }
    const q = question;
    const session = bar(
      node("strong", count + " answered"),
      button("End session", () => end(index)),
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
    matchup.append(node("h2", "Which is higher priority?"));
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
      const tags = tagDisplay(
        index,
        participantFolder ? participantFolder.parentId : folder.id,
        note.tags,
        true,
      );
      if (tags.children.length) {
        tags.className = "rate-tags";
        copy.append(tags);
      }
      const body = itemNotes(note);
      if (body) copy.append(node("span", body, "body-text"));
      card.append(copy);
      const editItem = button(
        "Edit",
        () =>
          edit(index, actions, folder, participantFolder ? undefined : note, !!participantFolder),
      );
      editItem.setAttribute("aria-label", "Edit " + title);
      const lockout = lockoutButton(index, actions, note);
      lockout.setAttribute("aria-label", "Lockout · " + letter + " · " + title);
      const tools = node("div", undefined, "rate-item-actions");
      tools.append(editItem, lockout);
      box.append(card, tools);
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
      "Prediction · Pair score " + pairScore(q),
      node("p", "Fit only · " + outcomes(q.fitted)),
      node("p", "With uncertainty · " + outcomes(q.probabilities)),
      node("p", "Draw logit · " + q.draw.toFixed(4)),
    );
    for (const [i, side] of [q.first, q.second].entries()) {
      const interval = q.intervals[i];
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
  // Only an unanswered pair belongs to this view. A save must finish even
  // if the user goes Home before its refit completes.
  return Object.assign(render, { dispose: cancelPair });
}
