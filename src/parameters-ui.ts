import { switchControl } from "./actions.ts";
import { resolveParameter } from "./parameters.ts";
import type { Parameters, recurrenceAt } from "./parameters.ts";
import { score } from "./storage.ts";
import type { Folder, Index, Note } from "./storage.ts";
import { folderLabel } from "./tree.ts";
import { node, pair } from "./ui.ts";

export function recurringSwitch(
  index: Index,
  id: string,
  { recurring, forcedBy, inheritedFrom }: ReturnType<typeof recurrenceAt>,
) {
  const { control, el } = switchControl("Recurring", recurring);
  el.id = id;
  el.disabled = forcedBy !== undefined;
  const group = node("div", undefined, "recurrence");
  group.append(control);
  const reason = forcedBy !== undefined
    ? "Inherited from " + folderLabel(index, index.folders.get(forcedBy)!) + " · All recurring"
    : inheritedFrom !== undefined
    ? "This switch is independent of the Priority shared by " +
      folderLabel(index, index.folders.get(inheritedFrom)!) + "."
    : "";
  if (reason) {
    const hint = node("div", reason, "sub");
    hint.id = id + "-hint";
    el.setAttribute("aria-describedby", hint.id);
    group.append(hint);
  }
  return { control: group, el };
}

// A shared score is visible even if the child's own switch is off or the
// folder has never been edited. Use the same fit and touch age as a card.
export function parameterValues(index: Index, folder: Folder, card?: Note) {
  const now = Date.now();
  const fields = Object.keys((card ?? folder.metadata)?.ratings ?? index.data.info.fields);
  return fields.flatMap((field) => {
    const rating = resolveParameter(index, folder, field, card);
    if (!card && !rating.owner) return [];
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
  const inherited = new Map<string, HTMLElement>();
  for (const { field, rating, display, origin } of values) {
    if (!rating.inherited) {
      scores.append(pair(field, display));
      continue;
    }
    const row = node("div", undefined, "inherited");
    const title = field === "Priority" ? "Branch" : "One " + field;
    const caption = node("small", undefined, "inherited-score");
    caption.id = "score-" + field;
    if (field === "Priority") caption.append("Priority ");
    caption.append(node("strong", display), " · ", node("span", origin));
    row.append(node("span", title), node("span", "N/A", "not-applicable"), caption);
    inherited.set(field, row);
  }

  const p = folder.parameters;
  const controls = node("fieldset", undefined, "parameters");
  controls.id = "parameter-controls";
  controls.setAttribute("aria-label", "Folder parameters");

  function toggle(
    text: string,
    id: string,
    enabled: boolean,
    change: (on: boolean) => Parameters,
  ) {
    const { control, el } = switchControl(text, enabled);
    el.id = id;
    el.onchange = () => save(folder.id, change(el.checked), id);
    return control;
  }
  const switches = node("div", undefined, "one-switches");
  for (const [field, enabled] of Object.entries(p.one)) {
    switches.append(
      inherited.get(field) ?? toggle(
        "One " + field,
        "one-" + field,
        enabled,
        (on) => ({ ...p, one: { ...p.one, [field]: on } }),
      ),
    );
  }
  if (Object.keys(p.one).length) controls.append(switches);

  let hint = "Turn on a switch to share one score across this folder.";
  const priority = inherited.get("Priority");
  if (priority) {
    controls.append(priority);
    hint = "Cards here share an ancestor’s Priority.";
  } else if (index.layouts.has("Priority")) {
    const branch = node("div", undefined, "branch");
    branch.setAttribute("role", "radiogroup");
    branch.setAttribute("aria-label", "Branch");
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
      radio.onchange = () => {
        if (radio.checked) save(folder.id, { ...p, branch: value }, radio.id);
      };
      label.append(radio, node("span", text));
      options.append(label);
    }
    branch.append(options);
    controls.append(branch);
    if (p.branch === "recursive") {
      hint = "This folder competes in its parent tournament. Its contents compete separately.";
    } else if (p.branch === "one") {
      hint = "All cards in this folder and its subfolders share this folder’s Priority score.";
    } else {
      hint = "Contents compete in the parent tournament without a separate folder Priority.";
    }
  }
  const layout = index.layouts.get("Priority");
  if (layout) {
    const choices = node("div", undefined, "one-switches decay-switches");
    choices.append(
      toggle(
        "All recurring",
        "all-recurring",
        p.allRecurring,
        (on) => ({ ...p, allRecurring: on }),
      ),
      toggle("Share decay", "share-decay", p.shareDecay, (on) => ({ ...p, shareDecay: on })),
    );
    controls.append(choices);
    const rules = layout.rulesForContents.get(folder.id);
    if (rules?.allRecurring !== undefined && rules.allRecurring !== folder.id) {
      hint += " All recurring is inherited from " +
        folderLabel(index, index.folders.get(rules.allRecurring)!) + ".";
    } else if (p.allRecurring) {
      hint += layout.inheritedFrom.has(folder.id)
        ? " All recurring applies to the cards inside."
        : " All recurring applies to the entries inside this folder.";
    }
    if (layout.inheritedFrom.has(folder.id)) {
      hint += " Share decay takes effect when the cards have separate Priorities.";
    } else if (rules?.shareDecay !== undefined) {
      hint += rules.shareDecay === folder.id
        ? " Recurring entries here share a decay shape and keep individual totals."
        : " Decay is shared across " + folderLabel(index, index.folders.get(rules.shareDecay)!) +
          ".";
    }
  }
  if (hint) controls.append(node("div", hint, "sub"));
  return { controls, values, scores };
}
