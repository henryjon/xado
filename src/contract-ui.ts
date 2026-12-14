import { bar, button, details, message, modal, panel, toggle } from "./actions.ts";
import type { Actions } from "./actions.ts";
import type { Index } from "./storage.ts";
import { defaultPresets, distribution, offer, prepare } from "./contract.ts";
import type { Distribution, Item, Selection, Session } from "./contract.ts";
import { atHome } from "./rules.ts";
import type { Context, Rule } from "./rules.ts";
import { edit, timing } from "./edit-ui.ts";
import { lock, setLive, touch } from "./editor.ts";
import { samplingTables } from "./tables.ts";
import { folderLabel } from "./tree.ts";
import { markRecurring, node, timestamp, webLink } from "./ui.ts";

function session(): Session {
  const laptop = /Macintosh|Windows|Linux x86/i.test(navigator.userAgent) &&
    !(navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));
  return { laptop, overrides: new Map(), limits: new Map() };
}

function presetResults(s: Selection, filters: Session) {
  const saved = s.index.data.info.settings?.presets;
  const presets = saved?.length ? saved : defaultPresets;
  const metrics = new Map<string, Distribution>();
  const errors = new Map<string, string>();
  for (const p of presets) {
    try {
      metrics.set(p.label, distribution(s, p, filters));
    } catch (error) {
      errors.set(p.label, message(error));
    }
  }
  return { presets, metrics, errors };
}

// Keep only the inputs while navigating away from a draw. A new library
// snapshot, including one received by sync, starts a fresh session.
const lastContract = new WeakMap<Index, { filters: Session; selected: string }>();

export function tournamentTablesPage(root: HTMLElement, index: Index, actions: Actions) {
  const s = prepare(index);
  const recent = lastContract.get(index);
  const filters = recent?.filters ?? session();
  const { metrics, errors } = presetResults(s, filters);
  const unrestricted = distribution(s, defaultPresets[0], filters);
  root.replaceChildren(
    node("h1", "Tournament tables"),
    node(
      "p",
      "Each ln P column shows the natural log of the sampling probability for that preset. Folder probabilities include all eligible descendants. −∞ means excluded.",
    ),
  );
  if (recent) {
    const order = recent.selected ? " Sorted by " + recent.selected + "." : "";
    root.append(bar(
      node("span", "Using your latest Contract settings." + order, "sub"),
      button("Reset table view", () => {
        lastContract.delete(index);
        tournamentTablesPage(root, index, actions);
      }),
    ));
  }
  for (const [name, error] of errors) {
    root.append(node("p", name + " · " + error, "notice"));
  }
  if (errors.size) {
    root.append(button("Edit Contract presets", () => actions.go("#presets")));
  }
  const sort = recent?.selected || metrics.keys().next().value || "";
  root.append(samplingTables(index, metrics, sort, unrestricted));
}

function editRequirements(rules: Rule[], filters: Session, refresh: () => void) {
  const overrides = new Map(filters.overrides);
  const rows = rules.map(({ name }) => {
    const row = node("div", undefined, "requirement-edit");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", name);
    row.append(node("strong", name));
    const choices = [true, false].map((value) => {
      const option = node("button", value ? "Satisfied" : "Unsatisfied", "action");
      option.type = "button";
      option.setAttribute("aria-pressed", String(overrides.get(name) === value));
      option.onclick = () => {
        if (overrides.get(name) === value) overrides.delete(name);
        else overrides.set(name, value);
        for (const choice of choices) {
          choice.option.setAttribute("aria-pressed", String(overrides.get(name) === choice.value));
        }
      };
      row.append(option);
      return { option, value };
    });
    return row;
  });
  modal("Session requirements", [
    node(
      "p",
      "Choose a status for this session. Tap it again to return to the preset and automatic checks.",
    ),
    ...rows,
  ], () => {
    filters.overrides = overrides;
    refresh();
  }, "Apply");
}

function requirementSummary(rules: Rule[], states: Context, filters: Session, refresh: () => void) {
  const summary = node("div", undefined, "requirement-summary");
  for (const satisfied of [true, false]) {
    const names = rules.filter((r) => states.get(r.name) === satisfied).map((r) => r.name);
    const group = node("div");
    group.append(
      node("strong", satisfied ? "Satisfied requirements" : "Unsatisfied requirements"),
      node("div", names.join(", ") || "None", "sub"),
    );
    summary.append(group);
  }
  const edit = button("Edit", () => editRequirements(rules, filters, refresh));
  edit.setAttribute("aria-label", "Edit session requirements");
  summary.append(edit);
  return summary;
}

function excuses(items: Item[], filters: Session, refresh: () => void) {
  const names = [...new Set(items.flatMap((i) => i.needs))];
  const needs = names.map((name) => ({ name, ...toggle(name, false) }));
  const limits = Object.keys(items[0].values).map((field) => {
    const value = Math.min(...items.map((i) => i.values[field]));
    return { field, value, ...toggle(field + " ≥ " + value.toFixed(4), false) };
  });
  modal("Excuses", [
    node("p", "Exclude any matches for the rest of this session."),
    ...needs.map((n) => n.control),
    node("p", "Exclude this value and higher"),
    ...limits.map((l) => l.control),
  ], () => {
    for (const n of needs) if (n.el.checked) filters.overrides.set(n.name, false);
    for (const l of limits) {
      if (l.el.checked) {
        filters.limits.set(l.field, Math.min(l.value, filters.limits.get(l.field) ?? Infinity));
      }
    }
    refresh();
  }, "Apply exclusions");
}

function recentTouches({ index, items, now }: Selection) {
  const history = index.data.touches.filter((t) =>
    t.at <= now && t.at >= now - 48 * 3600000 && index.notes.has(t.nid)
  ).sort((a, b) => b.at - a.at);
  const label = "Touched in the last 48 hours";
  const section = details(label + " · " + history.length);
  if (!history.length) {
    section.append(node("p", "No recent touches.", "sub"));
    return section;
  }
  const wrap = node("div", undefined, "table-view");
  const table = node("table", undefined, "recent-touches");
  table.setAttribute("aria-label", label);
  const head = node("thead"), headers = node("tr"), body = node("tbody");
  for (const name of ["Title", "Folder", "Touched"]) {
    const header = node("th", name);
    header.scope = "col";
    headers.append(header);
  }
  head.append(headers);
  for (const { nid, title, at } of history) {
    const item = items.get(nid)!;
    const [first, ...rest] = folderLabel(index, item.deck).split("::");
    const folder = node("td", first);
    for (const part of rest) folder.append("::", node("wbr"), part);
    const row = node("tr"), when = node("td");
    const time = node("time", timestamp.format(at));
    time.dateTime = new Date(at).toISOString();
    when.append(time);
    row.append(node("td", title || item.note.title || "Untitled"), folder, when);
    body.append(row);
  }
  table.append(head, body);
  wrap.append(table);
  section.append(wrap);
  return section;
}

export function contractView(root: HTMLElement, actions: Actions) {
  let filters = session();
  let selected = "";
  // Returning to a preset keeps its eligible choices until a contract is chosen.
  const offered = new Map<string, number[]>();
  let locationStatus = "";
  let choosing = false;
  let completed:
    | { nid: number; title: string; url: string; copied: boolean; touched: boolean }
    | undefined;
  let current: Index;
  return function render(index: Index) {
    current = index;
    lastContract.delete(index);
    root.replaceChildren(node("h1", "Contract"));
    const { settings } = index.data.info;
    if (completed) {
      const result = panel(completed.touched ? "Touch saved" : "Card is live");
      result.append(
        markRecurring(node("p", completed.title), index, index.notes.get(completed.nid)),
      );
      if (!completed.touched) result.append(node("p", "No touch recorded", "sub"));
      if (completed.url) {
        const url = node("p");
        url.append(completed.copied ? "URL copied" : webLink(completed.url));
        result.append(url);
      }
      const tools = bar(button("New contract", () => {
        completed = undefined;
        offered.clear();
        reset();
      }, "action primary"));
      const { nid } = completed;
      if (index.notes.has(nid)) {
        tools.append(button("Go to item", () => actions.go("#card/" + nid)));
      }
      result.append(tools);
      root.append(result);
      return;
    }
    const s = prepare(index);
    const { presets, metrics, errors } = presetResults(s, filters);
    const preset = presets.find((p) => p.label === selected && !errors.has(p.label));
    // Show the exact same decisions used to filter cards for this draw.
    const currentDraw = metrics.get(selected) ?? distribution(s, defaultPresets[0], filters);
    if (!preset) {
      selected = "";
      const live = currentDraw.leaves.filter((e) => e.item.note.live);
      const list = details("Live cards · " + live.length);
      for (const { item: { note } } of live) {
        const row = button(note.title || "Untitled", () => actions.go("#card/" + note.id), "match");
        list.append(markRecurring(row, index, note));
      }
      if (!live.length) list.append(node("p", "No eligible live cards.", "sub"));
      root.append(list);
    }
    if (!settings) {
      root.append(
        node("p", "Using default presets. Sync or restore a full backup to recover your settings."),
        button("Settings", () => actions.go("#settings")),
      );
    }
    function reset() {
      selected = "";
      locationStatus = "";
      filters = session();
      render(index);
    }
    function refresh() {
      render(index);
      scrollTo(0, 0);
    }
    const toolbar = bar();
    if (selected) {
      toolbar.append(button("Change preset", () => {
        selected = "";
        refresh();
      }));
    }
    if (settings?.homes.length && s.rules.some((r) => r.detector === "location")) {
      toolbar.append(button("Check location", async () => {
        const status = node("span", "Checking…", "sub");
        toolbar.append(status);
        try {
          const position = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              maximumAge: 60000,
              timeout: 12000,
            });
          });
          if (index !== current) return;
          const { latitude, longitude } = position.coords;
          const near = atHome(settings.homes, latitude, longitude);
          filters.nearHome = near;
          locationStatus = near ? "Within 1 km of home" : "Away from home";
        } catch {
          if (index !== current) return;
          filters.nearHome = undefined;
          locationStatus = "Location check failed. You can set requirements manually.";
        }
        if (index === current) refresh();
      }));
    }
    toolbar.append(button("Reset session", reset));
    root.append(toolbar);
    if (locationStatus) root.append(node("p", locationStatus, "sub"));
    if (s.rules.length) {
      root.append(requirementSummary(s.rules, currentDraw.states, filters, refresh));
    }
    for (const [field, limit] of filters.limits) {
      root.append(node("p", field + " < " + limit.toFixed(4), "sub"));
    }
    if (filters.overrides.size || filters.limits.size || filters.nearHome !== undefined) {
      root.append(button("Clear filters", () => {
        filters = session();
        locationStatus = "";
        refresh();
      }));
    }
    const stats = (d: Distribution) =>
      d.leaves.length + " eligible · β " + d.beta.toFixed(3) + " · " + d.entropy.toFixed(3) +
      " bits";
    if (!preset) {
      const pick = panel("Choose a preset");
      for (const p of presets) {
        const d = metrics.get(p.label);
        const b = button(p.label, () => {
          selected = p.label;
          refresh();
        }, "match");
        b.append(node("small", d ? stats(d) : errors.get(p.label), "sub"));
        b.disabled = !d;
        pick.append(b);
      }
      root.append(pick);
      if (errors.size) {
        root.append(button("Edit Contract presets", () => actions.go("#presets")));
      }
    } else {
      const result = offer(s, preset, filters, offered.get(selected));
      const { items, base } = result;
      offered.set(selected, items.map((i) => i.note.id));
      root.append(node("h2", selected), node("p", stats(base), "sub"));
      for (const b of base.bounds) {
        root.append(
          node("div", b.field + " " + b.op + " " + b.title + " · " + b.value.toFixed(4), "sub"),
        );
      }
      const pair = node("div", undefined, "choices");
      for (const [k, item] of items.entries()) {
        const { deck, note, needs } = item;
        const box = panel();
        const letter = k === 0 ? "A" : "B";
        box.append(
          node("div", folderLabel(index, deck), "sub"),
          markRecurring(node("h2", note.title || "Untitled"), index, note),
        );
        const body = note.body || note.fields.Notes;
        if (body) box.append(node("p", body, "body-text"));
        box.append(node("p", needs.join(" · ") || "No discrete requirements", "sub"));
        const choose = async (action: "touch" | "live") => {
          if (choosing) return;
          choosing = true;
          try {
            const url = note.fields.Url?.trim() || "";
            const copying = url && navigator.clipboard
              ? navigator.clipboard.writeText(url).then(() => true, () => false)
              : false;
            const next = action === "live" && note.live
              ? index
              : await actions.save(index, () =>
                action === "touch" ? touch(index, note.id) : setLive(index, note.id, true));
            completed = {
              nid: note.id,
              title: note.title,
              url,
              copied: await copying,
              touched: action === "touch",
            };
            render(current === index ? next : current);
            scrollTo(0, 0);
          } finally {
            choosing = false;
          }
        };
        const liveButton = button("Set live", () => choose("live"));
        liveButton.setAttribute("aria-label", "Set live · " + letter + " · " + note.title);
        box.append(
          bar(
            button("Choose " + letter, () => choose("touch"), "action primary"),
            liveButton,
          ),
          bar(
            button("Excuses", () => excuses([item], filters, refresh)),
            button("Backdate or lock", () => timing(index, actions, note, deck)),
            button("Edit", () => edit(index, actions, deck, note)),
          ),
          details(
            "Scores",
            ...Object.entries(item.values).map(([field, v]) =>
              node("p", field + " · " + v.toFixed(4))
            ),
          ),
        );
        pair.append(box);
      }
      if (!items.length) {
        root.append(
          node("p", "No eligible cards. Check requirements, lockouts and preset limits."),
        );
      }
      root.append(pair);
      if (items.length === 2) {
        root.append(bar(button("Excuses for both", () => excuses(items, filters, refresh))));
      }
      if (result.betas.length) {
        root.append(
          node("div", "Draw β · " + result.betas.map((b) => b.toFixed(4)).join(" → "), "sub"),
        );
      }
    }
    if (
      selected || filters.overrides.size || filters.limits.size || filters.nearHome !== undefined
    ) {
      lastContract.set(index, { filters, selected });
    }
    const locked = (index.data.info.lockouts ?? []).filter((l) => l.until > s.now);
    if (locked.length) {
      const section = details("Temporary lockouts · " + locked.length);
      for (const l of locked) {
        const deck = index.decks.get(l.id);
        const title = l.kind === "note"
          ? index.notes.get(l.id)?.title ?? "Missing card"
          : l.id === index.tree.root.id
          ? "All cards"
          : deck
          ? folderLabel(index, deck)
          : "Missing folder";
        section.append(
          bar(
            node("span", title + " · " + timestamp.format(l.until)),
            button("Unlock", () => actions.save(index, () => lock(index, { ...l, until: 0 }))),
          ),
        );
      }
      root.append(section);
    }
    root.append(recentTouches(s));
  };
}
