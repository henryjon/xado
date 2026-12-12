import { indexLibrary } from "./storage.ts";
import type { Index } from "./storage.ts";
import { home } from "./editor.ts";
import { configure, explain, matches } from "./rules.ts";
import type { Preset, Rule, Settings } from "./rules.ts";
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
  select,
  toggle,
} from "./actions.ts";
import type { Actions } from "./actions.ts";
import { node } from "./ui.ts";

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
  const decks = area(rule?.decks.join("\n") ?? "", 3);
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
    label("Or any folder · one full path per line", decks),
    outside.control,
    label("Automatic availability", detector),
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
        decks: decks.value.split("\n").map((x) => x.trim()).filter(Boolean),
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
      [["", "Auto"], ["yes", "Available"], ["no", "Unavailable"]],
      preset?.available.includes(r.name) ? "yes" : preset?.unavailable.includes(r.name) ? "no" : "",
    ),
  }));
  const fields = Object.keys(index.data.info.fields);
  const refs = [...index.sources.values()].sort((a, b) => a.title.localeCompare(b.title));
  const rows = node("div");
  const bounds = new Set<() => Preset["bounds"][number]>();
  function add(bound?: Preset["bounds"][number]) {
    const field = select(fields.map((f) => [f, f]), bound?.field);
    const op = select([["<=", "≤"], [">=", "≥"]], bound?.op);
    const ref = select([
      ["", "Choose a reference"],
      ...refs.map((n) => [n.id, n.title + " · " + n.id] as [number, string]),
    ], bound?.nid ?? "");
    ref.required = true;
    const read = () => ({
      field: field.value,
      op: op.value as "<=" | ">=",
      nid: Number(ref.value),
    });
    bounds.add(read);
    const row = node("div", undefined, "bound");
    row.append(
      label("Field", field),
      label("Limit", op),
      label("Reference", ref),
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
    details("Availability", ...states.map((s) => label(s.name, s.el))),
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

export function requirementsPage(root: HTMLElement, index: Index, actions: Actions) {
  root.replaceChildren(node("h1", "Requirements"));
  const settings = index.data.info.settings;
  if (!settings) {
    const box = panel("Set up this library");
    const file = input();
    file.type = "file";
    file.accept = "application/json,.json";
    file.hidden = true;
    const status = node("p", undefined, "notice");
    status.setAttribute("role", "status");
    file.onchange = async () => {
      const selected = file.files?.[0];
      if (!selected) return;
      status.textContent = "Checking settings…";
      try {
        const text = await selected.text();
        await actions.save(index, () => indexLibrary(configure(index, text)));
      } catch (error) {
        status.textContent = message(error);
      } finally {
        file.value = "";
      }
    };
    box.append(
      node(
        "p",
        "On your Mac, choose xado-settings.json once. Your rules, presets, home locations and historical model settings will sync with the library.",
      ),
      file,
      button("Load private settings", () => file.click(), "action primary"),
      status,
    );
    root.append(box);
    return;
  }
  const { rules, presets } = settings;
  const toolbar = bar(
    button("New requirement", () => editRule(index, actions)),
    button("New preset", () => editPreset(index, actions)),
  );
  root.append(toolbar);
  const presetPanel = panel("Contract presets");
  for (const p of presets) {
    const limits = p.bounds.map((b) =>
      b.field + " " + b.op + " " + (index.sources.get(b.nid)?.title || "Missing note " + b.nid)
    );
    if (p.available.length) limits.push("Available · " + p.available.join(", "));
    if (p.unavailable.length) limits.push("Unavailable · " + p.unavailable.join(", "));
    const line = node("div", undefined, "preset-line");
    line.append(
      node("strong", p.label + " · " + p.entropy + " bits"),
      node("div", limits.join(" · ") || "No restrictions", "sub"),
      button("Edit", () => editPreset(index, actions, p)),
    );
    presetPanel.append(line);
  }
  root.append(presetPanel, node("h2", "Requirements · " + rules.length));
  const records = index.data.cards.map((card) => ({
    deck: home(index, card),
    note: index.notes.get(card.nid)!,
    route: "#card/" + card.id,
    folder: false,
  }));
  for (const deck of index.data.decks) {
    if (deck.metadata) {
      records.push({ deck, note: deck.metadata, route: "#tree/" + deck.id, folder: true });
    }
  }
  for (const rule of rules) {
    const matched = records.filter((r) => matches(rule, r.deck.name, r.note.tags));
    const folders = matched.filter((r) => r.folder).length;
    const box = panel(rule.name);
    const detector = {
      manual: "Set manually",
      location: "Location within 1 km of home",
      laptop: "Detected on a laptop",
      hours: "Weekends and outside 08–18",
    }[rule.detector];
    box.append(node("p", explain(rule)));
    if (rule.description) box.append(node("div", rule.description, "sub"));
    box.append(
      node(
        "div",
        detector + (rule.implies.length ? " · Also satisfies " + rule.implies.join(", ") : ""),
        "sub",
      ),
    );
    const list = details((matched.length - folders) + " cards · " + folders + " folders");
    list.ontoggle = () => {
      if (!list.open || list.childElementCount > 1) return;
      for (const r of matched) {
        const row = button(
          r.folder ? "Folder · " + r.deck.name : r.note.title || "Untitled",
          () => actions.go(r.route),
          "match",
        );
        if (!r.folder) row.append(node("small", r.deck.name, "sub"));
        list.append(row);
      }
    };
    box.append(bar(list, button("Edit", () => editRule(index, actions, rule))));
    root.append(box);
  }
}
