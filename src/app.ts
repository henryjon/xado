import { indexLibrary, loadLibrary, openLibrary, replaceLibrary, score } from "./storage.ts";
import type { Card, Index } from "./storage.ts";
import { startOffline } from "./offline.ts";

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

function node<T extends keyof HTMLElementTagNameMap>(tag: T, text?: string, className?: string) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

const dialog = document.querySelector("dialog")!;
const search = element<HTMLInputElement>("search");
const upload = element<HTMLInputElement>("file");
const save = element<HTMLButtonElement>("export");
const remove = element<HTMLButtonElement>("remove");
const pick = element<HTMLButtonElement>("import");
const first = element<HTMLButtonElement>("first");
const result = element("result");
const rows = element("rows");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const timestamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium" });
let db: IDBDatabase;
let library: Index | null = null;
let descending = true;
let lastRow: HTMLButtonElement | null = null;
let position = 0;

function renderList() {
  if (!library) return;
  const { cards, notes } = library;
  const query = search.value.trim().toLocaleLowerCase();
  const filtered = [...cards.values()].filter((c) =>
    (notes.get(c.nid)!.title || "Untitled").toLocaleLowerCase().includes(query)
  );
  filtered.sort((a, b) => descending ? b.id - a.id : a.id - b.id);
  element("count").textContent = filtered.length.toLocaleString();
  element("none").hidden = filtered.length > 0;
  const fragment = document.createDocumentFragment();
  for (const card of filtered) {
    const button = node("button", undefined, "row");
    button.dataset.id = String(card.id);
    const time = node("time", date.format(card.id));
    time.dateTime = new Date(card.id).toISOString();
    button.append(node("span", notes.get(card.nid)!.title || "Untitled"), time);
    fragment.append(button);
  }
  rows.replaceChildren(fragment);
}

function pair(label: string, value: string | HTMLElement) {
  const line = node("div");
  const dd = node("dd");
  dd.append(value || "—");
  line.append(node("dt", label), dd);
  return line;
}

function raw(label: string, data: unknown) {
  const details = node("details");
  details.append(node("summary", label), node("pre", JSON.stringify(data, null, 2)));
  return details;
}

function section(title: string) {
  const block = node("section", undefined, "paper");
  block.append(node("h2", title));
  return block;
}

function renderCard(card: Card, index: Index) {
  const note = index.notes.get(card.nid)!;
  const deck = index.decks.get(card.did)!;
  const title = element("title");
  title.textContent = note.title || "Untitled";
  const overview = section("Card details");
  const fields = node("dl");
  fields.append(
    pair("Created", timestamp.format(card.id)),
    pair("Deck", deck.name),
    pair("Card ID", String(card.id)),
    pair("Note ID", String(note.id)),
    pair("Note created", timestamp.format(note.id)),
    pair("Note type", note.typeName),
    pair("Last touch", note.touches.length ? timestamp.format(note.touches[0]) : ""),
  );
  if (card.odid) fields.append(pair("Home deck", index.decks.get(card.odid)!.name));
  const tags = node("div");
  for (const tag of note.tags) tags.append(node("span", tag, "tag"));
  fields.append(pair("Tags", note.tags.length ? tags : ""));
  for (const [key, value] of Object.entries(note.fields)) {
    if (key !== "Title") fields.append(pair(key, key === "Notes" ? note.body || value : value));
  }
  overview.append(fields);

  const ratings = section("Continuous parameters");
  const now = Date.now();
  for (const [field, rating] of Object.entries(note.ratings)) {
    const source = rating.source === null ? null : index.notes.get(rating.source)!;
    const fit = index.fits.get(field + "/" + rating.source);
    const current = source && fit ? score(fit, source, now) : null;
    const entry = node("div", undefined, "rating");
    const display = current === null ? (source ? "Unrated" : "N/A") : current.toFixed(4);
    entry.append(node("span", field), node("strong", display));
    if (source) {
      const origin = source.id === note.id
        ? "Direct"
        : "Inherited from " + (source.title || source.id);
      entry.append(node("div", origin, "sub"));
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
        raw("Fitted parameters", {
          sourceNoteId: source.id,
          current,
          atExport: rating.atExport,
          ...fit.state,
        }),
      );
    }
    const own = index.fits.get(field + "/" + note.id);
    if (own && own !== fit) entry.append(raw("Previous direct fit", own.state));
    ratings.append(entry);
  }
  const extra = section("Anki metadata");
  extra.append(
    raw("Card, scheduling and reviews", card),
    raw("Note and original fields", note),
    raw("Deck", deck),
  );
  element("metadata").replaceChildren(overview, ratings, extra);
}

function navigate() {
  const id = Number(location.hash.match(/^#card\/(\d+)$/)?.[1]);
  const selected = library?.cards.get(id);
  element("detail").hidden = !selected;
  element("list").hidden = !library || !!selected;
  element("empty").hidden = !!library;
  if (selected && library) {
    renderCard(selected, library);
    scrollTo(0, 0);
    element("title").focus({ preventScroll: true });
  } else {
    element("metadata").replaceChildren();
    element("title").textContent = "";
    scrollTo(0, position);
    if (lastRow?.isConnected) lastRow.focus({ preventScroll: true });
  }
}

history.scrollRestoration = "manual";
globalThis.addEventListener("popstate", navigate);
rows.onclick = (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  position = scrollY;
  lastRow = button;
  history.pushState({ fromList: true }, "", "#card/" + button.dataset.id);
  navigate();
};
element("back").onclick = () => {
  if (history.state?.fromList) history.back();
  else {
    history.replaceState(null, "", location.pathname);
    navigate();
  }
};
search.oninput = renderList;
element("sort").onclick = () => {
  descending = !descending;
  element("sort").textContent = descending ? "Created ↓" : "Created ↑";
  renderList();
  scrollTo(0, 0);
};

async function reloadLibrary() {
  library = await loadLibrary(db);
  element("loading").hidden = true;
  element("total").textContent = (library?.cards.size ?? 0).toLocaleString();
  element("when").textContent = library
    ? timestamp.format(Date.parse(library.data.info.created))
    : "—";
  save.disabled = remove.disabled = !library;
  pick.disabled = false;
  search.value = "";
  rows.replaceChildren();
  position = 0;
  lastRow = null;
  renderList();
  navigate();
}

element("status").onclick = element("manage").onclick = () => {
  result.textContent = "";
  dialog.showModal();
};
first.onclick = pick.onclick = () => upload.click();

async function changeLibrary(next: Index | null) {
  for (const button of [first, save, remove, pick]) button.disabled = true;
  try {
    await replaceLibrary(db, next, library);
    history.replaceState(null, "", location.pathname);
    await reloadLibrary();
    dialog.close();
  } catch {
    result.textContent = "Could not update local storage. Check free space and reopen xado.";
    if (!dialog.open) dialog.showModal();
  } finally {
    first.disabled = pick.disabled = false;
    save.disabled = remove.disabled = !library;
  }
}

upload.onchange = async () => {
  const file = upload.files?.[0];
  upload.value = "";
  if (!file) return;
  let next: Index;
  try {
    next = indexLibrary(JSON.parse(await file.text()));
  } catch {
    result.textContent = "Choose a valid xado-cards.json file. Your local data is unchanged.";
    if (!dialog.open) dialog.showModal();
    return;
  }
  if (library && next.data.info.id !== library.data.info.id) {
    result.textContent =
      "This file belongs to a different library. Back up and remove the current copy first.";
    return;
  }
  if (
    library &&
    !confirm(
      `Replace the local copy with ${next.cards.size} cards from ${
        date.format(Date.parse(next.data.info.created))
      }?`,
    )
  ) return;
  await changeLibrary(next);
};

save.onclick = () => {
  if (!library) return;
  const link = node("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(library.data)], { type: "application/json" }),
  );
  link.download = "xado-cards-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};

remove.onclick = () => {
  if (confirm("Remove all cards from this app on this device? Keep a backup to restore them.")) {
    void changeLibrary(null);
  }
};

async function main() {
  void startOffline();
  try {
    db = await openLibrary();
    await reloadLibrary();
  } catch {
    element("loading").textContent =
      "Could not open your local database. Check website storage and reopen xado.";
  }
}

void main();
