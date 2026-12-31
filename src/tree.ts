import type { Folder, Index, Library, Note } from "./storage.ts";

// Folder keys are shared by backups, sync, requirements and model fits.
export const folderKeySeparator = "::";

export function relativeFolderKey(index: Index, name: string) {
  const root = index.data.info.root;
  if (name === root) return "";
  const prefix = root + folderKeySeparator;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

// Escape literal slashes in existing names so paths can be edited unambiguously.
export function displayFolderPath(key: string) {
  return key.replaceAll("\\", "\\\\").replaceAll("/", "\\/").replaceAll(folderKeySeparator, "/");
}

export function parseFolderPath(path: string) {
  return path.replace(/\\([\\/])|\//g, (_, literal) => literal ?? folderKeySeparator);
}

export function folderPath(index: Index, name: string) {
  return displayFolderPath(relativeFolderKey(index, name));
}

export function folderLabel(index: Index, folder: Folder) {
  return folderPath(index, folder.name) || "No folder";
}

export function folderName(folder: Folder) {
  return folder.name.split(folderKeySeparator).at(-1)!;
}

// Older libraries stored the generated label itself. Keep that default until
// the user supplies a title. The folder's ID and template have no bearing on it.
export function folderTitleMode(index: Index, folder: Folder) {
  const m = folder.metadata;
  if (m?.titleMode) return m.titleMode;
  if (!m?.title || m.title === folderName(folder)) return "name";
  if (m.title === folder.name || m.title === relativeFolderKey(index, folder.name)) return "path";
  return "custom";
}

export function tournamentLabel(index: Index, name: string) {
  return folderPath(index, name) || "Overall";
}

export function itemTitle(index: Index, note: Note) {
  const folder = index.folderSources.get(note.id);
  if (!folder) return note.title;
  switch (folderTitleMode(index, folder)) {
    case "name":
      return folderName(folder);
    case "path":
      return folderLabel(index, folder);
    case "custom":
      return note.title;
  }
}

// Keep the editor and every view on the same plain-text representation.
export function itemNotes(note?: Note) {
  return note?.body || note?.fields.Notes || "";
}

export function urlField(note?: Note) {
  return Object.keys(note?.fields ?? {}).find((key) => key.toLowerCase() === "url") ?? "Url";
}

export interface FolderNode {
  id: number;
  name: string;
  parent: FolderNode | null;
  children: FolderNode[];
  cards: Note[];
  total: number;
  tagSources: ReadonlyMap<string, Folder>;
}

// Only direct tags are saved. Share the parent's map until a folder adds
// its own tags, with the nearest source taking precedence for duplicates.
function folderTags(parent: FolderNode, folder: Folder) {
  const tags = folder.metadata?.tags;
  if (!tags?.length) return parent.tagSources;
  const sources = new Map(parent.tagSources);
  for (const tag of tags) sources.set(tag, folder);
  return sources;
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
    tagSources: new Map(),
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
        tagSources: folderTags(parent, folder),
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
  }
  for (const folder of order.reverse()) {
    folder.total += folder.cards.length;
    if (folder.parent) folder.parent.total += folder.total;
  }
  return tree;
}
