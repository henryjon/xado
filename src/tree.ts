import type { Card, Deck, Library } from "./storage.ts";

export interface Folder {
  id: number;
  name: string;
  parent: Folder | null;
  children: Folder[];
  cards: Card[];
  total: number;
}

// Keep the navigation index outside the imported data and all sync payloads.
export function buildTree(library: { data: Library }) {
  const { decks, info, cards } = library.data;
  const rootDeck = decks.find((d) => d.name === info.root);
  const root: Folder = {
    id: rootDeck?.id ?? 0,
    name: info.root || "xado",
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

  for (const card of cards) {
    // A filtered Anki card still belongs in its original deck when it's under xado.
    const folder = byId.get(card.odid || card.did) ?? byId.get(card.did) ?? root;
    folder.cards.push(card);
  }
  for (const folder of order.reverse()) {
    folder.total += folder.cards.length;
    if (folder.parent) folder.parent.total += folder.total;
  }
  return { root, byId };
}
