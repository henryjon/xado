import {
  indexLibrary,
  loadLocal,
  openLibrary,
  RepError,
  score,
  updateParameters,
  writeLocal,
} from "./storage.ts";
import type { Card, Deck, Index, Link, Local, Note } from "./storage.ts";
import { normalizeKey, SyncError, syncOnce } from "./sync.ts";
import type { Choice, Conflict } from "./sync.ts";
import { resolveParameter, startsPriorityTournament } from "./parameters.ts";
import type { Parameters } from "./parameters.ts";
import type { Folder } from "./tree.ts";
import { startOffline } from "./offline.ts";
import { element, node, pair, raw, timestamp } from "./ui.ts";
import { withHistory } from "./history.ts";
import { activityName, prepareActivity, renderActivity } from "./activity.ts";

const dialog = document.querySelector("dialog")!;
const search = element<HTMLInputElement>("search");
const upload = element<HTMLInputElement>("file");
const save = element<HTMLButtonElement>("export");
const remove = element<HTMLButtonElement>("remove");
const pick = element<HTMLButtonElement>("import");
const first = element<HTMLButtonElement>("first");
const historyImport = element<HTMLButtonElement>("import-history");
const historyFile = element<HTMLInputElement>("history-file");
const historyPrompt = element<HTMLButtonElement>("history-prompt");
const result = element("result");
const rows = element("rows");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
let db: IDBDatabase;
let local: Local;
let descending = true;
let tree: Index["tree"] | null = null;
let folder: Folder | undefined;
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
    ? "Deck"
    : "Card";
  image.width = 26;
  image.height = 24;
  return image;
}

function renderList() {
  const library = local?.library;
  if (!library) return;
  const query = search.value.trim().toLocaleLowerCase();
  if (activityName(renderedList)) {
    renderActivity(library, renderedList, query, descending);
    return;
  }
  const matches = (name: string) => name.toLocaleLowerCase().includes(query);
  const title = (card: Card) => library.notes.get(card.nid)!.title || "Untitled";
  const folders = folder?.children.filter((child) => matches(child.name)) ?? [];
  const cards = (folder?.cards ?? library.data.cards).filter((card) => matches(title(card)));
  cards.sort((a, b) => descending ? b.id - a.id : a.id - b.id);

  element("count").textContent = cards.length.toLocaleString();
  element("count").hidden = !!folder;
  element("sort").textContent = descending ? "Created ↓" : "Created ↑";
  element("sort").hidden = !!folder && !folder.cards.length;
  const none = element("none");
  none.hidden = cards.length + folders.length > 0;
  none.textContent = !folder
    ? "No matching titles"
    : query
    ? "No matching decks or cards"
    : "This deck is empty.";

  const fragment = document.createDocumentFragment();
  for (const child of folders) {
    const tournament = startsPriorityTournament(library, child.id);
    const button = node("button", undefined, tournament ? "row folder tournament" : "row folder");
    button.id = "deck-" + child.id;
    button.dataset.deck = String(child.id);
    const count = child.total.toLocaleString() + (child.total === 1 ? " card" : " cards");
    button.append(
      icon(tournament ? "tournament" : "folder"),
      node("span", child.name),
      node("small", count),
    );
    fragment.append(button);
  }
  for (const card of cards) {
    const button = node("button", undefined, "row");
    button.id = "card-" + card.id;
    button.dataset.id = String(card.id);
    const time = node("time", date.format(card.id));
    time.dateTime = new Date(card.id).toISOString();
    if (folder) button.append(icon("cards"));
    button.append(node("span", title(card)), time);
    fragment.append(button);
  }
  rows.replaceChildren(fragment);
}

function section(title: string) {
  const block = node("section", undefined, "paper");
  block.append(node("h2", title));
  return block;
}

function visibleTags(note: Note, folder: boolean) {
  // Priority recursion is now shown by the Branch selector.
  return folder ? note.tags.filter((tag) => !/^rec::priority$/i.test(tag)) : note.tags;
}

function metadataSections(
  index: Index,
  deck: Deck,
  note: Note,
  card: Card,
  isFolder = false,
) {
  const home = !isFolder && card.odid && index.tree.byId.has(card.odid)
    ? index.decks.get(card.odid)!
    : deck;
  const priority = index.layouts.has("Priority")
    ? resolveParameter(index, home, "Priority", isFolder ? undefined : note)
    : undefined;
  const forced = priority?.allRecurring && !priority.inherited && !note.recurring;
  const overview = section(isFolder ? "Folder details" : "Card details");
  const fields = node("dl");
  if (isFolder) fields.append(pair("Title", note.title), pair("Deck ID", String(deck.id)));
  fields.append(
    pair("Created", timestamp.format(card.id)),
    pair("Deck", deck.name),
    pair(isFolder ? "Anki card ID" : "Card ID", String(card.id)),
    pair("Note ID", String(note.id)),
    pair("Note created", timestamp.format(note.id)),
    pair("Note type", note.typeName),
    pair("Recurring", forced ? "Yes · All recurring" : note.recurring ? "Yes" : "No"),
    pair("Last touch", note.touches.length ? timestamp.format(note.touches[0]) : ""),
  );
  if (card.odid) fields.append(pair("Home deck", index.decks.get(card.odid)!.name));
  const tags = node("div");
  const shownTags = visibleTags(note, isFolder);
  for (const tag of shownTags) tags.append(node("span", tag, "tag"));
  fields.append(pair("Tags", shownTags.length ? tags : ""));
  for (const [key, value] of Object.entries(note.fields)) {
    if (key !== "Title") fields.append(pair(key, key === "Notes" ? note.body || value : value));
  }
  overview.append(fields);

  const ratings = section("Continuous parameters");
  const scores = node("dl", undefined, "folder-scores");
  const now = Date.now();
  for (const field of Object.keys(note.ratings)) {
    const rating = field === "Priority"
      ? priority!
      : resolveParameter(index, home, field, isFolder ? undefined : note);
    const { source, fit, owner, tournament } = rating;
    const current = source && fit ? score(fit, source, now) : null;
    const entry = node("div", undefined, "rating");
    const display = current === null ? (source || owner ? "Unrated" : "N/A") : current.toFixed(4);
    if (isFolder) {
      const value = node("span", display);
      if (rating.localNA) value.append(node("small", "N/A locally"));
      else if (rating.inherited) value.append(node("small", "Inherited"));
      scores.append(pair(field, value));
    }
    entry.append(node("span", field), node("strong", display));
    if (source || owner) {
      const origin = rating.inherited ? "Inherited from " + owner!.name : "Direct";
      const label = rating.localNA ? "N/A locally · " + origin : origin;
      entry.append(node("div", label, "sub"));
    }
    if (field === "Priority" && tournament !== undefined) {
      entry.append(node("div", "Tournament · " + index.decks.get(tournament)?.name, "sub"));
      if (source) {
        const decay = rating.shareDecay ? "Shared decay shape" : "Individual decay";
        entry.append(
          node("div", rating.recurring ? "Recurring · " + decay : "Constant Priority", "sub"),
        );
      }
    }
    if (fit && source) {
      const touch = source.touches[0];
      if (!fit.state.freshness_independent) {
        entry.append(
          node(
            "div",
            touch ? "Last touch · " + timestamp.format(touch) : "Untouched · 7-day estimate",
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
          ...fit.state,
        }),
      );
    }
    const own = index.fits.get(field + "/" + note.id);
    if (own && own !== fit) entry.append(raw("Previous direct fit", own.state));
    ratings.append(entry);
  }
  const extra = section("Anki metadata");
  const { metadata, ...deckInfo } = deck;
  extra.append(
    raw("Card, scheduling and reviews", card),
    raw("Note and original fields", note),
    raw("Deck", deckInfo),
  );
  if (isFolder && metadata) extra.append(raw("All fitted states", metadata.states));
  return { blocks: [overview, ratings, extra], scores };
}

function renderCard(card: Card, index: Index) {
  const note = index.notes.get(card.nid)!;
  const deck = index.decks.get(card.did)!;
  element("title").textContent = note.title || "Untitled";
  const { blocks } = metadataSections(index, deck, note, card);
  element("metadata").replaceChildren(...blocks);
}

function parameterControls(deck: Deck, index: Index) {
  const p = deck.parameters!;
  const root = deck.id === index.tree.root.id;
  const controls = node("fieldset", undefined, "parameters");
  controls.id = "parameter-controls";
  controls.setAttribute("aria-label", "Folder parameters");
  controls.disabled = root || busy || !!conflict;

  function toggle(text: string, id: string, enabled: boolean, change: (on: boolean) => Parameters) {
    const label = node("label");
    const input = node("input");
    input.type = "checkbox";
    input.id = id;
    input.setAttribute("role", "switch");
    input.checked = enabled;
    input.onchange = () => editParameters(deck.id, change(input.checked), id);
    label.append(node("span", text), input);
    return label;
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
      const [value, text] of [[false, "False"], ["one", "One"], ["recursive", "Recursive"]] as const
    ) {
      const label = node("label");
      const radio = node("input");
      radio.type = "radio";
      radio.id = "branch-" + value;
      radio.name = "branch";
      radio.value = String(value);
      radio.checked = p.branch === value;
      radio.onchange = () => {
        if (radio.checked) void editParameters(deck.id, { ...p, branch: value }, radio.id);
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
    const inherited = layout.inheritedFrom.get(deck.id);
    if (inherited !== undefined && inherited !== deck.id) {
      hint = "Priority is currently shared by " + index.decks.get(inherited)!.name + ".";
    } else if (p.branch === "recursive") {
      hint = "This folder competes in its parent tournament. Its contents compete separately.";
      if (p.allRecurring) hint += " All participants are recurring.";
      if (p.shareDecay) {
        hint += " Recurring participants share a decay shape and keep individual totals.";
      }
    } else if (p.branch === "one") {
      hint = "All descendants share this folder’s Priority.";
    } else {
      hint = "Contents compete in the parent tournament without a separate folder Priority.";
    }
  }
  if (root) {
    hint = "The root starts the top-level tournaments. Change these settings in subfolders.";
  }
  controls.append(node("div", hint, "sub"));
  return controls;
}

let uploadTimer: number | undefined;
async function editParameters(deckId: number, parameters: Parameters, control: string) {
  if (busy || conflict || !local.library) return;
  clearTimeout(uploadTimer);
  busy = true;
  updateControls();
  try {
    const next = updateParameters(local.library, deckId, parameters);
    const link = local.link && { ...local.link, pending: true };
    const saved = await writeLocal(db, local, next, link);
    display(saved);
    if (link) uploadTimer = setTimeout(() => void synchronize(), 1200);
  } catch {
    if (folder?.id === deckId) {
      renderFolder(
        local.library.decks.get(deckId),
        local.library,
        element<HTMLDetailsElement>("folder-details")?.open ?? false,
      );
    }
    openData();
    result.textContent = "Could not save the folder settings. Reopen xado and try again.";
  } finally {
    busy = false;
    updateControls();
    if (!dialog.open && folder?.id === deckId && !element("list").hidden) {
      document.getElementById(control)?.focus({ preventScroll: true });
    }
  }
}

function renderFolder(deck: Deck | undefined, index: Index, expanded: boolean) {
  const panel = element("folder-metadata");
  panel.replaceChildren();
  panel.hidden = !deck;
  if (!deck) return;
  const controls = parameterControls(deck, index);
  if (!deck.metadata) {
    panel.append(controls);
    return;
  }
  const { scheduling, states: _states, ...note } = deck.metadata;
  const { scores, blocks } = metadataSections(index, deck, note, scheduling, true);
  panel.append(node("h2", note.title || "Folder metadata"));
  if (note.body || note.fields.Notes) panel.append(node("p", note.body || note.fields.Notes));
  if (note.fields.ShowAfter) panel.append(node("p", "Show after " + note.fields.ShowAfter));
  const tags = visibleTags(note, true).filter((tag) => tag.toLowerCase() !== "rep");
  if (tags.length) {
    const group = node("div", undefined, "folder-tags");
    for (const tag of tags) group.append(node("span", tag, "tag"));
    panel.append(group);
  }
  const details = node("details");
  details.id = "folder-details";
  details.open = expanded;
  const grid = node("div", undefined, "metadata");
  grid.append(...blocks);
  details.append(node("summary", "All folder details"), grid);
  panel.append(controls, scores, details);
}

function folderRoute(deck: Folder) {
  return deck.parent ? "#tree/" + deck.id : "#tree";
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
    // A directly opened card or deck has no parent in this tab's history.
    history.replaceState(null, "", route || location.pathname);
    navigate();
  }
}

function showPath(current?: Folder) {
  const path = element("path");
  const home = node("button", "Home");
  home.onclick = () => backTo("");
  path.replaceChildren(home);
  const parents: Folder[] = [];
  for (let parent = current?.parent; parent; parent = parent.parent) parents.push(parent);
  for (const parent of parents.reverse()) {
    const button = node("button", parent.name);
    button.onclick = () => backTo(folderRoute(parent));
    path.append(button);
  }
}

function navigate() {
  if (!local) return;
  const { library } = local;
  const route = location.hash;
  const card = library?.cards.get(Number(route.match(/^#card\/(\d+)$/)?.[1]));
  const activity = activityName(route);
  const browsing = !card && (!!activity || route === "#browse" || /^#tree(?:\/\d+)?$/.test(route));
  element("home").hidden = browsing || !!card;
  element("empty").hidden = !browsing || !!library;
  element("list").hidden = !browsing || !library;
  element("path").hidden = !browsing;
  element("detail").hidden = !card;
  element("metadata").replaceChildren();
  element("title").textContent = "";

  if (card && library) {
    const origin = folderAt(trail().at(-1) ?? "");
    const back = element("back");
    back.textContent = "‹  " + (origin?.name ?? "All cards");
    back.onclick = () => backTo(origin ? folderRoute(origin) : "#browse");
    renderCard(card, library);
    scrollTo(0, 0);
    element("title").focus({ preventScroll: true });
    return;
  }

  if (!browsing || !library) {
    if (browsing) showPath();
    scrollTo(0, 0);
    return;
  }

  folder = folderAt(route) ?? (route.startsWith("#tree") ? tree?.root : undefined);
  showPath(folder);
  const saved = positions.get(route);
  if (renderedList !== route || !saved) {
    renderedList = route;
    element("list-title").textContent = activity || folder?.name || "All cards";
    prepareActivity(library, route);
    element("heading").dataset.tournament = String(
      !!folder && startsPriorityTournament(library, folder.id),
    );
    element("column-title").textContent = activity
      ? (route === "#touches" ? "Touched card" : "Comparison")
      : folder
      ? "Name"
      : "Title";
    search.placeholder = activity
      ? "Search titles or note IDs"
      : folder
      ? "Search this deck"
      : "Search titles";
    search.setAttribute("aria-label", search.placeholder);
    search.value = saved?.query ?? "";
    descending = saved?.descending ?? true;
    renderFolder(folder && library.decks.get(folder.id), library, saved?.expanded ?? false);
    renderList();
  }
  scrollTo(0, saved?.y ?? 0);
  const focus = saved?.row && document.getElementById(saved.row);
  (focus || element("heading")).focus({ preventScroll: true });
}

history.scrollRestoration = "manual";
globalThis.addEventListener("popstate", navigate);
element("browse").onclick = () => openPage("#browse");
element("tree").onclick = () => openPage("#tree");
element("touches").onclick = () => openPage("#touches");
element("comparisons").onclick = () => openPage("#comparisons");
element("history-field").onchange = renderList;
element("history-scope").onchange = renderList;
rows.onclick = (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  const { deck, id } = button.dataset;
  openPage(deck ? "#tree/" + deck : "#card/" + id, button.id);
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
      : "Enter the same private key you used on your other device to download your cards.";
  }
  if (link.pending) return "Changes saved here. Waiting to upload.";
  if (link.upgrade) return "Library upgraded. The next sync will update the shared copy.";
  if (!link.revision) return "Connected. Waiting for cards from your other device.";
  return "Last synced · " + timestamp.format(link.checked);
}

function updateControls() {
  const { library, link } = local;
  const controls = element<HTMLFieldSetElement>("parameter-controls");
  if (controls) controls.disabled = busy || !!conflict || folder === tree?.root;
  for (const button of [join, connect, now, disconnect, device, cloud, cancel]) {
    button.disabled = busy;
  }
  save.disabled = !library;
  remove.disabled = busy || !library;
  key.disabled = busy;
  pick.disabled = first.disabled = busy || !!conflict;
  historyPrompt.disabled = historyImport.disabled = busy || !!conflict || !library;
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

function display(next: Local) {
  const changed = next.library !== local?.library;
  local = next;
  const { library } = local;
  element("loading").hidden = true;
  element("touch-total").textContent = (library?.touches.size ?? 0).toLocaleString();
  element("comparison-total").textContent = (library?.comparisons.size ?? 0).toLocaleString();
  element("total").textContent = (library?.cards.size ?? 0).toLocaleString();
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
  folder = undefined;
  tree = library?.tree ?? null;
  rows.replaceChildren();
  prepareActivity(null, "");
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
first.onclick = pick.onclick = () => upload.click();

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
      !local.link.upgrade && local.library === outcome.library;
    // Avoid writing to disk every minute when nothing changed.
    if (unchanged) local.link = outcome.link;
    else display(await writeLocal(db, local, outcome.library, outcome.link));
  } catch (error) {
    problem = error instanceof SyncError
      ? error.message
      : error instanceof DOMException && error.name === "QuotaExceededError"
      ? "Storage full. Free some space and retry."
      : "Sync interrupted. Your local cards are safe. " +
        (local.link && !conflict ? "Will retry when online." : "Check your connection and retry.");
  } finally {
    busy = false;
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

historyPrompt.onclick = historyImport.onclick = () => historyFile.click();
historyFile.onchange = async () => {
  const file = historyFile.files?.[0];
  historyFile.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!local.library || busy || conflict) {
      openData();
      result.textContent =
        "Check sync and wait for it to finish before importing history. Your data is unchanged.";
      return;
    }
    const next = indexLibrary(withHistory(local.library.data, data));
    if (
      confirm(
        "Merge history into this library? You’ll have " + next.touches.size.toLocaleString() +
          " touches and " + next.comparisons.size.toLocaleString() +
          " comparisons. Your cards and folder settings will be kept." +
          (local.link ? " The history will sync to linked devices." : ""),
      )
    ) {
      await changeLibrary(next);
    }
  } catch {
    openData();
    result.textContent =
      "Choose a valid xado history file for this library and profile. Your data is unchanged.";
  }
};

upload.onchange = async () => {
  const file = upload.files?.[0];
  upload.value = "";
  if (!file) return;
  let next: Index;
  try {
    next = indexLibrary(JSON.parse(await file.text()));
  } catch (error) {
    openData();
    result.textContent = error instanceof RepError
      ? error.message
      : "Choose a valid xado backup. Your local data is unchanged.";
    return;
  }
  const { library, link } = local;
  if (library && next.data.info.id !== library.data.info.id) {
    result.textContent =
      "This file belongs to a different library. Back up and remove the current copy first.";
    return;
  }
  if (
    (library || link) && !confirm(
      "Import " + next.cards.size + " cards from " +
        date.format(Date.parse(next.data.info.created)) +
        " and replace the current cards, history and folder settings?" +
        (link ? " This change will sync to your other devices." : ""),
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
    element("loading").textContent = error instanceof RepError
      ? error.message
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
