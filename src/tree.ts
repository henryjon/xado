import type { Deck, Index, Library, Note } from "./storage.ts";

// Backups and model fits use the original qualified names as stable keys.
// Only remove a leading path component, never a matching word deeper down.
export function folderPath(index: Index, name: string) {
  const root = index.data.info.root;
  if (name === root) return "";
  return name.startsWith(root + "::") ? name.slice(root.length + 2) : name;
}

export function folderLabel(index: Index, deck: Deck) {
  return folderPath(index, deck.name) || "No folder";
}

export function tournamentLabel(index: Index, name: string) {
  return folderPath(index, name) || "Overall";
}

// Imported representative notes sometimes use their full path as the title.
export function itemTitle(index: Index, note: Note) {
  return index.folderSources.has(note.id) && note.title.startsWith(index.data.info.root + "::")
    ? folderPath(index, note.title)
    : note.title;
}

export interface Folder {
  id: number;
  name: string;
  parent: Folder | null;
  children: Folder[];
  cards: Note[];
  total: number;
}

// A filtered Anki card still belongs in its original deck when it's under xado.
export function cardFolder(tree: { byId: Map<number, Folder>; root: Folder }, note: Note) {
  const { odid, did } = note.schedules[0];
  return tree.byId.get(odid || did) ?? tree.byId.get(did) ?? tree.root;
}

// Keep the navigation index outside the imported data and all sync payloads.
export function buildTree(library: { data: Library }) {
  const { decks, info, notes } = library.data;
  const rootDeck = decks.find((d) => d.name === info.root);
  const root: Folder = {
    id: rootDeck?.id ?? 0,
    name: "",
    parent: null,
    children: [],
    cards: [],
    total: 0,
  };
  const children = new Map<number | null, Deck[]>();
  for (const deck of decks) {
    const siblings = children.get(deck.parentId) ?? [];
    siblings.push(deck);
    children.set(deck.parentId, siblings);
  }

  const byId = new Map([[root.id, root]]);
  const order = [root];
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  for (const parent of order) {
    for (const deck of children.get(parent.id || null) ?? []) {
      if (byId.has(deck.id)) continue;
      const folder: Folder = {
        id: deck.id,
        name: deck.name.split("::").at(-1) || deck.name,
        parent,
        children: [],
        cards: [],
        total: 0,
      };
      parent.children.push(folder);
      byId.set(deck.id, folder);
      order.push(folder);
    }
    parent.children.sort((a, b) => collator.compare(a.name, b.name));
  }

  const tree = { root, byId };
  for (const note of notes) cardFolder(tree, note).cards.push(note);
  for (const folder of order.reverse()) {
    folder.total += folder.cards.length;
    if (folder.parent) folder.parent.total += folder.total;
  }
  return tree;
}
