import { bar, button, details, message, modal, panel } from "./actions.ts";
import type { Actions } from "./actions.ts";
import type { Folder, Index } from "./storage.ts";
import {
  defaultPresets,
  distribution,
  lockedCardCount,
  MissingPriority,
  offer,
  prepare,
  presetScores,
  requirementStates,
  unlockedLiveCards,
} from "./contract.ts";
import type { Distribution, Selection, Session } from "./contract.ts";
import { atHome } from "./rules.ts";
import type { Context, Rule } from "./rules.ts";
import { claimButton, edit, lockoutButton, touchWithNoteButton } from "./edit-ui.ts";
import { lock, setLive, touch } from "./editor.ts";
import { earnedScore, needsClaim } from "./history.ts";
import { mintLimitText, mintText } from "./mint-ui.ts";
import { priorityTable } from "./tables.ts";
import { folderLabel, itemNotes, urlField } from "./tree.ts";
import {
  cardTable,
  itemIcon,
  markActivity,
  markTitle,
  node,
  scoreLabel,
  timestamp,
  webLink,
} from "./ui.ts";

function session(): Session {
  const laptop = /Macintosh|Windows|Linux x86/i.test(navigator.userAgent) &&
    !(navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));
  return { laptop, overrides: new Map() };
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
      if (error instanceof MissingPriority) throw error;
      errors.set(p.label, message(error));
    }
  }
  return { presets, metrics, errors };
}

// Keep only the inputs while navigating away from a draw. A new library
// snapshot, including one received by sync, starts a fresh session.
const lastContract = new WeakMap<Index, { filters: Session; selected: string }>();

function withPriority(root: HTMLElement, actions: Actions, heading: string, render: () => void) {
  try {
    render();
  } catch (error) {
    if (!(error instanceof MissingPriority)) throw error;
    const notice = node("p", error.message, "notice");
    notice.setAttribute("role", "alert");
    root.replaceChildren(
      node("h1", heading),
      notice,
      button("Open Rate", () => actions.go("#competitions"), "action primary"),
    );
  }
}

export function priorityTablePage(root: HTMLElement, index: Index, actions: Actions) {
  withPriority(root, actions, "Priority table", () => renderTable(root, index, actions));
}

function renderTable(root: HTMLElement, index: Index, actions: Actions) {
  const s = prepare(index);
  const recent = lastContract.get(index);
  const filters = recent?.filters ?? session();
  const { metrics, errors } = presetResults(s, filters);
  const unrestricted = distribution(s, defaultPresets[0], filters);
  root.replaceChildren(
    node("h1", "Priority table"),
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
        priorityTablePage(root, index, actions);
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
  root.append(priorityTable(s, metrics, sort, unrestricted, actions.go));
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

function choiceRequirements(needs: string[], filters: Session, refresh: () => void) {
  const list = node("p", needs.length ? "" : "No discrete requirements", "sub");
  for (const [i, name] of needs.entries()) {
    const mark = button(name, () => {
      filters.overrides.set(name, false);
      refresh();
    }, "contract-requirement");
    mark.setAttribute("aria-label", "Mark " + name + " unsatisfied for this session");
    if (i) list.append(" · ");
    list.append(mark);
  }
  return list;
}

function folderCell(index: Index, source: Folder) {
  const [first, ...rest] = folderLabel(index, source).split("/");
  const folder = node("td", first);
  for (const part of rest) folder.append("/", node("wbr"), part);
  return folder;
}

export function renderLiveCards(
  count: HTMLElement,
  list: HTMLElement,
  index: Index | null,
  actions: Actions,
) {
  const live = index ? unlockedLiveCards(index) : [];
  count.textContent = String(live.length);
  if (!index || !live.length) {
    list.replaceChildren(node("p", "No eligible live cards.", "sub"));
    return;
  }
  const { wrap, body } = cardTable("Live cards", "live-cards", ["Title", "Folder", "Action"]);
  for (const { note, folder } of live) {
    const link = button(note.title || "Untitled", () => actions.go("#card/" + note.id), "match");
    const row = node("tr"), title = node("td");
    title.append(markTitle(link, index, note));
    const action = node("td");
    const lockout = lockoutButton(index, actions, note);
    lockout.setAttribute("aria-label", "Lockout · " + (note.title || "Untitled"));
    action.append(lockout);
    row.append(title, folderCell(index, folder), action);
    body.append(row);
  }
  list.replaceChildren(wrap);
}

const lockoutDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "short" });
const lockoutTime = new Intl.DateTimeFormat("en-GB", { timeStyle: "medium", hourCycle: "h23" });

function lockoutDateCell(at?: number) {
  if (at === undefined) return node("td", "Unknown", "sub");
  const cell = node("td");
  const time = node("time", lockoutDate.format(at));
  time.dateTime = new Date(at).toISOString();
  time.append(" ", node("span", lockoutTime.format(at)));
  cell.append(time);
  return cell;
}

function temporaryLockouts({ index, locked, now }: Selection, actions: Actions) {
  const count = lockedCardCount(index, now);
  const label = "Temporary lockouts";
  const total = count + (count === 1 ? " card" : " cards");
  const section = details(label + " · " + locked.length + " (" + total + ")");
  const { wrap, body } = cardTable(label, "lockout-table", [
    "Item",
    "Cards",
    "Set",
    "Release",
    "Action",
  ]);
  // For undated entries and ties, the last lockout added comes first.
  const newest = locked.toReversed().sort((a, b) => (b.setAt ?? 0) - (a.setAt ?? 0));
  for (const entry of newest) {
    const { kind, id, setAt, until } = entry;
    const item = kind === "note" ? index.notes.get(id) : index.folders.get(id);
    let title = kind === "note" ? "Missing card" : "Missing folder";
    let cards = 0;
    if (item && "schedules" in item) {
      title = item.title || "Untitled";
      cards = 1;
    } else if (item) {
      title = id === index.tree.root.id ? "All cards" : folderLabel(index, item);
      cards = index.tree.byId.get(id)?.total ?? 0;
    }
    const row = node("tr"), name = node("td"), action = node("td");
    if (item) name.append(itemIcon(index, item));
    name.append(markActivity(node("span", title), index, item));
    const unlock = button(
      "Unlock",
      () => actions.save(index, () => lock(index, { ...entry, until: 0 })),
    );
    unlock.setAttribute("aria-label", "Unlock · " + title);
    action.append(unlock);
    row.append(
      name,
      node("td", String(cards)),
      lockoutDateCell(setAt),
      lockoutDateCell(until),
      action,
    );
    body.append(row);
  }
  section.append(wrap);
  return section;
}

function recentTouches({ index, items, now }: Selection) {
  const history = index.data.touches.filter((t) =>
    t.at <= now && t.at >= now - 48 * 3600000 && items.has(t.nid)
  ).sort((a, b) => b.at - a.at);
  const label = "Touched in the last 48 hours";
  const section = details(label + " · " + history.length);
  if (!history.length) {
    section.append(node("p", "No recent touches.", "sub"));
    return section;
  }
  const { wrap, body } = cardTable(label, "recent-touches", ["Title", "Folder", "Touched"]);
  for (const event of history) {
    const { nid, title, at } = event;
    const item = items.get(nid)!;
    const row = node("tr"), when = node("td");
    const time = node("time", timestamp.format(at));
    time.dateTime = new Date(at).toISOString();
    when.append(time);
    if (needsClaim(event)) {
      when.append(scoreLabel(event.score, "Score at touch"), node("span", "Awaiting claim", "sub"));
    } else {
      const earned = earnedScore(event);
      if (earned !== undefined) when.append(scoreLabel(earned, "Earned"));
    }
    row.append(
      markActivity(node("td", title || item.note.title || "Untitled"), index, item.note),
      folderCell(index, item.folder),
      when,
    );
    body.append(row);
  }
  section.append(wrap);
  return section;
}

// Continue after Z with AA, AB, etc. so every option has a distinct label.
function optionLetter(index: number) {
  let label = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

export function contractView(root: HTMLElement, actions: Actions) {
  let filters = session();
  let selected = "";
  let lockouts: HTMLDetailsElement | undefined;
  // Keep the eligible choices when edits or filters refresh this draw.
  let offered: number[] = [];
  let locationStatus = "";
  let choosing = false;
  let completed:
    | { nid: number; title: string; url: string; copied: boolean; score?: number }
    | undefined;
  let current: Index;
  return render;
  function render(index: Index) {
    withPriority(root, actions, "Contract", () => show(index));
  }
  function show(index: Index) {
    current = index;
    lastContract.delete(index);
    root.replaceChildren(node("h1", "Contract"));
    const { settings } = index.data.info;
    if (completed) {
      const { nid, score } = completed;
      const result = panel(score !== undefined ? "Touch saved" : "Card is live");
      result.append(
        markTitle(node("p", completed.title), index, index.notes.get(nid)),
      );
      if (score !== undefined) {
        result.append(scoreLabel(score, "Score at touch"));
        result.append(node("p", "Open Claim on Home to earn points for this touch.", "sub"));
      } else result.append(node("p", "No touch recorded", "sub"));
      if (completed.url) {
        const url = node("p");
        url.append(completed.copied ? "URL copied" : webLink(completed.url));
        result.append(url);
      }
      const tools = bar(button("New contract", () => {
        // A touch continues the session. Set live returns to the preset list.
        if (score === undefined) {
          selected = "";
          locationStatus = "";
          filters = session();
        }
        completed = undefined;
        offered = [];
        refresh();
      }, "action primary"));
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
    if (!preset) {
      selected = "";
      offered = [];
    }
    if (!settings) {
      root.append(
        node("p", "Using default presets. Sync or restore a full backup to recover your settings."),
        button("Settings", () => actions.go("#settings")),
      );
    }
    function refresh() {
      render(index);
      scrollTo(0, 0);
    }
    if (settings?.homes.length && s.rules.some((r) => r.detector === "location")) {
      const toolbar = bar();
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
      root.append(toolbar);
    }
    if (locationStatus) root.append(node("p", locationStatus, "sub"));
    if (s.rules.length) {
      const states = metrics.get(selected)?.states ?? requirementStates(s, filters);
      root.append(requirementSummary(s.rules, states, filters, refresh));
    }
    const stats = (d: Distribution) => [
      String(d.leaves.length),
      d.beta.toFixed(3),
      d.entropy.toFixed(3),
    ];
    if (!preset) {
      const pick = panel("Choose a preset");
      const { wrap, body } = cardTable("Contract presets", "preset-table", [
        "Preset",
        "Eligible",
        "Beta",
        "Bits",
        "E[score]",
      ]);
      const scores = presetScores(s, metrics);
      for (const p of presets) {
        const d = metrics.get(p.label);
        const row = node("tr"), name = node("td");
        const b = button(p.label, () => {
          selected = p.label;
          refresh();
        }, "match");
        name.append(b);
        row.append(name);
        if (d) {
          const score = scores.get(p.label);
          const cell = node("td");
          cell.append(
            score === undefined ? node("small", "—", "card-score") : scoreLabel(score, ""),
          );
          row.append(...stats(d).map((text) => node("td", text)), cell);
          row.className = "preset-choice";
          row.onclick = (event) => {
            if (event.target !== b) b.click();
          };
        } else {
          b.disabled = true;
          const error = node("td", errors.get(p.label), "notice");
          error.colSpan = 4;
          row.append(error);
        }
        body.append(row);
      }
      pick.append(wrap);
      root.append(pick);
      if (errors.size) {
        root.append(button("Edit Contract presets", () => actions.go("#presets")));
      }
    } else {
      const result = offer(s, preset, filters, offered);
      const { items, base, scores } = result;
      offered = items.map((i) => i.note.id);
      const [eligible, beta, bits] = stats(base);
      root.append(
        node("h2", selected),
        node("p", eligible + " eligible · β " + beta + " · " + bits + " bits", "sub"),
      );
      for (const b of base.bounds) {
        if ("minutes" in b) {
          root.append(node("div", mintLimitText(b), "sub"));
          continue;
        }
        root.append(
          markActivity(
            node("div", "Priority " + b.op + " " + b.title + " · " + b.value.toFixed(4), "sub"),
            index,
            index.sources.get(b.nid),
          ),
        );
      }
      const choices = node("div", undefined, "choices");
      for (const [k, item] of items.entries()) {
        const { folder, note, needs } = item;
        const box = panel();
        const letter = items.length > 1 ? optionLetter(k) : undefined;
        const meta = node("div", undefined, "contract-meta");
        meta.append(node("span", folderLabel(index, folder), "sub"), scoreLabel(scores[k]));
        box.append(
          meta,
          markTitle(node("h2", note.title || "Untitled"), index, note),
        );
        const body = itemNotes(note);
        if (body) box.append(node("p", body, "body-text"));
        box.append(choiceRequirements(needs, filters, refresh));
        const choose = async (action: "touch" | "live", text?: string) => {
          if (choosing) return;
          choosing = true;
          try {
            const url = note.fields[urlField(note)]?.trim() || "";
            const copying = url && navigator.clipboard
              ? navigator.clipboard.writeText(url).then(() => true, () => false)
              : false;
            const next = await actions.save(
              index,
              () =>
                action === "touch" ? touch(index, note.id, text) : setLive(index, note.id, true),
            );
            completed = {
              nid: note.id,
              title: note.title,
              url,
              copied: await copying,
              score: action === "touch" ? next.data.touches.at(-1)!.score : undefined,
            };
            render(current === index ? next : current);
            scrollTo(0, 0);
          } finally {
            choosing = false;
          }
        };
        const liveButton = button("Set live", () => choose("live"));
        liveButton.setAttribute(
          "aria-label",
          ["Set live", letter, note.title].filter(Boolean).join(" · "),
        );
        box.append(
          bar(
            button(letter ? "Choose " + letter : "Choose", () => choose("touch"), "action primary"),
            liveButton,
            touchWithNoteButton(note, (text) => choose("touch", text), letter),
          ),
          bar(
            button("Edit", () => edit(index, actions, folder, note)),
            claimButton(index, actions, note.id),
            lockoutButton(index, actions, note),
          ),
          node(
            "p",
            "Priority · " + item.priority.toFixed(4) + " · Mint · " + mintText(item.mint),
            "sub",
          ),
        );
        choices.append(box);
      }
      if (!items.length) {
        root.append(
          node(
            "p",
            "No eligible cards. Check Live cards, requirements, lockouts and preset limits.",
          ),
        );
      }
      root.append(choices);
      if (result.betas.length) {
        root.append(
          node("div", "Draw β · " + result.betas.map((b) => b.toFixed(4)).join(" → "), "sub"),
        );
      }
    }
    if (selected || filters.overrides.size || filters.nearHome !== undefined) {
      lastContract.set(index, { filters, selected });
    }
    if (s.locked.length) {
      const section = temporaryLockouts(s, actions);
      section.open = lockouts?.open ?? false;
      lockouts = section;
      root.append(section);
    } else lockouts = undefined;
    root.append(recentTouches(s));
  }
}
