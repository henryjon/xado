import {
  currentFormat,
  loadLocal,
  openLibrary,
  readBackup,
  score,
  updateParameters,
  writeLocal,
} from "./storage.ts";
import type { Fit, Folder, Index, Link, Local, Note } from "./storage.ts";
import { normalizeKey, SyncError, syncOnce } from "./sync.ts";
import type { Choice, Conflict } from "./sync.ts";
import {
  itemRecurrence,
  modeFor,
  resolveParameter,
  startsPriorityTournament,
} from "./parameters.ts";
import type { Parameters } from "./parameters.ts";
import type { FolderNode } from "./tree.ts";
import { folderLabel, folderPath, itemTitle, tournamentLabel } from "./tree.ts";
import { startOffline } from "./offline.ts";
import { element, markRecurring, node, pair, raw, timestamp, webLink } from "./ui.ts";
import { activityPage, prepareActivity, renderActivity } from "./activity.ts";

import { button, message, refit, switchControl } from "./actions.ts";
import type { Actions } from "./actions.ts";
import { cardActions, edit, historyButtons, newFolder, renderCardLockouts } from "./edit-ui.ts";
import { ensureFolder, setLive, setRecurring } from "./editor.ts";
import { settingsPage } from "./requirements-ui.ts";
import { contractView, tournamentTablesPage } from "./contract-ui.ts";
import { activeLockouts } from "./contract.ts";
import { competitionsView } from "./competitions-ui.ts";

const dialog = document.querySelector("dialog")!;
const search = element<HTMLInputElement>("search");
const backupFile = element<HTMLInputElement>("backup-file");
const save = element<HTMLButtonElement>("export");
const remove = element<HTMLButtonElement>("remove");
const restore = element<HTMLButtonElement>("restore");
const result = element("result");
const rows = element("rows");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
let db: IDBDatabase;
let local: Local;
let descending = true;
let tree: Index["tree"] | null = null;
let currentFolder: FolderNode | undefined;
let renderedList = "";
const positions = new Map<string, {
  y: number;
  row?: string;
  query: string;
  descending: boolean;
  expanded: boolean;
}>();

function icon(kind: "folder" | "tournament" | "cards") {
  const image = node("img");
  image.src = "./" + kind + ".svg";
  image.alt = kind === "tournament"
    ? "Priority tournament folder"
    : kind === "folder"
    ? "Folder"
    : "Card";
  image.width = 26;
  image.height = 24;
  return image;
}

function rowName(index: Index, name: string, note?: Note) {
  const label = node("span", undefined, "row-name");
  label.append(node("span", name));
  return markRecurring(label, index, note);
}

function renderList() {
  const library = local?.library;
  if (!library) return;
  const query = search.value.trim().toLocaleLowerCase();
  if (activityPage(renderedList)) {
    renderActivity(library, renderedList, query, descending);
    return;
  }
  const matches = (name: string) => name.toLocaleLowerCase().includes(query);
  const title = (note: Note) => note.title || "Untitled";
  const folders = currentFolder?.children.filter((child) => matches(child.name)) ?? [];
  const cards = (currentFolder?.cards ?? library.data.notes).filter((note) => matches(title(note)));
  cards.sort((a, b) => descending ? b.id - a.id : a.id - b.id);

  element("count").textContent = cards.length.toLocaleString();
  element("count").hidden = !!currentFolder;
  element("sort").textContent = descending ? "Created ↓" : "Created ↑";
  element("sort").hidden = !!currentFolder && !currentFolder.cards.length;
  const none = element("none");
  none.hidden = cards.length + folders.length > 0;
  none.textContent = !currentFolder
    ? "No matching titles"
    : query
    ? "No matching folders or cards"
    : currentFolder.parent
    ? "This folder is empty."
    : "No folders or cards yet.";

  const fragment = document.createDocumentFragment();
  for (const child of folders) {
    const tournament = startsPriorityTournament(library, child.id);
    const button = node("button", undefined, tournament ? "row folder tournament" : "row folder");
    button.id = "folder-" + child.id;
    button.dataset.folder = String(child.id);
    const count = child.total.toLocaleString() + (child.total === 1 ? " card" : " cards");
    button.append(
      icon(tournament ? "tournament" : "folder"),
      rowName(library, child.name, library.folders.get(child.id)?.metadata),
      node("small", count),
    );
    fragment.append(button);
  }
  for (const note of cards) {
    const button = node("button", undefined, "row");
    button.id = "note-" + note.id;
    button.dataset.nid = String(note.id);
    const time = node("time", date.format(note.id));
    time.dateTime = new Date(note.id).toISOString();
    if (currentFolder) button.append(icon("cards"));
    button.append(rowName(library, title(note), note), time);
    fragment.append(button);
  }
  rows.replaceChildren(fragment);
}

function section(title: string) {
  const block = node("section", undefined, "paper");
  block.append(node("h2", title));
  return block;
}

function detailSwitch(
  index: Index,
  id: string,
  label: string,
  saved: boolean,
  change: (enabled: boolean) => Index,
  fields: string[] = [],
) {
  const { control, el } = switchControl(label, saved);
  el.id = id;
  el.disabled = busy || !!conflict;
  el.onchange = async () => {
    const route = location.hash;
    const y = scrollY;
    const checked = el.checked;
    try {
      await saveEdit(index, () => change(checked), fields);
      if (location.hash === route) {
        if (route.startsWith("#card/")) scrollTo(0, y);
        document.getElementById(id)?.focus({ preventScroll: true });
      }
    } catch (error) {
      el.checked = saved;
      openData();
      result.textContent = "Could not save " + label + ". " + message(error);
    }
  };
  return { control, el };
}

function recurringControl(index: Index, folder: Folder, cardNote?: Note) {
  const { forced, affectsPriority, inheritedFrom } = itemRecurrence(index, folder, cardNote);
  const { control, el } = detailSwitch(
    index,
    cardNote ? "card-recurring" : "folder-recurring",
    "Recurring",
    (cardNote ?? folder.metadata)?.recurring ?? false,
    (checked) => setRecurring(index, cardNote ?? folder, checked),
    affectsPriority ? ["Priority"] : [],
  );
  const group = node("div", undefined, "recurrence");
  group.append(control);
  const reason = forced
    ? "All recurring is on for this tournament. Your individual setting takes effect when it’s off."
    : inheritedFrom !== undefined
    ? "This switch is independent of the Priority shared by " +
      folderLabel(index, index.folders.get(inheritedFrom)!) + "."
    : "";
  if (reason) {
    const hint = node("div", reason, "sub");
    hint.id = el.id + "-hint";
    el.setAttribute("aria-describedby", hint.id);
    group.append(hint);
  }
  return group;
}

function fitDetails(index: Index, fit: Fit) {
  const state: Record<string, unknown> = { ...fit.state };
  for (const key of ["folder", "tournament", "shared_freshness_tournament", "title"]) {
    const value = state[key];
    if (typeof value !== "string" || !value) continue;
    if (key === "title" && !index.folderSources.has(fit.nid)) continue;
    state[key] = folderPath(index, value) || (key === "folder" ? "No folder" : "Overall");
  }
  return state;
}

function metadataSections(
  index: Index,
  folder: Folder,
  note: Note,
  isFolder = false,
) {
  const { originalFolderId } = note.schedules[0];
  const home = !isFolder && originalFolderId && index.tree.byId.has(originalFolderId)
    ? index.folders.get(originalFolderId)!
    : folder;
  const overview = section(isFolder ? "Folder details" : "Card details");
  const fields = node("dl");
  if (isFolder) {
    fields.append(pair("Title", itemTitle(index, note)), pair("Folder ID", String(folder.id)));
  }
  fields.append(
    pair("Note ID", String(note.id)),
    pair("Created", timestamp.format(note.id)),
    pair("Folder", folderLabel(index, folder)),
    pair("Last touch", note.touches.length ? timestamp.format(note.touches[0]) : ""),
  );
  if (originalFolderId) {
    fields.append(pair("Home folder", folderLabel(index, index.folders.get(originalFolderId)!)));
  }
  const tags = node("div");
  for (const tag of note.tags) tags.append(node("span", tag, "tag"));
  fields.append(pair("Tags", note.tags.length ? tags : ""));
  for (const [key, value] of Object.entries(note.fields)) {
    if (isFolder && Object.hasOwn(note.ratings, key)) continue;
    if (key.toLowerCase() === "url") fields.append(pair("URL", webLink(value)));
    else if (key !== "Title") {
      fields.append(pair(key, key === "Notes" ? note.body || value : value));
    }
  }
  if (!isFolder) {
    const switches = node("div", undefined, "card-switches");
    const live = detailSwitch(
      index,
      "card-live",
      "Live",
      !!note.live,
      (checked) => setLive(index, note.id, checked),
    );
    switches.append(recurringControl(index, home, note), live.control);
    overview.append(switches);
  }
  overview.append(fields);

  const visible = Object.keys(note.ratings).filter((field) => !isFolder || modeFor(folder, field));
  if (!visible.length) return { blocks: [overview] };
  const ratings = section("Continuous parameters");
  const scores = node("dl", undefined, "folder-scores");
  const now = Date.now();
  for (const field of visible) {
    const rating = resolveParameter(index, home, field, isFolder ? undefined : note);
    const { source, fit, owner, tournament } = rating;
    const current = source && fit ? score(fit, source, now) : null;
    const entry = node("div", undefined, "rating");
    const display = current === null ? (source || owner ? "Unrated" : "N/A") : current.toFixed(4);
    if (isFolder) {
      const value = node("span", display);
      if (rating.inherited) value.append(node("small", "Inherited"));
      scores.append(pair(field, value));
    }
    entry.append(node("span", field), node("strong", display));
    if (source || owner) {
      const origin = rating.inherited ? "Inherited from " + folderLabel(index, owner!) : "Direct";
      entry.append(node("div", origin, "sub"));
    }
    if (field === "Priority" && tournament !== undefined) {
      const name = tournamentLabel(index, index.folders.get(tournament)!.name);
      entry.append(node("div", "Tournament · " + name, "sub"));
      if (source) {
        const decay = rating.shareDecay ? "Shared decay shape" : "Individual decay";
        const label = rating.inherited ? "Folder Priority" : "Recurring";
        const constant = rating.inherited ? "Constant folder Priority" : "Constant Priority";
        entry.append(node("div", rating.sourceRecurring ? label + " · " + decay : constant, "sub"));
      }
    }
    if (fit && source) {
      const touch = source.touches[0];
      if (!fit.state.freshness_independent) {
        entry.append(
          node(
            "div",
            (rating.inherited ? "Folder · " : "") +
              (touch ? "Last touch · " + timestamp.format(touch) : "Untouched · 7-day estimate"),
            "sub",
          ),
        );
      }
      entry.append(
        raw(fit === index.fits.get(fit.id) ? "Fitted parameters" : "Effective parameters", {
          sourceNoteId: source.id,
          current,
          atExport: source.ratings[field].source === source.id
            ? source.ratings[field].atExport
            : undefined,
          ...fitDetails(index, fit),
        }),
      );
    }
    const own = index.fits.get(field + "/" + note.id);
    if (own && own !== fit) entry.append(raw("Previous direct fit", fitDetails(index, own)));
    ratings.append(entry);
  }
  return { blocks: [overview, ratings], scores };
}

function renderCard(note: Note, index: Index) {
  const folder = index.folders.get(note.schedules[0].folderId)!;
  element("title").textContent = note.title || "Untitled";
  markRecurring(element("title"), index, note);
  const { blocks } = metadataSections(index, folder, note);
  element("metadata").replaceChildren(...blocks);
  element("card-actions").replaceChildren(cardActions(index, actions, note));
  refreshOnUnlock(index, () => renderCardLockouts(element("card-lockouts"), index, note));
}

// Expiry changes eligibility even offline, without a write or a sync.
let unlockTimer: number | undefined;
function refreshOnUnlock(index: Index, update: () => void) {
  const now = Date.now();
  const locks = activeLockouts(index, now);
  if (locks.length) {
    const next = Math.min(...locks.map((l) => l.until));
    // Browser timers have a signed 32-bit delay, shorter than a month.
    unlockTimer = setTimeout(
      () => refreshOnUnlock(index, update),
      Math.min(next - now, 2147483647),
    );
  }
  update();
}

function parameterControls(folder: Folder, index: Index) {
  const p = folder.parameters;
  const controls = node("fieldset", undefined, "parameters");
  controls.id = "parameter-controls";
  controls.setAttribute("aria-label", "Folder parameters");
  controls.disabled = busy || !!conflict;

  function toggle(text: string, id: string, enabled: boolean, change: (on: boolean) => Parameters) {
    const { control, el } = switchControl(text, enabled);
    el.id = id;
    el.onchange = () => editParameters(folder.id, change(el.checked), id);
    return control;
  }
  const switches = node("div", undefined, "one-switches");
  for (const [field, enabled] of Object.entries(p.one)) {
    switches.append(
      toggle(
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
        if (radio.checked) void editParameters(folder.id, { ...p, branch: value }, radio.id);
      };
      label.append(radio, node("span", text));
      options.append(label);
    }
    branch.append(options);
    controls.append(branch);
    if (p.branch === "recursive") {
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
    }
    const layout = index.layouts.get("Priority")!;
    const inherited = layout.inheritedFrom.get(folder.id);
    if (inherited !== undefined && inherited !== folder.id) {
      hint = "Priority is currently shared by " +
        folderLabel(index, index.folders.get(inherited)!) +
        ".";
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
  controls.append(node("div", hint, "sub"));
  return controls;
}

let uploadTimer: number | undefined;
const actions: Actions = { go: openPage, save: saveEdit };
let syncFinished: Promise<void> | undefined;
async function saveEdit(
  from: Index,
  change: () => Index | Promise<Index>,
  fields: string[] = [],
): Promise<Index> {
  if (syncFinished) await syncFinished;
  if (conflict) throw new Error("Resolve the conflict in Data & sync before editing.");
  if (busy) throw new Error("Another change is in progress. Retry in a moment.");
  if (from !== local.library) {
    throw new Error("This library changed. Reopen the item to edit the current version.");
  }
  clearTimeout(uploadTimer);
  busy = true;
  updateControls();
  try {
    let next = await change();
    if (next.data.info.settings && fields.length) next = await refit(next, fields);
    const link = local.link && { ...local.link, pending: true };
    const saved = await writeLocal(db, local, next, link);
    if (location.hash.startsWith("#card/") && !next.notes.has(Number(location.hash.slice(6)))) {
      history.replaceState(history.state, "", trail().at(-1) || "#browse");
    }
    display(saved);
    if (link) uploadTimer = setTimeout(() => void synchronize(), 1200);
    return next;
  } finally {
    busy = false;
    updateControls();
  }
}

async function editParameters(folderId: number, parameters: Parameters, control: string) {
  if (busy || conflict || !local.library) return;
  const index = local.library;
  try {
    const field = control.startsWith("one-") ? control.slice(4) : "Priority";
    await saveEdit(
      index,
      () =>
        updateParameters(ensureFolder(index, index.folders.get(folderId)!), folderId, parameters),
      [field],
    );
  } catch (error) {
    if (currentFolder?.id === folderId) {
      renderFolder(
        local.library.folders.get(folderId),
        local.library,
        element<HTMLDetailsElement>("folder-details")?.open ?? false,
      );
    }
    openData();
    result.textContent = "Could not save the folder settings. " + message(error);
  } finally {
    if (!dialog.open && currentFolder?.id === folderId && !element("list").hidden) {
      document.getElementById(control)?.focus({ preventScroll: true });
    }
  }
}

function renderFolder(folder: Folder | undefined, index: Index, expanded: boolean) {
  const panel = element("folder-metadata");
  panel.replaceChildren();
  if (!folder || folder.id === index.tree.root.id) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const controls = parameterControls(folder, index);
  const heading = node("div", undefined, "folder-heading");
  if (folder.metadata) {
    heading.append(node("h2", itemTitle(index, folder.metadata) || "Folder metadata"));
  }
  if (modeFor(folder, "Priority")) heading.append(recurringControl(index, folder));
  if (heading.children.length) panel.append(heading);
  if (!folder.metadata) {
    panel.append(controls);
    return;
  }
  const note = folder.metadata;
  const { scores, blocks } = metadataSections(index, folder, note, true);
  if (note.body || note.fields.Notes) panel.append(node("p", note.body || note.fields.Notes));
  if (note.tags.length) {
    const group = node("div", undefined, "folder-tags");
    for (const tag of note.tags) group.append(node("span", tag, "tag"));
    panel.append(group);
  }
  const details = node("details");
  details.id = "folder-details";
  details.open = expanded;
  const grid = node("div", undefined, "metadata");
  grid.append(...blocks);
  details.append(node("summary", "All folder details"), grid);
  panel.append(controls);
  if (scores) panel.append(scores);
  panel.append(details);
}

function folderRoute(folder: FolderNode) {
  return folder.parent ? "#tree/" + folder.id : "#tree";
}

function folderAt(route: string) {
  if (route === "#tree") return tree?.root;
  const match = route.match(/^#tree\/(\d+)$/);
  return match ? tree?.byId.get(Number(match[1])) : undefined;
}

// Browser history holds only route IDs. Search terms stay in memory.
function trail(): string[] {
  return history.state?.trail ?? [];
}

function rememberList(row?: string) {
  if (element("list").hidden) return;
  positions.set(renderedList, {
    y: scrollY,
    row,
    query: search.value,
    descending,
    expanded: element<HTMLDetailsElement>("folder-details")?.open ?? false,
  });
}

function openPage(route: string, row?: string) {
  rememberList(row);
  positions.delete(route);
  history.pushState({ trail: [...trail(), location.hash] }, "", route);
  navigate();
}

function backTo(route: string) {
  const previous = trail().lastIndexOf(route);
  if (previous >= 0) {
    history.go(previous - trail().length);
  } else {
    // A directly opened card or folder has no parent in this tab's history.
    history.replaceState(null, "", route || location.pathname);
    navigate();
  }
}

function goHome() {
  backTo("");
}

function showPath(current?: FolderNode) {
  const path = element("path");
  const home = node("button", "Home");
  home.onclick = goHome;
  path.replaceChildren(home);
  const menu = menus.find((m) => m.pages.includes(location.hash));
  if (menu) {
    const parent = node("button", menu.title);
    parent.onclick = () => backTo(menu.route);
    path.append(parent);
  }
  const parents: FolderNode[] = [];
  // All cards can be opened from any folder, or directly from a bookmark.
  const origin = location.hash === "#browse"
    ? folderAt(trail().findLast((page) => folderAt(page)) ?? "#tree")
    : current?.parent;
  for (let parent = origin; parent; parent = parent.parent) parents.push(parent);
  for (const parent of parents.reverse()) {
    const button = node("button", parent.parent ? parent.name : "Browse");
    button.onclick = () => backTo(folderRoute(parent));
    path.append(button);
  }
}

const work = element("workspace");
const settingsSections = ["#requirements", "#presets", "#parameters", "#appearance"];
const menus = [
  { route: "#settings", title: "Settings", pages: settingsSections },
  { route: "#data", title: "Data", pages: ["#tables", "#comparisons", "#touches"] },
];
const workflows = ["#contract", "#competitions", "#tables", ...settingsSections];
let view: { route: string; id: string; render: (index: Index) => void } | undefined;
function showWorkspace(route: string, index: Index) {
  if (view?.route !== route || view.id !== index.data.info.id) {
    const root = node("div");
    work.replaceChildren(root);
    const render = route === "#contract"
      ? contractView(root, actions)
      : route === "#competitions"
      ? competitionsView(root, actions)
      : route === "#tables"
      ? (i: Index) => tournamentTablesPage(root, i, actions)
      : (i: Index) => settingsPage(root, i, actions, route);
    view = { route, id: index.data.info.id, render };
  }
  view.render(index);
}
function navigate() {
  if (!local) return;
  clearTimeout(unlockTimer);
  const { library } = local;
  let route = location.hash;
  // A bookmark or Forward can still point to a deleted folder.
  if (library && route.startsWith("#tree/") && !folderAt(route)) {
    route = trail().findLast((page) => folderAt(page)) ?? "#tree";
    history.replaceState(history.state, "", route);
  }
  const note = library?.notes.get(Number(route.match(/^#card\/(\d+)$/)?.[1]));
  if (library && route.startsWith("#card/") && !note) {
    route = "#browse";
    history.replaceState(history.state, "", route);
  }
  const activity = activityPage(route);
  const menu = menus.some((m) => m.route === route);
  for (const m of menus) element(m.route.slice(1) + "-menu").hidden = route !== m.route;
  const workflow = workflows.includes(route);
  const inTree = /^#tree(?:\/\d+)?$/.test(route);
  const browsing = !note && (workflow || !!activity || route === "#browse" || inTree);
  element("home").hidden = menu || browsing || !!note;
  element("empty").hidden = !browsing || !!library;
  element("list").hidden = workflow || !browsing || !library;
  work.hidden = !workflow || !library;
  if (work.hidden) {
    work.replaceChildren();
    view = undefined;
  }
  element("library-tools").replaceChildren();
  element("card-actions").replaceChildren();
  element("card-lockouts").replaceChildren();
  element("navigation").hidden = !menu && !browsing;
  element("browse").hidden = !inTree || !library;
  element("detail").hidden = !note;
  element("metadata").replaceChildren();
  element("title").textContent = "";

  if (note && library) {
    const origin = folderAt(trail().at(-1) ?? "");
    const back = element("back");
    const previous = trail().at(-1) ?? "";
    const title = previous === "#competitions"
      ? "Rate"
      : workflows.includes(previous)
      ? previous[1].toUpperCase() + previous.slice(2)
      : "All cards";
    back.textContent = "‹  " + (origin ? origin.name || "Browse" : title);
    back.onclick = () =>
      backTo(origin ? folderRoute(origin) : workflows.includes(previous) ? previous : "#browse");
    renderCard(note, library);
    scrollTo(0, 0);
    element("title").focus({ preventScroll: true });
    return;
  }

  if (!browsing || !library) {
    if (menu || browsing) showPath();
    scrollTo(0, 0);
    return;
  }

  if (workflow) {
    showPath();
    if (route === "#contract") refreshOnUnlock(library, () => showWorkspace(route, library));
    else showWorkspace(route, library);
    scrollTo(0, 0);
    return;
  }

  currentFolder = folderAt(route) ?? (inTree ? tree?.root : undefined);
  showPath(currentFolder);
  const item = activity?.nid ? library.sources.get(activity.nid) : undefined;
  if (item) {
    const owner = library.folderSources.get(item.id);
    const back = node("button", owner ? folderLabel(library, owner) : item.title || "Untitled");
    back.onclick = () => backTo(owner ? "#tree/" + owner.id : "#card/" + item.id);
    element("path").append(back);
  }
  const folder = library.folders.get(currentFolder?.id ?? library.tree.root.id);
  if (!activity && folder) {
    const tools = element("library-tools");
    tools.append(button("New card", () => edit(library, actions, folder)));
    if (currentFolder) {
      tools.append(button("New folder", () => newFolder(library, actions, folder)));
      if (currentFolder.parent) {
        tools.append(button("Edit folder", () => edit(library, actions, folder, undefined, true)));
        if (folder.metadata) tools.append(...historyButtons(actions, folder.metadata));
      }
    }
  }
  const saved = positions.get(route);
  if (renderedList !== route || !saved) {
    renderedList = route;
    element("list-title").textContent = activity?.name ||
      (currentFolder ? currentFolder.name || "Browse" : "All cards");
    if (activity?.nid && !item) element("list-title").textContent += " · Note " + activity.nid;
    if (currentFolder?.parent) markRecurring(element("list-title"), library, folder?.metadata);
    prepareActivity(library, route);
    element("heading").dataset.tournament = String(
      !!currentFolder?.parent && startsPriorityTournament(library, currentFolder.id),
    );
    element("column-title").textContent = activity
      ? (activity.touches ? "Touched card" : "Comparison")
      : currentFolder
      ? "Name"
      : "Title";
    search.placeholder = activity
      ? "Search titles or note IDs"
      : currentFolder?.parent
      ? "Search this folder"
      : currentFolder
      ? "Search folders and cards"
      : "Search titles";
    search.setAttribute("aria-label", search.placeholder);
    search.value = saved?.query ?? "";
    descending = saved?.descending ?? true;
    renderFolder(
      currentFolder && library.folders.get(currentFolder.id),
      library,
      saved?.expanded ?? false,
    );
    renderList();
  }
  scrollTo(0, saved?.y ?? 0);
  const focus = saved?.row && document.getElementById(saved.row);
  (focus || element("heading")).focus({ preventScroll: true });
}

history.scrollRestoration = "manual";
globalThis.addEventListener("popstate", navigate);
element("brand").onclick = goHome;
element("add").onclick = () => {
  if (!local.library) return openData();
  edit(local.library, actions);
};
const menuRoutes = menus.flatMap((m) => [m.route, ...m.pages]);
for (const route of ["#browse", "#tree", "#contract", "#competitions", ...menuRoutes]) {
  element(route.slice(1)).onclick = () => openPage(route);
}
element("history-field").onchange = renderList;
element("history-scope").onchange = renderList;
rows.onclick = (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  const { folder, nid } = button.dataset;
  openPage(folder ? "#tree/" + folder : "#card/" + nid, button.id);
};
search.oninput = renderList;
element("sort").onclick = () => {
  descending = !descending;
  renderList();
  scrollTo(0, 0);
};

const join = element<HTMLButtonElement>("join");
const key = element<HTMLInputElement>("key");
const connect = element<HTMLButtonElement>("connect");
const now = element<HTMLButtonElement>("sync-now");
const disconnect = element<HTMLButtonElement>("disconnect");
const copy = element<HTMLButtonElement>("copy-key");
const device = element<HTMLButtonElement>("keep-device");
const cloud = element<HTMLButtonElement>("keep-cloud");
const cancel = element<HTMLButtonElement>("cancel-link");
let busy = false;
let problem = "";
let conflict: (Conflict & { link: Link }) | null = null;

function syncStatus() {
  const { library, link } = local;
  if (busy) return "Working…";
  if (problem) return problem;
  if (conflict) {
    return "Both copies have changed. Back up your cards before choosing which to keep.";
  }
  if (!link) {
    return library
      ? "Enter your private key to sync an encrypted copy of these cards across your devices."
      : "Before adding cards, enter the private key from your other device or restore a backup.";
  }
  if (link.pending || link.upgrade) return "Changes saved here. Waiting to upload.";
  if (!link.revision) return "Connected. Waiting for cards from your other device.";
  return "Last synced · " + timestamp.format(link.checked);
}

function updateControls() {
  const { library, link } = local;
  const controls = element<HTMLFieldSetElement>("parameter-controls");
  if (controls) controls.disabled = busy || !!conflict;
  for (const id of ["card-recurring", "folder-recurring", "card-live"]) {
    const input = element<HTMLInputElement>(id);
    if (input) input.disabled = busy || !!conflict;
  }
  for (const button of [join, connect, now, disconnect, device, cloud, cancel]) {
    button.disabled = busy;
  }
  save.disabled = !library;
  remove.disabled = busy || !library;
  key.disabled = busy;
  restore.disabled = busy || !!conflict;
  element("setup").hidden = !!link || !!conflict;
  element("linked").hidden = !link || !!conflict;
  element("conflict").hidden = !conflict;
  cancel.hidden = !!link;
  disconnect.hidden = !link;
  join.textContent = link ? "Check sync" : "Sync from another device";
  element("intro").textContent = link
    ? "Waiting for cards. Enable sync on the device with your library."
    : "Keep a copy of your cards on this device for access even when you’re offline.";

  const warning = !!(problem || conflict);
  const manage = element("manage");
  manage.dataset.warning = String(warning);
  manage.title = warning ? "Data and sync · Sync needs attention" : "Data and sync";
  manage.setAttribute("aria-label", manage.title);
  element("sync").dataset.state = warning
    ? "warning"
    : link?.revision && !link.pending && !link.upgrade
    ? "synced"
    : "";
  element("sync-state").textContent = syncStatus();
  if (conflict) {
    element("comparison").textContent = "Synced copy · " + conflict.count.toLocaleString() +
      " cards · " + conflict.touches.toLocaleString() + " touches · " +
      conflict.comparisons.toLocaleString() + " comparisons · " +
      timestamp.format(Date.parse(conflict.created));
  }
}

function applyTheme(theme: "light" | "dark" = "light") {
  document.documentElement.dataset.theme = theme;
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content =
    getComputedStyle(document.querySelector("header")!).backgroundColor;
  try {
    localStorage.setItem("xado-theme", theme);
  } catch {
    // The pre-paint cache is optional. Saves and sync still use IndexedDB.
  }
}

function display(next: Local) {
  const changed = next.library !== local?.library;
  if (!local || next.library?.data.info.theme !== local.library?.data.info.theme) {
    applyTheme(next.library?.data.info.theme);
  }
  local = next;
  const { library } = local;
  element("loading").hidden = true;
  element("touch-total").textContent = (library?.touches.size ?? 0).toLocaleString();
  element("comparison-total").textContent = (library?.comparisons.size ?? 0).toLocaleString();
  element("total").textContent = (library?.notes.size ?? 0).toLocaleString();
  element("library-format").textContent = library?.data.format ?? "—";
  element("when").textContent = library
    ? timestamp.format(Date.parse(library.data.info.created))
    : "—";
  updateControls();
  if (!changed) return;
  if (library) rememberList();
  else {
    positions.clear();
    search.value = "";
    element("list-title").textContent = "";
  }
  element("path").replaceChildren();
  element("folder-metadata").replaceChildren();
  element("back").onclick = null;
  element("back").textContent = "";
  renderedList = "";
  currentFolder = undefined;
  const previous = folderAt(location.hash);
  tree = library?.tree ?? null;
  rows.replaceChildren();
  prepareActivity(null, "");
  if (previous && tree && !tree.byId.has(previous.id)) {
    // A synced deletion can remove an entire chain of open ancestors.
    let parent = previous.parent;
    while (parent && !tree.byId.has(parent.id)) parent = parent.parent;
    backTo(parent ? folderRoute(parent) : "#tree");
    return;
  }
  navigate();
}

function openData() {
  result.textContent = "";
  if (!dialog.open) dialog.showModal();
}

element("status").onclick = element("manage").onclick = openData;
join.onclick = () => {
  openData();
  if (!local.link && !conflict) key.focus();
};
dialog.onclose = () => {
  key.value = "";
};
restore.onclick = () => backupFile.click();

async function synchronize(setup = false, keep?: Choice["keep"]) {
  if (busy || !local || (!setup && !keep && (!local.link || conflict))) return;
  if (navigator.onLine === false) {
    problem = local.link
      ? "Offline. Sync will resume when connected."
      : "Go online to enable sync.";
    updateControls();
    return;
  }
  busy = true;
  let finish!: () => void;
  syncFinished = new Promise<void>((resolve) => finish = resolve);
  problem = "";
  updateControls();
  try {
    const latest = await loadLocal(db, local);
    if (latest !== local) {
      conflict = null;
      display(latest);
      if (keep || setup) {
        throw new SyncError("Local data changed in another window. Check it and retry.");
      }
    }
    const link = setup
      ? {
        secret: normalizeKey(key.value),
        revision: 0,
        pending: !!local.library,
        checked: 0,
      }
      : conflict?.link ?? local.link;
    if (!link) return;
    const choice = keep && conflict ? { revision: conflict.revision, keep } : undefined;
    const outcome = await syncOnce(local.library, link, choice);
    key.value = "";
    if ("conflict" in outcome) {
      conflict = { ...outcome.conflict, link };
      return;
    }
    conflict = null;
    const unchanged = local.link?.revision === outcome.link.revision && !local.link.pending &&
      local.library === outcome.library;
    // Avoid writing to disk every minute when nothing changed.
    if (unchanged) local.link = outcome.link;
    else display(await writeLocal(db, local, outcome.library, outcome.link));
    if (outcome.link.upgrade) uploadTimer = setTimeout(() => void synchronize(), 1200);
  } catch (error) {
    problem = error instanceof SyncError
      ? error.message
      : error instanceof DOMException && error.name === "QuotaExceededError"
      ? "Storage full. Free some space and retry."
      : "Sync interrupted. Your local cards are safe. " +
        (local.link && !conflict ? "Will retry when online." : "Check your connection and retry.");
  } finally {
    busy = false;
    syncFinished = undefined;
    finish();
    updateControls();
  }
}

connect.onclick = () => synchronize(true);
key.onkeydown = (event) => {
  if (event.key === "Enter") connect.click();
};
now.onclick = () => synchronize();
cancel.onclick = () => {
  conflict = null;
  problem = "";
  updateControls();
};
device.onclick = () => {
  if (
    confirm("Replace the synced library with this device’s cards, history and folder settings?")
  ) {
    void synchronize(false, "device");
  }
};
cloud.onclick = () => {
  if (confirm("Replace this device’s cards, history and folder settings with the synced copy?")) {
    void synchronize(false, "cloud");
  }
};
copy.onclick = async () => {
  if (!local.link) return;
  try {
    await navigator.clipboard.writeText(local.link.secret);
    copy.textContent = "Copied · paste on your other device";
    setTimeout(() => copy.textContent = "Copy sync key", 5000);
  } catch {
    result.textContent = "Clipboard unavailable. Use your saved sync key file.";
  }
};

async function changeLibrary(next: Index | null, unlink = false) {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    const link = !unlink && next && local.link ? { ...local.link, pending: true } : null;
    const saved = await writeLocal(db, local, next, link);
    problem = "";
    conflict = null;
    if (!next) history.replaceState(null, "", location.pathname);
    display(saved);
    if (!unlink) dialog.close();
  } catch {
    openData();
    result.textContent = "Could not update local storage. Check free space and reopen xado.";
    return;
  } finally {
    busy = false;
    updateControls();
  }
  void synchronize();
}

disconnect.onclick = () => {
  if (
    confirm("Stop syncing on this device? Local cards and the encrypted server copy will remain.")
  ) {
    void changeLibrary(local.library, true);
  }
};

backupFile.onchange = async () => {
  const file = backupFile.files?.[0];
  backupFile.value = "";
  if (!file) return;
  let next: Index;
  try {
    next = readBackup(await file.text());
  } catch {
    result.textContent =
      `Restore requires a complete ${currentFormat} backup. Your local data is unchanged.`;
    return;
  }
  if (busy || conflict) {
    result.textContent = "Finish syncing before restoring a backup. Your data is unchanged.";
    return;
  }
  const { library, link } = local;
  if (
    library && (next.data.info.id !== library.data.info.id ||
      next.data.info.profile !== library.data.info.profile)
  ) {
    result.textContent =
      "This backup belongs to a different library. Your local data is unchanged.";
    return;
  }
  const summary = next.notes.size.toLocaleString() + " cards, " +
    next.touches.size.toLocaleString() + " touches and " +
    next.comparisons.size.toLocaleString() + " comparisons";
  if (
    !confirm(
      "Restore this backup with " + summary + "?" +
        (library ? " This replaces your current library, including your settings." : "") +
        (library?.data.info.settings && !next.data.info.settings
          ? " This backup has no private settings. Restoring it will remove your requirements, presets and saved home locations."
          : "") +
        (link ? " The restored library will sync to linked devices." : ""),
    )
  ) return;
  await changeLibrary(next);
};

save.onclick = () => {
  if (!local.library) return;
  const link = node("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(local.library.data)], { type: "application/json" }),
  );
  link.download = "xado-cards-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};

remove.onclick = () => {
  if (
    confirm(
      "Disconnect and remove local cards and history? Keep a backup. Other devices won’t be affected.",
    )
  ) {
    void changeLibrary(null);
  }
};

async function main() {
  void startOffline();
  try {
    db = await openLibrary();
    display(await loadLocal(db));
  } catch (error) {
    element("loading").textContent = error instanceof DOMException && error.name === "VersionError"
      ? "This version of xado cannot open the database on this device. Your local data is unchanged."
      : "Could not open your local database. Check website storage and reopen xado.";
    return;
  }
  function refresh() {
    if (!document.hidden && navigator.onLine !== false) void synchronize();
  }
  globalThis.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", refresh);
  setInterval(refresh, 60000);
  refresh();
}

void main();
