import { currentFormat, loadLocal, readBackup, updateParameters, writeLocal } from "./storage.ts";
import { migrateLive, upgradeCopy } from "./live-upgrade.ts";
import type { StartupLog } from "./startup.ts";
import type { Fit, Folder, Index, Link, Local, Note } from "./storage.ts";
import { normalizeKey, openSyncedLibrary, SyncError, syncOnce } from "./sync.ts";
import type { Choice, Conflict } from "./sync.ts";
import { gapOwner, itemRecurrence, mintOwner, startsPriorityTournament } from "./parameters.ts";
import { mintDetails, mintPage, mintRateRoute, mintRateView } from "./mint-ui.ts";
import type { Parameters } from "./parameters.ts";
import {
  folderParameters,
  priorityReading,
  ratingReadout,
  recurringSwitch,
} from "./parameters-ui.ts";
import type { FolderNode } from "./tree.ts";
import {
  cardFolder,
  folderLabel,
  folderPath,
  itemNotes,
  itemTitle,
  tournamentLabel,
} from "./tree.ts";
import {
  cardScoreFormat,
  detailFields,
  editLabel,
  element,
  folderBreadcrumbs,
  folderRoute,
  itemIcon,
  itemRoute,
  markActivity,
  markTitle,
  node,
  pair,
  raw,
  refreshActivity,
  tagDisplay,
  timestamp,
} from "./ui.ts";
import type { CardField } from "./ui.ts";
import { activityPage, prepareActivity, renderActivity } from "./activity.ts";

import { button, details, message, refit, setFitLog } from "./actions.ts";
import type { Actions, SaveStep } from "./actions.ts";
import {
  cardActions,
  cardViews,
  edit,
  editCardField,
  historyButtons,
  lockoutButton,
  lockoutPanel,
  moveCardsDialog,
  newFolder,
  touchButtons,
} from "./edit-ui.ts";
import { ensureFolder, home, setRecurring } from "./editor.ts";
import { rateParametersRoute, settingsPage } from "./requirements-ui.ts";
import { contractView, priorityTablePage } from "./contract-ui.ts";
import { latestPending } from "./history.ts";
import { liveCardsView } from "./claim-ui.ts";
import { nextUnlockAt, scorePreview } from "./contract.ts";
import {
  competitionsView,
  rateBadge,
  ratePage,
  rateProgress,
  rateShortcut,
} from "./competitions-ui.ts";
import { deferPriority, savedPriority } from "./competitions.ts";
import { statisticsView, todayScoreLabel } from "./statistics.ts";
import {
  cardGapHistory,
  folderGapHistory,
  gapCountLabel,
  gapLabel,
  gapPercentileLabel,
  gapsAt,
  rankedGaps,
  refreshGapRanking,
  zScoreLabel,
} from "./gaps.ts";
import type { GapHistory } from "./gaps.ts";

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
  activity?: { scope: string; shown: number };
}>();

function rowName(index: Index, name: string, item: Note | Folder) {
  const label = node("span", undefined, "row-name");
  label.append(node("span", name));
  return markTitle(label, index, item);
}

// Only the IDs persist across filtering, sorting and Tree navigation.
// The visible rows are rebuilt with the list and never include folders.
let selection: { ids: Set<number>; visible: HTMLButtonElement[] } | undefined;
const moveSelected = element<HTMLButtonElement>("move-cards");
const selectVisible = element<HTMLButtonElement>("select-visible");

function paintSelection() {
  element("selection-tools").hidden = !selection;
  element("column-title").hidden = !!selection;
  selectVisible.hidden = !selection;
  if (!selection) return;
  const { ids, visible } = selection;
  element("selected-count").textContent = ids.size.toLocaleString() + " selected";
  moveSelected.disabled = !ids.size;
  selectVisible.disabled = !visible.length;
  const all = visible.length > 0 && visible.every((row) => ids.has(Number(row.dataset.nid)));
  selectVisible.textContent = all ? "Clear visible" : "Select visible";
  selectVisible.setAttribute("aria-label", all ? "Clear visible cards" : "Select visible cards");
}

function selectRow(row: HTMLButtonElement, selected: boolean) {
  if (!selection) return;
  const id = Number(row.dataset.nid);
  if (selected) selection.ids.add(id);
  else selection.ids.delete(id);
  row.setAttribute("aria-pressed", String(selected));
}

selectVisible.onclick = () => {
  if (!selection) return;
  const { ids, visible } = selection;
  const select = visible.some((row) => !ids.has(Number(row.dataset.nid)));
  for (const row of visible) selectRow(row, select);
  paintSelection();
};
moveSelected.onclick = () => {
  if (selection?.ids.size && local.library) moveCardsDialog(local.library, actions, selection.ids);
};
element("cancel-selection").onclick = () => {
  selection = undefined;
  renderList();
  element("select-cards").focus({ preventScroll: true });
};

function renderList(initialRows?: number) {
  const library = local?.library;
  if (!library) return;
  const query = search.value.trim().toLocaleLowerCase();
  if (activityPage(renderedList)) {
    renderActivity(library, renderedList, query, descending, actions, initialRows);
    return;
  }
  const matches = (name: string) => name.toLocaleLowerCase().includes(query);
  const title = (note: Note) => note.title || "Untitled";
  const folders = currentFolder?.children.filter((child) => matches(child.name)) ?? [];
  const gaps = renderedList === "#gaps"
    ? rankedGaps(library, library.data.notes, descending, Date.now(), matches)
    : null;
  const cards = gaps
    ? []
    : (currentFolder?.cards ?? library.data.notes).filter((note) => matches(title(note)));
  const count = gaps?.length ?? cards.length;
  if (!gaps) element("count").textContent = count.toLocaleString();
  element("count").hidden = !!currentFolder;
  element("sort").textContent = (gaps ? "Percentile" : "Created") + (descending ? " ↓" : " ↑");
  element("sort").hidden = !!currentFolder && !currentFolder.cards.length;
  const none = element("none");
  none.hidden = count + folders.length > 0;
  none.textContent = gaps && !query
    ? "No recurring cards or One gap folders yet."
    : gaps
    ? "No matching cards or folders."
    : !currentFolder
    ? "No matching titles"
    : query
    ? "No matching folders or cards"
    : currentFolder.parent
    ? "This folder is empty."
    : "No folders or cards yet.";

  const fragment = document.createDocumentFragment();
  if (selection) selection.visible = [];
  const addFolderRow = (folder: Folder, name: string, value: HTMLElement) => {
    const tournament = startsPriorityTournament(library, folder.id);
    const button = node("button", undefined, tournament ? "row folder tournament" : "row folder");
    button.id = "folder-" + folder.id;
    button.dataset.folder = String(folder.id);
    button.append(
      itemIcon(library, folder),
      rowName(library, name, folder),
      value,
    );
    fragment.append(button);
    return button;
  };
  for (const child of folders) {
    const count = child.total.toLocaleString() + (child.total === 1 ? " card" : " cards");
    addFolderRow(library.folders.get(child.id)!, child.name, node("small", count));
  }
  const addCardRow = (note: Note, value: HTMLElement) => {
    const button = node("button", undefined, "row");
    button.id = "note-" + note.id;
    button.dataset.nid = String(note.id);
    if (selection) {
      selection.visible.push(button);
      button.setAttribute("aria-pressed", String(selection.ids.has(note.id)));
    }
    if (currentFolder) button.append(itemIcon(library, note));
    button.append(rowName(library, title(note), note));
    if (renderedList === "#browse") {
      button.append(node("span", folderLabel(library, home(library, note)), "row-folder"));
    }
    button.append(value);
    fragment.append(button);
    return button;
  };
  if (gaps) {
    const gapRows = gaps.map((entry) => {
      const value = node("small", undefined, "gap-value");
      const row = entry.folder
        ? addFolderRow(entry.folder, entry.title, value)
        : addCardRow(entry.note, value);
      return { ...entry, row, value };
    });
    const showScores = () => {
      element("count").textContent = gapCountLabel(gapRows);
      for (const { value, stats } of gapRows) {
        const label = gapPercentileLabel(stats.zScore);
        const positive = String((stats.zScore ?? 0) > 0);
        if (value.textContent !== label) value.textContent = label;
        if (value.dataset.positive !== positive) value.dataset.positive = positive;
      }
    };
    showScores();
    refreshVisiblePage = () => {
      refreshGapRanking(gapRows, descending, Date.now());
      showScores();
      const focused = document.activeElement;
      gapRows.forEach((entry, i) => {
        if (rows.children[i] === entry.row) return;
        rows.insertBefore(entry.row, rows.children[i]);
        if (focused === entry.row) entry.row.focus({ preventScroll: true });
      });
    };
  } else {
    cards.sort((a, b) => descending ? b.id - a.id : a.id - b.id);
    for (const note of cards) {
      const time = node("time", date.format(note.id));
      time.dateTime = new Date(note.id).toISOString();
      addCardRow(note, time);
    }
  }
  rows.replaceChildren(fragment);
  paintSelection();
}

function section(title: string) {
  const block = node("section", undefined, "paper");
  block.append(node("h2", title));
  return block;
}

function bindDetailSwitch(
  index: Index,
  el: HTMLInputElement,
  label: string,
  change: (enabled: boolean) => Index,
  needsRefit = false,
) {
  const saved = el.checked;
  el.disabled = busy || !!conflict;
  el.onchange = async () => {
    const route = location.hash;
    const checked = el.checked;
    try {
      await saveEdit(
        index,
        () => change(checked),
        needsRefit,
        el.id.startsWith("card-") ? "Edit card" : "Edit folder",
      );
      if (location.hash === route) {
        document.getElementById(el.id)?.focus({ preventScroll: true });
      }
    } catch (error) {
      el.checked = saved;
      openData();
      result.textContent = "Could not save " + label + ". " + message(error);
    }
  };
}

function recurringControl(index: Index, folder: Folder, cardNote?: Note) {
  const state = itemRecurrence(index, folder, cardNote);
  const { control, el } = recurringSwitch(
    index,
    cardNote ? "card-recurring" : "folder-recurring",
    state,
  );
  if (!el.disabled) {
    bindDetailSwitch(
      index,
      el,
      "Recurring",
      (checked) => setRecurring(index, cardNote ?? folder, checked),
      state.affectsPriority,
    );
  }
  return control;
}

function fitDetails(index: Index, fit: Fit) {
  const state: Record<string, unknown> = { ...fit.state };
  for (const key of ["folder", "tournament", "shared_freshness_tournament"]) {
    const value = state[key];
    if (typeof value !== "string" || !value) continue;
    state[key] = folderPath(index, value) || (key === "folder" ? "No folder" : "Overall");
  }
  return state;
}

function gapFields(fields: HTMLElement, history: GapHistory) {
  const average = node("span"), deviation = node("span");
  const gap = node("span"), zScore = node("span");
  fields.append(
    pair("Avg gap", average),
    pair("Gap std dev", deviation),
    pair("Gap", gap),
    pair("Z-score", zScore),
  );
  return () => {
    const stats = gapsAt(history, Date.now());
    average.textContent = gapLabel(stats.avgGap);
    deviation.textContent = gapLabel(stats.stdGap);
    gap.textContent = stats.gap === undefined ? "Needs a touch" : gapLabel(stats.gap);
    zScore.textContent = zScoreLabel(stats.zScore);
  };
}

function metadataSections(
  index: Index,
  folder: Folder,
  note: Note,
  isFolder = false,
) {
  const editField = isFolder
    ? undefined
    : (field: CardField) => editCardField(index, actions, note, field);
  const overview = section(isFolder ? "Folder details" : "Card details");
  const fields = node("dl");
  const gaps = isFolder ? undefined : cardGapHistory(index, note);
  const last = gaps ? gaps.last : note.touches.at(0);
  if (isFolder) {
    fields.append(
      pair("Title", markActivity(node("span", itemTitle(index, note)), index, folder)),
      pair("Folder ID", String(folder.id)),
    );
  }
  fields.append(
    pair("Note ID", String(note.id)),
    pair("Created", timestamp.format(note.id)),
    pair("Folder", folderLabel(index, folder), editField && (() => editField("Folder"))),
    pair("Last touch", last === undefined ? "" : timestamp.format(last)),
  );
  const refreshGaps = gaps && gapFields(fields, gaps);
  const scheduled = note.schedules[0].folderId;
  if (!isFolder && scheduled !== folder.id) {
    fields.append(pair("Filtered folder", folderLabel(index, index.folders.get(scheduled)!)));
  }
  const tags = tagDisplay(index, isFolder ? folder.parentId : folder.id, note.tags);
  fields.append(
    pair("Tags", tags.children.length ? tags : "", editField && (() => editField("Tags"))),
  );
  if (!isFolder || mintOwner(index, folder)) {
    fields.append(mintDetails(index, actions, folder, isFolder ? undefined : note));
  }
  fields.append(...detailFields(note, isFolder, editField));
  const score = node("span");
  const pending = latestPending(index, note.id);
  if (!isFolder) {
    score.id = "card-score";
    fields.append(pair(pending ? "Score at touch" : "Score", score));
    const switches = node("div", undefined, "card-switches");
    switches.append(recurringControl(index, folder, note));
    overview.append(switches);
  }
  overview.append(fields);

  let refreshPriority: ((now: number) => void) | undefined;
  const refresh = () => {
    if (!isFolder) {
      const preview = pending?.score ?? scorePreview(index, note);
      if (typeof preview === "number") score.textContent = cardScoreFormat.format(preview);
      else {score.replaceChildren(button(preview.message, () =>
          openPage("#competitions"), "edit-label"));}
    }
    refreshGaps?.();
    refreshPriority?.(Date.now());
  };
  const blocks = [overview];
  const value = priorityReading(index, folder, isFolder ? undefined : note);
  if (!value) return { blocks, refresh };
  const priority = section("Priority");
  if (value.sigma !== null) {
    const legend = node("small", "± 1 SD");
    legend.title = "Plus or minus one standard deviation";
    const heading = priority.querySelector("h2")!;
    heading.className = "priority-heading";
    heading.append(legend);
  }
  const { rating, origin } = value;
  const { source, fit, owner, tournament } = rating;
  const entry = node("div", undefined, "rating");
  const readout = ratingReadout(value);
  entry.append(node("span", "Current"), readout.el);
  if (source || owner) entry.append(node("div", origin, "sub"));
  if (tournament !== undefined) {
    const name = tournamentLabel(index, index.folders.get(tournament)!.name);
    entry.append(node("div", "Tournament · " + name, "sub"));
    if (source) {
      const decay = rating.decayGroup
        ? "Shared decay shape · " + folderLabel(index, rating.decayGroup)
        : "Individual decay";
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
    const label = fit === index.fits.get(fit.id) ? "Fitted parameters" : "Effective parameters";
    const fitted = {
      sourceNoteId: source.id,
      atExport: source.exportedPriority,
      ...fitDetails(index, fit),
    };
    const data = node("pre");
    const update = ({ current, sigma }: ReturnType<typeof readout.refresh>) => {
      data.textContent = JSON.stringify(
        { current, standardDeviation: sigma, ...fitted },
        null,
        2,
      );
    };
    update(value);
    entry.append(details(label, data));
    if (!fit.state.freshness_independent) {
      refreshPriority = (now) => update(readout.refresh(now));
    }
  }
  const own = index.fits.get(note.id);
  if (own && own !== fit) entry.append(raw("Previous direct fit", fitDetails(index, own)));
  priority.append(entry);
  blocks.push(priority);
  return { blocks, refresh };
}

let refreshVisiblePage: (() => void) | undefined;

function renderCard(note: Note, index: Index) {
  const folder = home(index, note);
  const title = editLabel(
    note.title || "Untitled",
    () => editCardField(index, actions, note, "Title"),
  );
  title.setAttribute("aria-label", "Edit title · " + (note.title || "Untitled"));
  element("title").replaceChildren(markTitle(title, index, note));
  const details = metadataSections(index, folder, note);
  element("metadata").replaceChildren(...details.blocks);
  const views = cardViews(index, actions, note);
  element("card-actions").replaceChildren(
    cardActions(index, actions, note),
    views.buttons,
    views.lockouts,
  );
  refreshVisiblePage = () => {
    views.refresh();
    details.refresh();
  };
  refreshOnUnlock(index, refreshVisiblePage);
}

// Expiry changes eligibility even offline, without a write or a sync.
let unlockTimer: number | undefined;
function refreshOnUnlock(index: Index, update?: () => void) {
  const now = Date.now();
  const next = nextUnlockAt(index, now);
  if (Number.isFinite(next)) {
    // Browser timers have a signed 32-bit delay, shorter than a month.
    unlockTimer = setTimeout(
      () => refreshOnUnlock(index, update),
      Math.min(next - now, 2147483647),
    );
  }
  // Most pages only need to restore title colours. Preserve open history rows,
  // unsaved forms and scroll positions when a lock expires.
  if (index.data.info.lockouts?.length) refreshActivity(now);
  update?.();
}

let uploadTimer: number | undefined;
let syncFinished: Promise<void> | undefined;
let diagnostics: StartupLog;

function newCard(index: Index, folder?: Folder) {
  const started = performance.now();
  edit(index, actions, folder);
  const source = !folder ? "Home" : location.hash === "#browse" ? "Browse" : "Tree";
  diagnostics(`Add card · ${source} · open editor ${Math.round(performance.now() - started)} ms`);
}

// Time each submission separately, excluding typing and the later background upload.
// Only fixed stage names, durations and aggregate counts belong in the shareable log.
async function timedSave(label: string, run: (step: SaveStep) => Promise<Index>) {
  const start = performance.now();
  let last = start, phase = "checks";
  const parts: string[] = [];
  const step: SaveStep = (next, details) => {
    const now = performance.now();
    const extra = details?.length ? " [" + details.join(", ") + "]" : "";
    parts.push(`${phase} ${Math.round(now - last)} ms${extra}`);
    last = now;
    phase = next;
  };
  const slow = setTimeout(() => {
    diagnostics(
      `${label} · still saving · ${phase} after ${Math.round(performance.now() - start)} ms`,
    );
  }, 2000);
  let saved = false;
  try {
    const next = await run(step);
    saved = true;
    return next;
  } finally {
    clearTimeout(slow);
    const status = saved ? "saved" : "failed during " + phase;
    step("done");
    diagnostics(`${label} · ${status} in ${Math.round(last - start)} ms · ${parts.join(" · ")}`);
  }
}

const saveEdit: Actions["save"] = (from, change, invalidatesPriority, action) => {
  const save = (step?: SaveStep) => commit(from, change, invalidatesPriority, step);
  return action ? timedSave(action, save) : save();
};
const actions: Actions = { go: openPage, save: saveEdit };

async function commit(
  from: Index,
  change: (step?: SaveStep) => Index | Promise<Index>,
  invalidatesPriority = false,
  step?: SaveStep,
): Promise<Index> {
  if (syncFinished) {
    step?.("sync wait");
    await syncFinished;
    step?.("recheck");
  }
  if (conflict) throw new Error("Resolve the conflict in Data & sync before editing.");
  if (busy) throw new Error("Another change is in progress. Retry in a moment.");
  if (from !== local.library) {
    throw new Error("This library changed. Reopen the item to edit the current version.");
  }
  clearTimeout(uploadTimer);
  busy = true;
  updateControls();
  try {
    step?.("update library");
    let next = await change(step);
    if (invalidatesPriority) next = deferPriority(next);
    const link = local.link && { ...local.link, pending: true };
    step?.("IndexedDB wait");
    const saved = await writeLocal(db, local, next, link, step);
    step?.("redraw");
    if (location.hash.startsWith("#card/") && !next.notes.has(Number(location.hash.slice(6)))) {
      history.replaceState(history.state, "", trail().at(-1) || "#browse");
    }
    // A field save redraws the open card, including its breadcrumbs after a move.
    const cardY = location.hash.startsWith("#card/") ? scrollY : undefined;
    display(saved);
    if (cardY !== undefined) scrollTo(0, cardY);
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
    // Grouping touches or manual durations does not change any fitted model.
    if (control === "one-gap" || control === "one-Mint") {
      await saveEdit(index, () => updateParameters(index, folderId, parameters));
      return;
    }
    // Inside Uniform, these switches cannot change any fitted entries.
    const contentsOnly = control === "all-recurring" || control === "share-decay";
    const uniform = index.priority.inheritedFrom.has(folderId);
    await saveEdit(
      index,
      () =>
        updateParameters(ensureFolder(index, index.folders.get(folderId)!), folderId, parameters),
      !(contentsOnly && uniform),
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
  const { controls, scores } = folderParameters(
    index,
    folder,
    editParameters,
    recurringControl,
  );
  controls.disabled = busy || !!conflict;
  const note = folder.metadata;
  if (note) {
    panel.append(
      markActivity(node("h2", itemTitle(index, note) || "Folder metadata"), index, folder),
    );
  }
  const body = itemNotes(note);
  if (body) panel.append(node("p", body));
  const tags = tagDisplay(index, folder.parentId, note?.tags);
  if (tags.children.length) {
    tags.className = "folder-tags";
    panel.append(tags);
  }
  panel.append(controls);
  if (mintOwner(index, folder)?.id === folder.id) {
    scores.append(mintDetails(index, actions, folder));
  }
  if (gapOwner(index, folder)?.id === folder.id) {
    refreshVisiblePage = gapFields(scores, folderGapHistory(index, folder));
    refreshVisiblePage();
  }
  if (scores.children.length) panel.append(scores);
  if (!note) return;
  const { blocks } = metadataSections(index, folder, note, true);
  const details = node("details");
  details.id = "folder-details";
  details.open = expanded;
  const grid = node("div", undefined, "metadata");
  grid.append(...blocks);
  details.append(node("summary", "All folder details"), grid);
  panel.append(details);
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
    activity: activityPage(renderedList)
      ? {
        scope: element<HTMLSelectElement>("history-scope").value,
        shown: rows.childElementCount,
      }
      : undefined,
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
  if (current && trail().at(-1) === "#gaps") {
    const gaps = node("button", "Gaps");
    gaps.onclick = () => backTo("#gaps");
    path.append(gaps);
  }
  const inRateParameters = location.hash === rateParametersRoute;
  const menu = menus.find((m) =>
    m.pages.includes(inRateParameters ? "#parameters" : location.hash)
  );
  if (menu) {
    const parent = node("button", menu.title);
    parent.onclick = () => backTo(menu.route);
    path.append(parent);
  }
  if (inRateParameters) {
    const parameters = node("button", "Parameters");
    parameters.onclick = () => backTo("#parameters");
    path.append(parameters);
  }
  if (location.hash === mintRateRoute) {
    const rate = node("button", "Rate");
    rate.onclick = () => backTo("#competitions");
    path.append(rate);
  }
  if (current) path.append(...folderBreadcrumbs(current.parent, backTo));
  return path;
}

const work = element("workspace");
const updateRateBadge = rateBadge(element("competitions"), element("rate-badge"));
const settingsSections = ["#requirements", "#presets", "#parameters", "#appearance"];
const menus = [
  { route: "#settings", title: "Settings", pages: settingsSections },
  { route: "#data", title: "Data", pages: ["#tables", "#comparisons", "#mint"] },
];
const workflows = [
  "#contract",
  "#competitions",
  mintRateRoute,
  "#tables",
  "#mint",
  "#statistics",
  ...settingsSections,
  rateParametersRoute,
];
type WorkspaceRenderer = ((index: Index) => void) & { dispose?: () => void };
let view: { route: string; id: string; render: WorkspaceRenderer } | undefined;
document.addEventListener("keydown", (event) => {
  if (view && ratePage(view.route)) rateShortcut(work, event);
});

// Complete deferred changes on entry to Rate. A successful commit redraws the
// page with the saved index. Edits within an open round belong to that round.
function rateWorkspace(root: HTMLElement, nid?: number): WorkspaceRenderer {
  const render = competitionsView(root, actions, nid);
  let pending: Index | undefined;
  let opened = false;
  function open(index: Index) {
    if (pending === index) return;
    if (opened || !(index.data.info.priorityPending || savedPriority(index).missing)) {
      pending = undefined;
      opened = true;
      return render(index);
    }
    pending = index;
    const { status, meter, update } = rateProgress("Fitting Priority…");
    root.replaceChildren(node("h1", "Rate"), status, meter);
    void timedSave("Rate", (step) => commit(index, () => refit(index, step, update), false, step))
      .catch((error) => {
        if (pending !== index) return;
        pending = undefined;
        meter.hidden = true;
        status.textContent = message(error);
        root.append(button("Retry", () => open(index)));
      });
  }
  return Object.assign(open, { dispose: render.dispose });
}

function showWorkspace(route: string, index: Index) {
  if (view?.route !== route || view.id !== index.data.info.id) {
    view?.render.dispose?.();
    const root = node("div");
    work.replaceChildren(root);
    const rate = ratePage(route);
    const render = route === "#contract"
      ? contractView(root, actions)
      : rate
      ? rateWorkspace(root, rate.nid)
      : route === mintRateRoute
      ? mintRateView(root, actions)
      : route === "#tables"
      ? (i: Index) => priorityTablePage(root, i, actions)
      : route === "#mint"
      ? (i: Index) => mintPage(root, i, actions)
      : route === "#statistics"
      ? statisticsView(root, actions)
      : (i: Index) => settingsPage(root, i, actions, route);
    view = { route, id: index.data.info.id, render };
  }
  view.render(index);
}
let renderLive: ReturnType<typeof liveCardsView> | undefined;
function navigate() {
  if (!local) return;
  refreshVisiblePage = undefined;
  clearTimeout(unlockTimer);
  const { library } = local;
  let route = location.hash;
  if (route === "#touches") {
    route = "#statistics";
    history.replaceState(history.state, "", route);
  }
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
  const rate = ratePage(route);
  const menu = menus.some((m) => m.route === route);
  for (const m of menus) element(m.route.slice(1) + "-menu").hidden = route !== m.route;
  const workflow = workflows.includes(route) || !!rate;
  const inTree = /^#tree(?:\/\d+)?$/.test(route);
  if (selection && !inTree && route !== "#browse") {
    selection = undefined;
    renderedList = "";
    paintSelection();
  }
  const gaps = route === "#gaps";
  const browsing = !note && (workflow || !!activity || route === "#browse" || gaps || inTree);
  element("home").hidden = menu || browsing || !!note;
  if (element("home").hidden || !library) renderLive = undefined;
  element("empty").hidden = !browsing || !!library;
  element("list").hidden = workflow || !browsing || !library;
  work.hidden = !workflow || !library;
  if (work.hidden) {
    view?.render.dispose?.();
    work.replaceChildren();
    view = undefined;
  }
  element("library-tools").replaceChildren();
  element("card-actions").replaceChildren();
  element("navigation").hidden = !menu && !browsing && !note;
  element("detail").hidden = !note;
  element("metadata").replaceChildren();
  element("title").textContent = "";

  if (note && library) {
    // Open the full folder even when the previous list had a search filter.
    showPath().append(...folderBreadcrumbs(cardFolder(library.tree, note), openPage));
    renderCard(note, library);
    scrollTo(0, 0);
    element("title").focus({ preventScroll: true });
    return;
  }

  if (!browsing || !library) {
    if (menu || browsing) showPath();
    else {
      const showLive = renderLive ??= liveCardsView(
        element("live-count"),
        element("live-list"),
        actions,
      );
      let liveUntil = 0;
      refreshVisiblePage = () => {
        element("today-score").textContent = todayScoreLabel(library?.data.touches ?? []);
        // Keep the open table's scroll position and keyboard focus between unlocks.
        const now = Date.now();
        if (now >= liveUntil) {
          showLive(library);
          liveUntil = library ? nextUnlockAt(library, now) : Infinity;
        }
        void updateRateBadge(library);
      };
      if (library) refreshOnUnlock(library, refreshVisiblePage);
      else refreshVisiblePage();
    }
    scrollTo(0, 0);
    return;
  }

  if (workflow) {
    showPath();
    if (rate?.nid && library.notes.has(rate.nid)) {
      const back = node("button", "Card");
      back.onclick = () => backTo("#card/" + rate.nid);
      element("path").append(back);
    }
    if (route === "#statistics" || route === "#competitions") {
      let midnight = new Date().setHours(0, 0, 0, 0);
      refreshVisiblePage = () => {
        // Keep the inspected point steady, but never leave Today on yesterday's data.
        const today = new Date().setHours(0, 0, 0, 0);
        if (rate) {
          // Leave an active round alone. Its next visit to the list uses the new day.
          if (today === midnight || !work.querySelector(".variance")) return;
        } else if (today === midnight && work.querySelector(".chart-plot:focus")) return;
        midnight = today;
        showWorkspace(route, library);
      };
    }
    if (rate || route === "#contract") {
      refreshOnUnlock(library, () => showWorkspace(route, library));
    } else {
      showWorkspace(route, library);
      refreshOnUnlock(library);
    }
    scrollTo(0, 0);
    return;
  }

  currentFolder = folderAt(route) ?? (inTree ? tree?.root : undefined);
  showPath(currentFolder);
  const item = activity?.nid ? library.sources.get(activity.nid) : undefined;
  if (item) {
    const owner = library.folderSources.get(item.id);
    const back = node("button", owner ? folderLabel(library, owner) : item.title || "Untitled");
    back.onclick = () => backTo(itemRoute(library, item.id));
    element("path").append(markActivity(back, library, item));
  }
  const folder = library.folders.get(currentFolder?.id ?? library.tree.root.id);
  let refreshFolderLocks: (() => void) | undefined;
  if (gaps) {
    element("library-tools").append(
      node(
        "p",
        "The newest interval is estimated as twice the time since the last touch. A dash means fewer than two touches or no variation in the intervals.",
        "gap-hint",
      ),
    );
  } else if (!activity && folder) {
    const tools = element("library-tools");
    const select = button("Select", () => {
      selection = { ids: new Set(), visible: [] };
      renderList();
      element("cancel-selection").focus({ preventScroll: true });
    });
    select.id = "select-cards";
    tools.append(select, button("New card", () => newCard(library, folder)));
    if (currentFolder) {
      tools.append(button("New folder", () => newFolder(library, actions, folder)));
      if (currentFolder.parent) {
        tools.append(button("Edit folder", () => edit(library, actions, folder, undefined, true)));
        tools.append(
          ...touchButtons(library, actions, folder),
          lockoutButton(library, actions, folder),
        );
        if (folder.metadata) tools.append(...historyButtons(actions, folder.metadata));
        const panel = lockoutPanel(library, actions, folder);
        tools.append(panel.lockouts);
        refreshFolderLocks = panel.refresh;
      }
    }
  }
  const saved = positions.get(route);
  if (renderedList !== route || !saved || gaps || (currentFolder && folder?.parameters.oneGap)) {
    renderedList = route;
    element("column-folder").hidden = route !== "#browse";
    element("list-title").textContent = gaps ? "Gaps" : activity?.name ||
      (currentFolder ? currentFolder.name || "Tree" : "Browse");
    element("sort").title = gaps ? "Change percentile order" : "Change date order";
    if (activity?.nid && !item) element("list-title").textContent += " · Note " + activity.nid;
    markTitle(element("list-title"), library, currentFolder?.parent ? folder : undefined);
    prepareActivity(route, saved?.activity);
    element("heading").dataset.tournament = String(
      !!currentFolder?.parent && startsPriorityTournament(library, currentFolder.id),
    );
    element("column-title").textContent = gaps
      ? "Card or folder"
      : activity
      ? (activity.touches ? "Touched item" : "Comparison")
      : currentFolder
      ? "Name"
      : "Title";
    search.placeholder = gaps
      ? "Search cards or folders"
      : activity?.touches
      ? "Search titles, notes or IDs"
      : activity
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
    renderList(saved?.activity?.shown);
  }
  refreshOnUnlock(library, refreshFolderLocks);
  scrollTo(0, saved?.y ?? 0);
  const focus = saved?.row && document.getElementById(saved.row);
  (focus || element("heading")).focus({ preventScroll: true });
}

history.scrollRestoration = "manual";
globalThis.addEventListener("popstate", navigate);
element("brand").onclick = goHome;
element("add").onclick = () => {
  if (!local.library) return openData();
  newCard(local.library);
};
const menuRoutes = menus.flatMap((m) => [m.route, ...m.pages]);
for (
  const route of [
    "#browse",
    "#tree",
    "#contract",
    "#competitions",
    "#statistics",
    "#gaps",
    ...menuRoutes,
  ]
) {
  element(route.slice(1)).onclick = () => openPage(route);
}
element("history-scope").onchange = () => renderList();
rows.onclick = (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  const { folder, nid } = button.dataset;
  if (!folder && !nid) return;
  if (selection && nid) {
    selectRow(button, !selection.ids.has(Number(nid)));
    paintSelection();
    return;
  }
  openPage(folder ? "#tree/" + folder : "#card/" + nid, button.id);
};
search.oninput = () => renderList();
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
  if (link.pending || link.liveUpgrade) return "Changes saved here. Waiting to upload.";
  if (!link.revision) return "Connected. Waiting for cards from your other device.";
  return "Last synced · " + timestamp.format(link.checked);
}

function updateControls() {
  const { library, link } = local;
  const controls = element<HTMLFieldSetElement>("parameter-controls");
  if (controls) controls.disabled = busy || !!conflict;
  for (const id of ["card-recurring", "folder-recurring"]) {
    const input = element<HTMLInputElement>(id);
    // Inherited switches have no change handler and stay disabled after a save or sync.
    if (input?.onchange) input.disabled = busy || !!conflict;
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
    : link?.revision && !link.pending && !link.liveUpgrade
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
  // A successful move or replacement library invalidates the old selection.
  selection = undefined;
  paintSelection();
  if (library) rememberList();
  else {
    positions.clear();
    search.value = "";
    element("list-title").textContent = "";
  }
  element("path").replaceChildren();
  element("folder-metadata").replaceChildren();
  renderedList = "";
  currentFolder = undefined;
  const previous = folderAt(location.hash);
  tree = library?.tree ?? null;
  rows.replaceChildren();
  prepareActivity("");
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

async function loadCurrent(cached?: Local) {
  const saved = await loadLocal(db, cached);
  if (saved === cached) return saved;
  const { library, link } = upgradeCopy(saved.library, saved.link);
  if (library === saved.library) return saved;
  diagnostics?.("Converting Live cards to pending touches");
  return writeLocal(db, saved, library, link);
}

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
    const latest = await loadCurrent(local);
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
    else {
      const next = upgradeCopy(outcome.library, outcome.link);
      display(await writeLocal(db, local, next.library, next.link));
      // A newer download may still have manual Live flags. Publish its
      // conversion promptly, even when the device had no library at startup.
      if (next.link?.liveUpgrade) {
        clearTimeout(uploadTimer);
        uploadTimer = setTimeout(() => void synchronize(), 1200);
      }
    }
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
    next = migrateLive(readBackup(await file.text()));
  } catch {
    result.textContent =
      `This backup is incomplete or outdated. Use a current ${currentFormat} backup. Your local data is unchanged.`;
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

export async function main(log: StartupLog) {
  diagnostics = log;
  setFitLog(log);
  const loading = element("loading");
  function progress(text: string) {
    loading.textContent = text;
    element("sync-state").textContent = text;
  }
  progress("Opening your cards…");
  let stage = "Opening the database";
  try {
    log(stage);
    db = await openSyncedLibrary(progress);
    stage = "Reading local data";
    log(stage + " · database " + db.version);
    const saved = await loadCurrent();
    stage = "Displaying the app";
    log(stage);
    display(saved);
    element("result").before(element("diagnostics"));
    log("Ready");
  } catch (error) {
    log(stage + " failed", error);
    db?.close();
    loading.hidden = false;
    progress(
      error instanceof SyncError
        ? error.message
        : "Could not open your local database. Check website storage and reopen xado.",
    );
    const retry = () => {
      globalThis.removeEventListener("online", retry);
      void main(log);
    };
    loading.append(node("br"), button("Retry", retry, "action primary"));
    globalThis.addEventListener("online", retry, { once: true });
    return;
  } finally {
    element("startup-retry").hidden = true;
  }
  function refresh() {
    if (document.hidden) return;
    if (local.library?.data.info.lockouts?.length) refreshActivity();
    refreshVisiblePage?.();
    if (navigator.onLine !== false) void synchronize();
  }
  globalThis.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", refresh);
  setInterval(refresh, 60000);
  if (!document.hidden && navigator.onLine !== false) void synchronize();
}
