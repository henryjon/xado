import type { Folder, Index, Library, Note } from "./storage.ts";

// Backups and model fits use qualified paths. IDs survive moves and renames.
// Only remove a leading path component, never a matching word deeper down.
export function folderPath(index: Index, name: string) {
  const root = index.data.info.root;
  if (name === root) return "";
  return name.startsWith(root + "::") ? name.slice(root.length + 2) : name;
}

export function folderLabel(index: Index, folder: Folder) {
  return folderPath(index, folder.name) || "No folder";
}

export function folderName(folder: Folder) {
  return folder.name.split("::").at(-1)!;
}

// addFolder creates the folder and metadata together, with the same ID.
// For these folders the name is the only title, including in Rate.
export function usesFolderName(folder: Folder) {
  const m = folder.metadata;
  return m?.id === folder.id && m.schedules[0].template === "Xado";
}

export function hasItemTitle(index: Index, folder: Folder) {
  const title = folder.metadata?.title;
  return !usesFolderName(folder) && !!title && title !== folderName(folder) &&
    title !== folder.name && title !== folderPath(index, folder.name);
}

export function tournamentLabel(index: Index, name: string) {
  return folderPath(index, name) || "Overall";
}

// A folder title can also be its full path.
export function itemTitle(index: Index, note: Note) {
  const folder = index.folderSources.get(note.id);
  if (!folder) return note.title;
  if (usesFolderName(folder)) return folderName(folder);
  return note.title.startsWith(index.data.info.root + "::")
    ? folderPath(index, note.title)
    : note.title;
}

// Keep the editor and every view on the same plain-text representation.
export function itemNotes(note?: Note) {
  return note?.body || note?.fields.Notes || "";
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

// Traverse the actual parent links, parent first, independently of any search
// or filters in the UI. The library root cannot itself be moved or deleted.
export function folderBranch(index: Index, id: number) {
  const root = index.tree.byId.get(id);
  if (!root) throw new Error("Folder no longer exists.");
  if (!root.parent) throw new Error("Cannot change the root folder.");
  const nodes = [root];
  for (const node of nodes) nodes.push(...node.children);
  return { parent: root.parent, nodes, ids: new Set(nodes.map((node) => node.id)) };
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
        name: folderName(folder),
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
