import type { Folder, Index, Library, Note } from "./storage.ts";

// Backups and model fits use the original qualified names as stable keys.
// Only remove a leading path component, never a matching word deeper down.
export function folderPath(index: Index, name: string) {
  const root = index.data.info.root;
  if (name === root) return "";
  return name.startsWith(root + "::") ? name.slice(root.length + 2) : name;
}

export function folderLabel(index: Index, folder: Folder) {
  return folderPath(index, folder.name) || "No folder";
}

export function tournamentLabel(index: Index, name: string) {
  return folderPath(index, name) || "Overall";
}

// A folder title can also be its full path.
export function itemTitle(index: Index, note: Note) {
  return index.folderSources.has(note.id) && note.title.startsWith(index.data.info.root + "::")
    ? folderPath(index, note.title)
    : note.title;
}

export interface FolderNode {
  id: number;
  name: string;
  parent: FolderNode | null;
  children: FolderNode[];
  cards: Note[];
  total: number;
  liveCount: number;
}

// Filtered cards use their original folder when it is in the tree.
export function cardFolder(tree: { byId: Map<number, FolderNode>; root: FolderNode }, note: Note) {
  const { originalFolderId, folderId } = note.schedules[0];
  return tree.byId.get(originalFolderId || folderId) ?? tree.byId.get(folderId) ?? tree.root;
}

// Keep the navigation index outside the stored data and all sync payloads.
export function buildTree(library: { data: Library }) {
  const { folders, info, notes } = library.data;
  const rootFolder = folders.find((d) => d.name === info.root);
  const root: FolderNode = {
    id: rootFolder?.id ?? 0,
    name: "",
    parent: null,
    children: [],
    cards: [],
    total: 0,
    liveCount: 0,
  };
  const children = new Map<number | null, Folder[]>();
  for (const folder of folders) {
    const siblings = children.get(folder.parentId) ?? [];
    siblings.push(folder);
    children.set(folder.parentId, siblings);
  }

  const byId = new Map([[root.id, root]]);
  const order = [root];
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  for (const parent of order) {
    for (const folder of children.get(parent.id || null) ?? []) {
      if (byId.has(folder.id)) continue;
      const node: FolderNode = {
        id: folder.id,
        name: folder.name.split("::").at(-1) || folder.name,
        parent,
        children: [],
        cards: [],
        total: 0,
        liveCount: 0,
      };
      parent.children.push(node);
      byId.set(folder.id, node);
      order.push(node);
    }
    parent.children.sort((a, b) => collator.compare(a.name, b.name));
  }

  const tree = { root, byId };
  for (const note of notes) {
    const node = cardFolder(tree, note);
    node.cards.push(note);
    if (note.live) node.liveCount++;
  }
  for (const folder of order.reverse()) {
    folder.total += folder.cards.length;
    if (folder.parent) {
      folder.parent.total += folder.total;
      folder.parent.liveCount += folder.liveCount;
    }
  }
  return tree;
}
