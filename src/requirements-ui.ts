import { indexLibrary } from "./storage.ts";
import type { Index } from "./storage.ts";
import {
  comparisonHalfLifeDays,
  ratingPower,
  ratingsPerRound,
  setRatePreference,
  variancePerCard,
} from "./competitions.ts";
import { baselineEntropy, contractOptions } from "./contract.ts";
import { home } from "./editor.ts";
import { mintLimitText, mintSelect } from "./mint-ui.ts";
import {
  explain,
  matches,
  parseRuleFolderPath,
  qualifiedRule,
  ruleFolderPath,
  ruleFolderPaths,
} from "./rules.ts";
import { folderPicker } from "./folder-picker.ts";
import { folderLabel, itemTitle } from "./tree.ts";
import type { Preset, PresetBound, Rule, Settings } from "./rules.ts";
import {
  area,
  bar,
  button,
  details,
  input,
  label,
  message,
  modal,
  panel,
  refit,
  select,
  toggle,
} from "./actions.ts";
import type { Actions } from "./actions.ts";
import { cardTable, markActivity, markTitle, node } from "./ui.ts";

function save(index: Index, actions: Actions, changes: Partial<Settings>) {
  const info = index.data.info;
  const settings = { ...info.settings!, ...changes };
  return actions.save(index, () => indexLibrary({ ...index.data, info: { ...info, settings } }));
}
function update<T>(items: T[], previous: T | undefined, next: T) {
  return previous ? items.map((v) => v === previous ? next : v) : [...items, next];
}

function editRule(index: Index, actions: Actions, rule?: Rule) {
  const { rules, presets } = index.data.info.settings!;
  const name = input(rule?.name), description = input(rule?.description);
  name.required = true;
  const tags = input(rule?.tags.join(" "));
  const folders = area(rule ? ruleFolderPaths(index, rule).join("\n") : "", 3);
  folders.placeholder = "inbox\nwork/projects";
  const picker = folderPicker(index, { label: "Add folder to rule", rootLabel: "All folders" });
  picker.onchange = () => {
    const folder = index.folders.get(Number(picker.value))!;
    const path = ruleFolderPath(index, folder.name);
    const paths = folders.value.split("\n").map((s) => s.trim()).filter(Boolean);
    if (!paths.includes(path)) folders.value = [...paths, path].join("\n");
  };
  const outside = toggle("Match outside these folders", !!rule?.outside);
  const detector = select([["manual", "Manual"], ["hours", "Weekends and outside 08–18"], [
    "location",
    "Near home",
  ], ["laptop", "Laptop"]], rule?.detector ?? "manual");
  const other = rules.filter((r) => r !== rule).map((r) => ({
    ...toggle(r.name, !!rule?.implies.includes(r.name)),
    name: r.name,
  }));
  const controls = [
    label("Name", name),
    label("Description", description),
    label("Any tag · separated by spaces", tags),
    label("Or any folder · one path per line", folders),
    picker.field,
    outside.control,
    label("How to determine status", detector),
    details("Also satisfies", ...other.map((t) => t.control)),
  ];
  function change(next?: Rule) {
    const replace = (names: string[]) =>
      names.flatMap((n) => n !== rule?.name ? [n] : next ? [next.name] : []);
    const changed = next ? update(rules, rule, next) : rules.filter((r) => r !== rule);
    return save(index, actions, {
      rules: changed.map((r) => ({ ...r, implies: replace(r.implies) })),
      presets: presets.map((p) => ({
        ...p,
        available: replace(p.available),
        unavailable: replace(p.unavailable),
      })),
    });
  }
  modal(
    rule ? "Edit requirement" : "New requirement",
    controls,
    () =>
      change({
        name: name.value.trim(),
        description: description.value.trim(),
        tags: tags.value.trim().split(/\s+/).filter(Boolean),
        folders: folders.value.split("\n").map((x) => x.trim()).filter(Boolean)
          .map((path) => parseRuleFolderPath(index, path)),
        outside: outside.el.checked,
        detector: detector.value as Rule["detector"],
        implies: other.filter((t) => t.el.checked).map((t) => t.name),
      }),
    "Save",
    rule
      ? button("Delete", async () => {
        if (confirm("Remove this requirement from all presets?")) {
          await change();
          document.querySelector<HTMLDialogElement>("#edit-dialog")!.close();
        }
      }, "action danger")
      : undefined,
  );
}

function editPreset(index: Index, actions: Actions, preset?: Preset) {
  const { rules, presets } = index.data.info.settings!;
  const name = input(preset?.label), entropy = input(String(preset?.entropy ?? 2));
  name.required = entropy.required = true;
  entropy.type = "number";
  entropy.min = "0";
  entropy.step = "any";
  const states = rules.map((r) => ({
    name: r.name,
    el: select(
      [["", "Unknown"], ["yes", "Satisfied"], ["no", "Unsatisfied"]],
      preset?.available.includes(r.name) ? "yes" : preset?.unavailable.includes(r.name) ? "no" : "",
    ),
  }));
  const refs = [...index.sources.values()]
    .filter((n) => index.folderSources.get(n.id)?.id !== index.tree.root.id)
    .map((n) => ({ id: n.id, title: itemTitle(index, n) }))
    .sort((a, b) => a.title.localeCompare(b.title));
  function referencePicker(id?: number) {
    const ref = select([
      ["", "Choose a reference"],
      ...refs.map((n) => [n.id, n.title + " · " + n.id] as [number, string]),
    ], id ?? "");
    ref.required = true;
    refs.forEach((source, i) =>
      markActivity(ref.children[i + 1] as HTMLOptionElement, index, index.sources.get(source.id))
    );
    return ref;
  }
  const rows = node("div");
  const bounds = new Set<() => PresetBound>();
  function add(bound?: PresetBound) {
    const kind = select(
      [["Priority", "Priority"], ["Mint", "Mint"]],
      bound && "minutes" in bound ? "Mint" : "Priority",
    );
    const op = select([["<=", "≤"], [">=", "≥"]], bound?.op ?? "<=");
    const duration = mintSelect(bound && "minutes" in bound ? bound.minutes : "");
    const target = node("label", undefined, "control");
    let ref: HTMLSelectElement | undefined;
    function reference() {
      return ref ??= referencePicker(bound && "nid" in bound ? bound.nid : undefined);
    }
    function refresh() {
      if (kind.value === "Mint") target.replaceChildren("Duration", duration.el);
      else target.replaceChildren("Reference", reference());
    }
    kind.onchange = refresh;
    refresh();
    function read(): PresetBound {
      const operator = op.value as PresetBound["op"];
      return kind.value === "Mint"
        ? { op: operator, minutes: duration.read() }
        : { op: operator, nid: Number(reference().value) };
    }
    bounds.add(read);
    const row = node("div", undefined, "bound");
    row.append(
      label("Limit on", kind),
      label("Limit", op),
      target,
      button("Remove", () => {
        bounds.delete(read);
        row.remove();
      }),
    );
    rows.append(row);
  }
  for (const b of preset?.bounds ?? []) add(b);
  const controls = [
    label("Name", name),
    label("Target entropy in bits", entropy),
    details(
      "Requirements",
      node("p", "Unknown leaves the status to automatic checks and other requirements.", "sub"),
      ...states.map((s) => label(s.name, s.el)),
    ),
    rows,
    button("Add limit", () => add()),
  ];
  modal(
    preset ? "Edit preset" : "New preset",
    controls,
    () =>
      save(index, actions, {
        presets: update(presets, preset, {
          label: name.value.trim(),
          entropy: Number(entropy.value),
          available: states.filter((s) => s.el.value === "yes").map((s) => s.name),
          unavailable: states.filter((s) => s.el.value === "no").map((s) => s.name),
          bounds: Array.from(bounds, (read) => read()),
        }),
      }),
    "Save",
    preset && presets.length > 1
      ? button("Delete", async () => {
        if (confirm("Remove this preset?")) {
          await save(index, actions, { presets: presets.filter((p) => p !== preset) });
          document.querySelector<HTMLDialogElement>("#edit-dialog")!.close();
        }
      }, "action danger")
      : undefined,
  );
}

export const rateParametersRoute = "#parameters/rate";

const parameters = {
  contractOptions: {
    title: "Number of options",
    label: "Cards per draw",
    read: contractOptions,
    description:
      "Applies to every preset. If fewer cards are eligible, Contract offers all of them.",
  },
  ratingsPerRound: {
    title: "Round length",
    label: "Ratings per round",
    read: ratingsPerRound,
    description: "Rate pauses after this many answers. Draws count. Skipped pairs don’t.",
  },
  ratingPower: {
    title: "Pair selection",
    label: "Power (p)",
    read: ratingPower,
    description:
      "At 1, Rate seeks the largest expected reduction in total variance. Higher powers favour pairs that improve individual ratings by more. This only affects pair selection. The default is 2.",
  },
  variancePerCard: {
    title: "Rate badge",
    label: "Variance per card",
    read: variancePerCard,
    description:
      "Home shows a dot when total variance across all tournaments exceeds this value × the sum of the Cards column. The default is 1.",
  },
  comparisonHalfLifeDays: {
    title: "Comparison half-life",
    label: "Half-life in days",
    read: comparisonHalfLifeDays,
    description:
      "Each comparison’s weight halves after this many days. Saving refits Priority and keeps your comparison history intact.",
  },
  scoreEntropy: {
    title: "Score",
    label: "Baseline entropy in bits",
    read: baselineEntropy,
    description:
      "The baseline averages root Priority by draw probability, excluding Live and locked cards. Preset previews use expected root Priority. Touches use the current root Priority of the card or folder. A Score of 1 matches the baseline.",
  },
};

function parameterPanel(index: Index, actions: Actions, key: keyof typeof parameters) {
  const { title, label: caption, read, description } = parameters[key];
  const whole = key === "ratingsPerRound" || key === "contractOptions";
  const needsRefit = key === "comparisonHalfLifeDays";
  const section = panel(title);
  const current = read(index);
  const amount = input(String(current));
  amount.name = key;
  amount.type = "number";
  amount.inputMode = whole ? "numeric" : "decimal";
  amount.required = true;
  amount.min = whole || key === "ratingPower" ? "1" : "0";
  amount.step = whole ? "1" : "any";
  const form = node("form", undefined, "tools parameter-form");
  const action = needsRefit ? "Save and refit" : "Save";
  const submit = node("button", action, "action primary");
  submit.type = "submit";
  const error = node("p", undefined, "notice");
  error.setAttribute("role", "alert");
  const info = index.data.info;
  const value = () => amount.value.trim() ? Number(amount.value) : NaN;
  function updateButton() {
    // Let an existing library apply the default to its saved fits immediately.
    submit.disabled = value() === current && !(needsRefit && info[key] === undefined);
    submit.textContent = submit.disabled && info[key] !== undefined ? "Saved" : action;
    error.textContent = "";
  }
  updateButton();
  amount.oninput = updateButton;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = amount.disabled = true;
    if (needsRefit) submit.textContent = "Refitting…";
    const setting = value();
    try {
      await actions.save(index, () => {
        if (key === "variancePerCard" || key === "ratingPower") {
          return setRatePreference(index, key, setting);
        }
        const updated = indexLibrary({ ...index.data, info: { ...info, [key]: setting } });
        return needsRefit ? refit(updated) : updated;
      });
    } catch (e) {
      submit.disabled = amount.disabled = false;
      submit.textContent = action;
      error.textContent = message(e);
    }
  };
  form.append(label(caption, amount), submit);
  section.append(node("p", description, "sub"), form, error);
  return section;
}

function appearance(index: Index, actions: Actions) {
  const section = panel("Color mode");
  const options = node("div", undefined, "theme-options");
  options.setAttribute("role", "radiogroup");
  options.setAttribute("aria-label", "Color mode");
  const error = node("p", undefined, "notice");
  error.setAttribute("role", "alert");
  const info = index.data.info;
  const current = info.theme ?? "light";
  const radios = (["light", "dark"] as const).map((theme) => {
    const choice = node("label", undefined, "theme-choice");
    const preview = node("span", undefined, "theme-preview " + theme);
    preview.setAttribute("aria-hidden", "true");
    preview.append(node("span"), node("span"));
    const radio = node("input");
    radio.type = "radio";
    radio.name = "theme";
    radio.value = theme;
    radio.checked = current === theme;
    radio.onchange = async () => {
      if (!radio.checked || current === theme) return;
      error.textContent = "";
      for (const r of radios) r.disabled = true;
      try {
        await actions.save(index, () => indexLibrary({ ...index.data, info: { ...info, theme } }));
        document.querySelector<HTMLInputElement>(".theme-choice input:checked")?.focus({
          preventScroll: true,
        });
      } catch (e) {
        for (const r of radios) {
          r.disabled = false;
          r.checked = r.value === current;
        }
        error.textContent = message(e);
      }
    };
    choice.append(preview, radio, node("span", theme === "light" ? "Light" : "Dark"));
    options.append(choice);
    return radio;
  });
  section.append(options, node("p", "Your choice syncs across your devices.", "sub"), error);
  return section;
}

export function settingsPage(root: HTMLElement, index: Index, actions: Actions, route: string) {
  if (route === "#appearance") {
    root.replaceChildren(node("h1", "Appearance"), appearance(index, actions));
    return;
  }
  if (route === "#parameters") {
    const rate = button(
      "Rate",
      () => actions.go(rateParametersRoute),
      "paper panel parameter-folder",
    );
    root.replaceChildren(
      node("h1", "Parameters"),
      rate,
      parameterPanel(index, actions, "scoreEntropy"),
    );
    return;
  }
  if (route === rateParametersRoute) {
    root.replaceChildren(
      node("h1", "Rate"),
      parameterPanel(index, actions, "ratingsPerRound"),
      parameterPanel(index, actions, "ratingPower"),
      parameterPanel(index, actions, "variancePerCard"),
      parameterPanel(index, actions, "comparisonHalfLifeDays"),
    );
    return;
  }
  if (route === "#presets") {
    root.replaceChildren(
      node("h1", "Contract"),
      parameterPanel(index, actions, "contractOptions"),
      presetList(index, actions),
    );
    return;
  }
  root.replaceChildren(node("h1", "Requirements"));
  const settings = index.data.info.settings;
  if (!settings) {
    root.append(
      node(
        "p",
        "No settings are saved here. Use Data & sync to get them from another device or restore a full backup that includes them.",
      ),
    );
    return;
  }
  root.append(bar(button("New requirement", () => editRule(index, actions))));
  showRules(root, index, actions, settings.rules);
}

function presetList(index: Index, actions: Actions) {
  const presets = index.data.info.settings?.presets;
  const presetPanel = panel();
  const header = bar(node("h2", "Presets"));
  presetPanel.append(header);
  if (!presets) {
    presetPanel.append(
      node("p", "Using default presets. Sync or restore a full backup to recover your presets."),
    );
    return presetPanel;
  }
  header.append(button("New preset", () => editPreset(index, actions)));
  for (const p of presets) {
    const limits = p.bounds.map((b) => {
      if ("minutes" in b) return node("span", mintLimitText(b));
      const source = index.sources.get(b.nid);
      const name = source && index.folderSources.get(b.nid)?.id !== index.tree.root.id
        ? itemTitle(index, source)
        : "Missing note " + b.nid;
      return markActivity(node("span", "Priority " + b.op + " " + name), index, source);
    });
    const statuses = [];
    if (p.available.length) statuses.push("Satisfied · " + p.available.join(", "));
    if (p.unavailable.length) statuses.push("Unsatisfied · " + p.unavailable.join(", "));
    if (statuses.length) limits.push(node("span", statuses.join(" · ")));
    const summary = node("div", limits.length ? "" : "No restrictions", "sub");
    limits.forEach((limit, i) => summary.append(i ? " · " : "", limit));
    const line = node("div", undefined, "preset-line");
    line.append(
      node("strong", p.label + " · " + p.entropy + " bits"),
      summary,
      button("Edit", () => editPreset(index, actions, p)),
    );
    presetPanel.append(line);
  }
  return presetPanel;
}

function showRules(root: HTMLElement, index: Index, actions: Actions, rules: Rule[]) {
  if (!rules.length) return;
  const { wrap, body } = cardTable("Requirements", "rule-table", [
    "Name",
    "Description",
    "Cards",
    "Method",
  ]);
  const records = index.data.notes.map((note) => ({
    folder: home(index, note),
    note,
    route: "#card/" + note.id,
    isFolder: false,
  }));
  for (const folder of index.data.folders) {
    if (folder.metadata && folder.id !== index.tree.root.id) {
      records.push({ folder, note: folder.metadata, route: "#tree/" + folder.id, isFolder: true });
    }
  }
  for (const rule of rules) {
    const predicate = qualifiedRule(index, rule);
    const matched = records.filter((r) =>
      matches(predicate, r.folder.name, r.note.tags, r.note.live)
    );
    const folders = matched.filter((r) => r.isFolder).length;
    const cards = matched.length - folders;
    const [method, detector] = {
      manual: ["Manual", "Set manually"],
      location: ["Location", "Location within 1 km of home"],
      laptop: ["Laptop", "Detected on a laptop"],
      hours: ["Schedule", "Weekends and outside 08–18"],
    }[rule.detector];
    const description = rule.description.trim();
    const row = node("tr", undefined, "rule-row"), detail = node("tr");
    detail.hidden = true;
    const name = node("td"), toggle = node("button", rule.name, "rule-name");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    row.onclick = () => {
      detail.hidden = !detail.hidden;
      toggle.setAttribute("aria-expanded", String(!detail.hidden));
    };
    name.append(toggle);
    const preview = node("td", description, "rule-description");
    preview.title = description;
    const source = node("td", method);
    source.title = detector;
    row.append(name, preview, node("td", String(cards)), source);

    const box = node("td", undefined, "rule-details");
    box.colSpan = 4;
    if (description) box.append(node("p", description));
    box.append(node("p", explain(index, rule)));
    box.append(
      node(
        "div",
        detector + (rule.implies.length ? " · Also satisfies " + rule.implies.join(", ") : ""),
        "sub",
      ),
    );
    const list = details(
      cards + (cards === 1 ? " card" : " cards") + " · " +
        folders + (folders === 1 ? " folder" : " folders"),
    );
    list.ontoggle = () => {
      if (!list.open || list.children.length > 1) return;
      for (const r of matched) {
        const row = button(
          r.isFolder ? "Folder · " + folderLabel(index, r.folder) : r.note.title || "Untitled",
          () => actions.go(r.route),
          "match",
        );
        markTitle(row, index, r.note);
        if (!r.isFolder) row.append(node("small", folderLabel(index, r.folder), "sub"));
        list.append(row);
      }
    };
    box.append(bar(list, button("Edit", () => editRule(index, actions, rule))));
    detail.append(box);
    body.append(row, detail);
  }
  root.append(wrap);
}
