import { area, bar, button, input, label, message, panel, switchControl } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { claimTouch } from "./editor.ts";
import type { Claim } from "./editor.ts";
import { needsClaim, validBounty } from "./history.ts";
import type { Touch } from "./history.ts";
import type { Index } from "./storage.ts";
import { cardTable, homeScoreFormat, markActivity, node, scoreLabel, timestamp } from "./ui.ts";

export function claimFields(score: number | Error, onNoBounty?: (checked: boolean) => void) {
  const { control, el: none } = switchControl("No bounty", false);
  const amount = node("fieldset");
  const factor = input("", "0 to 1");
  factor.type = "number";
  factor.name = "bounty";
  factor.inputMode = "decimal";
  factor.min = "0";
  factor.max = "1";
  factor.step = "any";
  factor.required = true;
  const note = area("", 3);
  const preview = node("output", "", "sub bounty-preview");
  const shortcuts = node("div", undefined, "bounty-options");
  const value = () => factor.value.trim() ? Number(factor.value) : NaN;
  function update() {
    amount.hidden = amount.disabled = none.checked || typeof score !== "number";
    const bounty = value();
    preview.textContent = none.checked
      ? "No score will be saved."
      : typeof score === "number" && validBounty(bounty)
      ? "Points · " + homeScoreFormat.format(score * bounty)
      : "";
    for (const choice of choices) {
      choice.el.setAttribute("aria-pressed", String(bounty === choice.bounty));
    }
  }
  const choices = [0, .25, .5, .75, 1].map((bounty) => {
    const el = button(bounty * 100 + "%", () => {
      factor.value = String(bounty);
      update();
    });
    shortcuts.append(el);
    return { el, bounty };
  });
  amount.append(label("Bounty factor (0–1)", factor), shortcuts);
  none.onchange = () => {
    update();
    onNoBounty?.(none.checked);
  };
  factor.oninput = update;
  update();
  return {
    controls: [control, amount, preview, label("Note (optional)", note)],
    read: (): Claim => {
      if (none.checked) return { noBounty: true, note: note.value };
      if (typeof score !== "number") throw score;
      return { bounty: value(), note: note.value };
    },
  };
}

function title(index: Index, event: Touch) {
  return event.title || index.sources.get(event.nid)?.title || "Untitled";
}

function claimList(
  index: Index,
  queue: (Touch & { score: number })[],
  select: (ids: string[]) => void,
) {
  const { wrap, body } = cardTable("Pending touches", "claim-list", ["Item", "Touched", "Score"]);
  for (const event of queue) {
    const row = node("tr"), name = node("td"), score = node("td");
    const text = title(index, event);
    const link = button(text, () => select([event.id]), "match");
    const when = timestamp.format(event.at);
    link.setAttribute("aria-label", "Claim " + text + " · " + when);
    name.append(markActivity(link, index, index.sources.get(event.nid)));
    if (event.note) name.append(node("span", event.note, "sub"));
    score.append(scoreLabel(event.score, ""));
    row.append(name, node("td", when), score);
    row.onclick = (e) => {
      if (e.target !== link) link.click();
    };
    body.append(row);
  }
  const all = button("Claim all", () => select(queue.map((event) => event.id)), "action primary");
  return [bar(all, node("span", queue.length + " pending", "sub")), wrap];
}

export function claimView(root: HTMLElement, actions: Actions) {
  root.className = "claim-view";
  // Keep the selected IDs stable across sync. A new arrival must never
  // become the next step of a single-touch claim.
  let batch: string[] = [];
  const drafts = new Map<string, ReturnType<typeof claimFields>>();
  return function render(index: Index) {
    const queue = index.data.touches.filter(needsClaim).sort((a, b) => b.at - a.at);
    const pending = new Map(queue.map((event) => [event.id, event]));
    batch = batch.filter((id) => pending.has(id));
    for (const id of drafts.keys()) {
      if (!pending.has(id)) drafts.delete(id);
    }
    const heading = node("h1", "Claim");
    root.replaceChildren(heading);
    if (!queue.length) {
      const done = node("p", "No touches waiting to be claimed.");
      done.setAttribute("role", "status");
      root.append(done);
      return;
    }
    function select(ids: string[]) {
      batch = ids;
      render(index);
    }
    if (!batch.length) {
      root.append(...claimList(index, queue, select));
      return;
    }
    const event = pending.get(batch[0])!;
    const fields = drafts.get(event.id) ?? claimFields(event.score);
    drafts.set(event.id, fields);
    const card = panel();
    card.append(
      markActivity(node("h2", title(index, event)), index, index.sources.get(event.nid)),
      node("p", "Touched " + timestamp.format(event.at), "sub"),
      scoreLabel(event.score, "Score at touch"),
    );
    if (event.note) card.append(node("p", event.note, "body-text"));
    const form = node("form");
    const controls = node("fieldset");
    const status = node("p", "", "notice");
    status.setAttribute("role", "alert");
    const submit = node("button", "Claim", "action primary");
    submit.type = "submit";
    const buttons = bar(submit);
    if (batch.length > 1) {
      buttons.append(button("Later", () => select([...batch.slice(1), batch[0]])));
    }
    buttons.append(button("Back to list", () => select([])));
    controls.append(...fields.controls, status, buttons);
    form.append(controls);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (controls.disabled) return;
      controls.disabled = true;
      try {
        await actions.save(index, () => claimTouch(index, event.id, fields.read()));
      } catch (error) {
        controls.disabled = false;
        status.textContent = message(error);
      }
    };
    card.append(form);
    root.append(node("div", batch.length + " remaining", "sub"), card);
  };
}
