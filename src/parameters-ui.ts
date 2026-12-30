import { segmentedOptions, switchControl } from "./actions.ts";
import { gapOwner, mintOwner, resolveParameter } from "./parameters.ts";
import { mintText } from "./mint-ui.ts";
import type { Parameters, recurrenceAt } from "./parameters.ts";
import { estimate } from "./storage.ts";
import { touchAgeDays } from "./model.ts";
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

function reading({ fit, source, owner }: ReturnType<typeof resolveParameter>, now: number) {
  if (!fit || !source) {
    return { current: null, display: source || owner ? "Unrated" : "N/A", sigma: null };
  }
  const { mean, sigma } = estimate(fit, touchAgeDays(source.touches[0], now));
  return { current: mean, display: mean.toFixed(4), sigma };
}

// A shared score is visible even if the child's own switch is off or the
// folder has never been edited. Use the same fit and touch age as a card.
export function parameterValues(index: Index, folder: Folder, card?: Note, now = Date.now()) {
  const fields = Object.keys((card ?? folder.metadata)?.ratings ?? index.data.info.fields);
  return fields.flatMap((field) => {
    const rating = resolveParameter(index, folder, field, card);
    if (!card && !rating.owner) return [];
    const origin = rating.inherited
      ? "Inherited from " + folderLabel(index, rating.owner!)
      : "Direct";
    return [{ field, rating, ...reading(rating, now), origin }];
  });
}

export function ratingReadout(value: ReturnType<typeof parameterValues>[number]) {
  const el = node("span", undefined, "rating-value");
  const mean = node("strong");
  const margin = node("small");
  el.append(mean);
  if (value.sigma !== null) el.append(margin);
  function show({ display, sigma }: ReturnType<typeof reading>) {
    mean.textContent = display;
    if (sigma === null) return;
    const amount = sigma > 0 && sigma < .005 ? "<0.01" : sigma.toFixed(2);
    margin.textContent = "± " + amount;
    margin.title = "1 SD = " + sigma.toFixed(4);
    margin.setAttribute("aria-label", "Plus or minus " + amount + ", one standard deviation");
  }
  show(value);
  function refresh(now: number) {
    const next = reading(value.rating, now);
    show(next);
    return next;
  }
  return { el, refresh };
}

export function folderParameters(
  index: Index,
  folder: Folder,
  save: (folderId: number, parameters: Parameters, control: string) => void,
  recurringControl: (index: Index, folder: Folder) => HTMLElement,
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
  const shared = mintOwner(index, folder);
  if (shared && shared.id !== folder.id) {
    const row = node("div", undefined, "inherited");
    row.append(
      node("span", "One Mint"),
      node("span", "N/A", "not-applicable"),
      node(
        "small",
        mintText(shared.metadata?.mint) + " · Inherited from " + folderLabel(index, shared),
        "inherited-score",
      ),
    );
    switches.append(row);
  } else {
    switches.append(toggle("One Mint", "one-Mint", !!p.oneMint, (on) => ({ ...p, oneMint: on })));
  }
  controls.append(switches);

  const layout = index.layouts.get("Priority");
  const choices = node("div", undefined, "one-switches");
  if (layout) {
    choices.append(
      toggle(
        "All recurring",
        "all-recurring",
        p.allRecurring,
        (on) => ({ ...p, allRecurring: on }),
      ),
      toggle("Share decay", "share-decay", p.shareDecay, (on) => ({ ...p, shareDecay: on })),
    );
  }
  const owner = gapOwner(index, folder);
  if (owner && owner.id !== folder.id) {
    const row = node("div", undefined, "inherited");
    row.append(
      node("span", "One gap"),
      node("span", "N/A", "not-applicable"),
      node("small", "Grouped under " + folderLabel(index, owner), "inherited-score"),
    );
    choices.append(row);
  } else {
    choices.append(toggle("One gap", "one-gap", !!p.oneGap, (on) => ({ ...p, oneGap: on })));
  }
  controls.append(choices);

  let hint = "Turn on a switch to share one score across this folder.";
  const priority = inherited.get("Priority");
  if (priority) {
    controls.append(priority);
    hint = "Cards here share an ancestor’s Priority.";
  } else if (layout) {
    const branch = node("div", undefined, "branch");
    branch.setAttribute("role", "radiogroup");
    branch.setAttribute("aria-label", "Branch");
    branch.append(node("strong", "Branch"));
    const { control, option } = segmentedOptions("branch");
    for (
      const [value, text] of [[false, "False"], ["one", "Uniform"], [
        "recursive",
        "Recursive",
      ]] as const
    ) {
      const radio = option(String(value), text, p.branch === value);
      radio.id = "branch-" + value;
      radio.onchange = () => {
        if (radio.checked) save(folder.id, { ...p, branch: value }, radio.id);
      };
    }
    branch.append(control);
    controls.append(branch);
    if (p.branch) controls.append(recurringControl(index, folder));
    if (p.branch === "recursive") {
      hint = "This folder competes in its parent tournament. Its contents compete separately.";
    } else if (p.branch === "one") {
      hint = "All cards in this folder and its subfolders share this folder’s Priority score.";
    } else {
      hint = "Contents compete in the parent tournament without a separate folder Priority.";
    }
  }
  if (layout) {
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
  if (owner?.id === folder.id) {
    hint += " One gap combines touches on this folder, its subfolders and all their cards.";
  }
  if (hint) controls.append(node("div", hint, "sub"));
  return { controls, values, scores };
}
