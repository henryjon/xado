import { switchControl } from "./actions.ts";
import { modeFor, resolveParameter } from "./parameters.ts";
import type { Parameters } from "./parameters.ts";
import { score } from "./storage.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderLabel } from "./tree.ts";
import { node, pair } from "./ui.ts";

// A shared score is visible even if the child's own switch is off or the
// folder has never been edited. Use the same fit and touch age as a card.
export function parameterValues(index: Index, folder: Folder, card?: Note) {
  const now = Date.now();
  const fields = Object.keys((card ?? folder.metadata)?.ratings ?? index.data.info.fields);
  return fields.flatMap((field) => {
    const rating = resolveParameter(index, folder, field, card);
    if (!card && !modeFor(folder, field) && !rating.inherited) return [];
    const { source, fit, owner } = rating;
    const current = source && fit ? score(fit, source, now) : null;
    const display = current === null ? (source || owner ? "Unrated" : "N/A") : current.toFixed(4);
    const origin = rating.inherited ? "Inherited from " + folderLabel(index, owner!) : "Direct";
    return [{ field, rating, current, display, origin }];
  });
}

export function folderParameters(
  index: Index,
  folder: Folder,
  save: (folderId: number, parameters: Parameters, control: string) => void,
) {
  const values = parameterValues(index, folder);
  const scores = node("dl", undefined, "folder-scores");
  const shared = new Map<string, HTMLElement>();
  for (const { field, rating, display, origin } of values) {
    if (!rating.inherited) {
      scores.append(pair(field, display));
      continue;
    }
    const caption = node("small", undefined, "inherited-score");
    caption.id = "score-" + field;
    if (field === "Priority") caption.append("Priority ");
    caption.append(node("strong", display), " · ", node("span", origin));
    shared.set(field, caption);
  }

  const p = folder.parameters;
  const controls = node("fieldset", undefined, "parameters");
  controls.id = "parameter-controls";
  controls.setAttribute("aria-label", "Folder parameters");

  function toggle(
    field: string,
    text: string,
    id: string,
    enabled: boolean,
    change: (on: boolean) => Parameters,
  ) {
    const { control, el } = switchControl(text, enabled);
    el.id = id;
    const caption = shared.get(field);
    if (caption) {
      el.disabled = true;
      el.setAttribute("aria-label", text);
      el.setAttribute("aria-describedby", caption.id);
      control.className += " inherited";
      if (field !== "Priority") control.append(caption);
    } else {
      el.onchange = () => save(folder.id, change(el.checked), id);
    }
    return control;
  }
  const switches = node("div", undefined, "one-switches");
  for (const [field, enabled] of Object.entries(p.one)) {
    switches.append(
      toggle(
        field,
        "One " + field,
        "one-" + field,
        enabled,
        (on) => ({ ...p, one: { ...p.one, [field]: on } }),
      ),
    );
  }
  if (Object.keys(p.one).length) controls.append(switches);

  let hint = "Turn on a switch to share one score across this folder.";
  if (index.layouts.has("Priority")) {
    const inherited = shared.get("Priority");
    const branch = node("div", undefined, inherited ? "branch inherited" : "branch");
    branch.setAttribute("role", "radiogroup");
    branch.setAttribute("aria-label", "Branch");
    if (inherited) branch.setAttribute("aria-describedby", inherited.id);
    branch.append(node("strong", "Branch"));
    const options = node("div", undefined, "branch-options");
    for (
      const [value, text] of [[false, "False"], ["one", "Uniform"], [
        "recursive",
        "Recursive",
      ]] as const
    ) {
      const label = node("label");
      const radio = node("input");
      radio.type = "radio";
      radio.id = "branch-" + value;
      radio.name = "branch";
      radio.value = String(value);
      radio.checked = p.branch === value;
      radio.disabled = !!inherited;
      if (!inherited) {
        radio.onchange = () => {
          if (radio.checked) save(folder.id, { ...p, branch: value }, radio.id);
        };
      }
      label.append(radio, node("span", text));
      options.append(label);
    }
    branch.append(options);
    if (inherited) branch.append(inherited);
    controls.append(branch);
    if (p.branch === "recursive") {
      const choices = node("div", undefined, "one-switches decay-switches");
      choices.append(
        toggle(
          "Priority",
          "All recurring",
          "all-recurring",
          p.allRecurring,
          (on) => ({ ...p, allRecurring: on }),
        ),
        toggle(
          "Priority",
          "Share decay",
          "share-decay",
          p.shareDecay,
          (on) => ({ ...p, shareDecay: on }),
        ),
      );
      controls.append(choices);
    }
    if (inherited) {
      hint = "";
    } else if (p.branch === "recursive") {
      hint = "This folder competes in its parent tournament. Its contents compete separately.";
      if (p.allRecurring) hint += " All participants are recurring.";
      if (p.shareDecay) {
        hint += " Recurring participants share a decay shape and keep individual totals.";
      }
    } else if (p.branch === "one") {
      hint = "All cards in this folder and its subfolders share this folder’s Priority score.";
    } else {
      hint = "Contents compete in the parent tournament without a separate folder Priority.";
    }
  }
  if (hint) controls.append(node("div", hint, "sub"));
  return { controls, values, scores };
}
