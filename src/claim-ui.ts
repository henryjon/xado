import { area, bar, button, input, label, message, modal, panel } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { cardScore } from "./contract.ts";
import { claimTouch, touchAndClaim } from "./editor.ts";
import { needsClaim, validBounty } from "./history.ts";
import type { Index, Note } from "./storage.ts";
import { homeScoreFormat, node, scoreLabel, timestamp } from "./ui.ts";

function claimFields(score: number) {
  const factor = input("", "0 to 1");
  factor.type = "number";
  factor.name = "bounty";
  factor.inputMode = "decimal";
  factor.min = "0";
  factor.max = "1";
  factor.step = "any";
  factor.required = true;
  const note = area("", 3);
  const preview = node("output", "", "sub");
  const shortcuts = node("div", undefined, "bounty-options");
  const value = () => factor.value.trim() ? Number(factor.value) : NaN;
  function update() {
    const bounty = value();
    preview.textContent = validBounty(bounty)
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
  factor.oninput = update;
  update();
  return {
    controls: [
      label("Bounty factor (0–1)", factor),
      shortcuts,
      preview,
      label("Claim note (optional)", note),
    ],
    read: () => ({ bounty: value(), note: note.value }),
  };
}

export function claimNowButton(index: Index, actions: Actions, note: Note) {
  const open = button("Claim", () => {
    const score = cardScore(index, note);
    const fields = claimFields(score);
    modal(
      "Touch and claim",
      [
        node("p", note.title || "Untitled"),
        scoreLabel(score, "Current score"),
        ...fields.controls,
      ],
      () => actions.save(index, () => touchAndClaim(index, note.id, fields.read())),
      "Touch and claim",
    );
  });
  open.setAttribute("aria-haspopup", "dialog");
  return open;
}

export function claimView(root: HTMLElement, actions: Actions) {
  root.className = "claim-view";
  let selected: string | undefined;
  // Later and unrelated sync updates keep each draft with its original touch.
  const drafts = new Map<string, ReturnType<typeof claimFields>>();
  return function render(index: Index) {
    const queue = index.data.touches.filter(needsClaim).sort((a, b) => a.at - b.at);
    for (const id of drafts.keys()) {
      const event = index.touches.get(id);
      if (!event || !needsClaim(event)) drafts.delete(id);
    }
    const heading = node("h1", "Claim");
    root.replaceChildren(heading);
    if (!queue.length) {
      selected = undefined;
      const done = node("p", "No touches waiting to be claimed.");
      done.setAttribute("role", "status");
      root.append(done);
      return;
    }
    const position = Math.max(0, queue.findIndex((t) => t.id === selected));
    const event = queue[position];
    selected = event.id;
    const fields = drafts.get(event.id) ?? claimFields(event.score);
    drafts.set(event.id, fields);
    const card = panel(event.title || index.notes.get(event.nid)?.title || "Untitled");
    card.append(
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
    if (queue.length > 1) {
      buttons.append(button("Later", () => {
        selected = queue[(position + 1) % queue.length].id;
        render(index);
      }));
    }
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
    root.append(node("div", queue.length + " remaining", "sub"), card);
  };
}
