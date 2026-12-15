import { mapRuleFolders } from "./rules.ts";
import type { Historical } from "./rules.ts";
import type { Fit, Folder, Index, Library } from "./storage.ts";
import { folderBranch, folderName, folderPath, usesFolderName } from "./tree.ts";

// The editor supplies one name and the ID of its parent. Qualified paths
// are derived here for storage, requirement matching and model grouping.
export interface FolderLocation {
  parentId: number;
  name: string;
}

export class FolderNameError extends Error {}

function childPath(parent: Folder, name: string) {
  return parent.name + "::" + name;
}

export function folderLocation(index: Index, location: FolderLocation, except?: number) {
  const parent = index.folders.get(location.parentId);
  const node = index.tree.byId.get(location.parentId);
  if (!parent || !node) throw new Error("Choose an existing parent folder.");
  const name = location.name.trim();
  if (
    !name || name.includes("::") || name.startsWith(":") || name.endsWith(":") ||
    name.includes("\n") || name.includes("\r")
  ) throw new FolderNameError("Provide a folder name without a path separator.");
  const key = name.toLowerCase();
  if (node.children.some((f) => f.id !== except && f.name.toLowerCase() === key)) {
    throw new FolderNameError(
      "Choose a unique name. This parent already has a folder with that name.",
    );
  }
  return { parentId: parent.id, name, path: childPath(parent, name) };
}

// Moving and renaming are one operation. Only the branch root changes parent.
// Rebuild each descendant's path from its parent's new path, preserving its ID.
export function relocateFolder(index: Index, id: number, destination: FolderLocation): Library {
  const branch = folderBranch(index, id);
  if (branch.ids.has(destination.parentId)) {
    throw new Error("A folder cannot be moved into itself or one of its subfolders.");
  }
  const folder = index.folders.get(id)!;
  const { parentId, path } = folderLocation(index, destination, id);
  if (folder.parentId === parentId && folder.name === path) return index.data;

  const moved = new Map<number, Folder>();
  moved.set(id, { ...folder, parentId, name: path });
  for (const node of branch.nodes) {
    if (node.id === id) continue;
    const child = index.folders.get(node.id)!;
    const parent = moved.get(node.parent!.id)!;
    moved.set(child.id, { ...child, name: childPath(parent, node.name) });
  }

  // References can also point to historical descendants without a tree node.
  // Match a complete path component to leave similarly named siblings alone.
  const before = folder.name;
  const replacePath = (value: string) =>
    value === before || value.startsWith(before + "::") ? path + value.slice(before.length) : value;
  return updateReferences(index, moved, replacePath);
}

// Schedules, lockouts, preset bounds and activity are already linked by ID.
// Only path-based references and titles that mirror a path need updating.
function updateReferences(
  index: Index,
  moved: Map<number, Folder>,
  path: (value: string) => string,
): Library {
  function historical(row: Historical) {
    const folder = path(row.folder), shared = path(row.shared);
    return folder === row.folder && shared === row.shared ? row : { ...row, folder, shared };
  }
  function fit(entry: Fit): Fit {
    let state = entry.state;
    for (const key of ["folder", "tournament", "shared_freshness_tournament"] as const) {
      const value = state[key];
      if (!value) continue;
      const next = path(value);
      if (next !== value) state = { ...state, [key]: next };
    }
    return state === entry.state ? entry : { ...entry, state };
  }

  const { data } = index;
  const info = { ...data.info };
  if (info.retired) info.retired = info.retired.map(historical);
  if (info.settings) {
    info.settings = {
      ...info.settings,
      historical: info.settings.historical.map(historical),
      rules: info.settings.rules.map((rule) => mapRuleFolders(index, rule, path)),
    };
  }
  const folders = data.folders.map((current) => {
    const updated = moved.get(current.id) ?? current;
    const meta = current.metadata;
    if (!meta) return updated;
    const title = updated === current ? meta.title : relocatedTitle(index, current, updated);
    const states = meta.states.map((entry) => {
      const result = fit(entry);
      if (title === meta.title || !result.state.title) return result;
      return { ...result, state: { ...result.state, title } };
    });
    if (title === meta.title && states.every((s, i) => s === meta.states[i])) return updated;
    const fields = title === meta.title ? meta.fields : { ...meta.fields, Title: title };
    return { ...updated, metadata: { ...meta, title, fields, states } };
  });
  return { ...data, info, folders, states: data.states.map(fit) };
}

function relocatedTitle(index: Index, before: Folder, after: Folder) {
  const title = before.metadata!.title;
  if (title === folderName(before)) return folderName(after);
  if (title === before.name) return after.name;
  if (title === folderPath(index, before.name)) return folderPath(index, after.name);
  // Preserve independent item titles and any unresolved earlier name edits in descendants.
  if (usesFolderName(before) && folderName(before) !== folderName(after)) return folderName(after);
  return title;
}
