import { segmentedOptions, switchControl } from "./actions.ts";
import { gapOwner, mintOwner, resolvePriority } from "./parameters.ts";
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

function reading({ fit, source, owner }: ReturnType<typeof resolvePriority>, now: number) {
  if (!fit || !source) {
    return { current: null, display: source || owner ? "Unrated" : "N/A", sigma: null };
  }
  const { mean, sigma } = estimate(fit, touchAgeDays(source.touches[0], now));
  return { current: mean, display: mean.toFixed(4), sigma };
}

export function priorityReading(index: Index, folder: Folder, card?: Note, now = Date.now()) {
  const rating = resolvePriority(index, folder, card);
  if (!card && !rating.owner) return;
  const origin = rating.inherited
    ? "Inherited from " + folderLabel(index, rating.owner!)
    : "Direct";
  return { rating, ...reading(rating, now), origin };
}

export function ratingReadout(value: NonNullable<ReturnType<typeof priorityReading>>) {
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
  const priority = priorityReading(index, folder);
  const scores = node("dl", undefined, "folder-scores");
  if (priority && !priority.rating.inherited) scores.append(pair("Priority", priority.display));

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
  const switches = node("div", undefined, "folder-switches");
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
  const owner = gapOwner(index, folder);
  if (owner && owner.id !== folder.id) {
    const row = node("div", undefined, "inherited");
    row.append(
      node("span", "One gap"),
      node("span", "N/A", "not-applicable"),
      node("small", "Grouped under " + folderLabel(index, owner), "inherited-score"),
    );
    switches.append(row);
  } else {
    switches.append(toggle("One gap", "one-gap", !!p.oneGap, (on) => ({ ...p, oneGap: on })));
  }
  switches.append(
    toggle(
      "All recurring",
      "all-recurring",
      p.allRecurring,
      (on) => ({ ...p, allRecurring: on }),
    ),
    toggle("Share decay", "share-decay", p.shareDecay, (on) => ({ ...p, shareDecay: on })),
  );
  controls.append(switches);
  const layout = index.priority;

  let hint: string;
  if (priority?.rating.inherited) {
    const row = node("div", undefined, "inherited");
    const caption = node("small", undefined, "inherited-score");
    caption.append(
      "Priority ",
      node("strong", priority.display),
      " · ",
      node("span", priority.origin),
    );
    row.append(node("span", "Branch"), node("span", "N/A", "not-applicable"), caption);
    controls.append(row);
    hint = "Cards here share an ancestor’s Priority.";
  } else {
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
  if (owner?.id === folder.id) {
    hint += " One gap combines touches on this folder, its subfolders and all their cards.";
  }
  if (hint) controls.append(node("div", hint, "sub"));
  return { controls, scores };
}
