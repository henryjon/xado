import { qualifiedRule } from "./rules.ts";
import type { Historical } from "./rules.ts";
import { indexLibrary, writeLocal } from "./storage.ts";
import type { Fit, Folder, Index, Library, Local } from "./storage.ts";
import { folderName, folderPath, usesFolderName } from "./tree.ts";

class FolderNameError extends Error {}

export function newFolderPath(index: Index, parent: Folder, name: string, except?: number) {
  const path = parent.name + "::" + name;
  if (
    !name || name.includes("::") || name.startsWith(":") || name.endsWith(":") ||
    name.includes("\n") || name.includes("\r")
  ) throw new FolderNameError("Provide a folder name without a path separator.");
  if (
    index.data.folders.some((f) => f.id !== except && f.name.toLowerCase() === path.toLowerCase())
  ) throw new FolderNameError("Choose a unique folder name.");
  return path;
}

// Rename path keys together. Schedules, lockouts, preset bounds and history
// already identify items by ID and must not be rewritten.
export function renameFolder(index: Index, folder: Folder, name: string): Library {
  const { data } = index;
  const parent = index.folders.get(folder.parentId!);
  if (!parent || folder.id === index.tree.root.id) throw new Error("Cannot rename the root.");
  name = name.trim();
  if (name === folderName(folder)) return data;
  const before = folder.name, after = newFolderPath(index, parent, name, folder.id);
  const path = (value: string) =>
    value === before || value.startsWith(before + "::")
      ? after + value.slice(before.length)
      : value;

  function historical(row: Historical) {
    const folder = path(row.folder), shared = path(row.shared);
    return folder === row.folder && shared === row.shared ? row : { ...row, folder, shared };
  }
  function fit(entry: Fit): Fit {
    let state = entry.state;
    for (const key of ["folder", "tournament", "shared_freshness_tournament"] as const) {
      const value = state[key];
      if (value && path(value) !== value) state = { ...state, [key]: path(value) };
    }
    return state === entry.state ? entry : { ...entry, state };
  }
  const info = { ...data.info };
  if (info.retired) info.retired = info.retired.map(historical);
  if (info.settings) {
    info.settings = {
      ...info.settings,
      historical: info.settings.historical.map(historical),
      rules: info.settings.rules.map((rule) => {
        const qualified = qualifiedRule(index, rule);
        const folders = qualified.folders.map((old, i) => {
          const next = path(old);
          if (next === old) return rule.folders[i];
          const relative = folderPath(index, next);
          const root = info.root;
          return old === rule.folders[i] || relative === "/" || relative === root ||
              relative.startsWith(root + "::")
            ? next
            : relative;
        });
        return { ...rule, folders };
      }),
    };
  }
  const folders = data.folders.map((current) => {
    const next = path(current.name);
    const meta = current.metadata;
    if (!meta) return next === current.name ? current : { ...current, name: next };
    let title = meta.title;
    if (current.id === folder.id && usesFolderName(current)) title = name;
    else if (title === current.name) title = next;
    else if (title === folderPath(index, current.name)) title = folderPath(index, next);
    else if (current.id === folder.id && title === folderName(current)) title = name;
    const states = meta.states.map((entry) => {
      const updated = fit(entry);
      if (next === current.name || !updated.state.title) return updated;
      return { ...updated, state: { ...updated.state, title } };
    });
    if (next === current.name && states.every((s, i) => s === meta.states[i])) return current;
    const fields = title === meta.title ? meta.fields : { ...meta.fields, Title: title };
    return { ...current, name: next, metadata: { ...meta, title, fields, states } };
  });
  return { ...data, info, folders, states: data.states.map(fit) };
}

// The old editor only changed the title. Only addFolder creates a folder
// and its metadata with the same ID and template. Never infer a rename from
// an independent imported title, or merge folders whose names collide.
export function recoverFolderNames(index: Index) {
  const candidates = index.data.folders.filter((folder) => {
    const m = folder.metadata;
    return folder.parentId !== null && m && usesFolderName(folder) &&
      m.title === m.fields.Title && m.title.trim() !== folderName(folder);
  });
  for (const candidate of candidates) {
    const folder = index.folders.get(candidate.id)!;
    const name = folder.metadata!.title.trim();
    if (
      candidates.some((other) =>
        other.id !== folder.id && other.parentId === folder.parentId &&
        other.metadata!.title.trim().toLowerCase() === name.toLowerCase()
      )
    ) continue;
    let data: Library;
    try {
      data = renameFolder(index, folder, name);
    } catch (error) {
      // An invalid or occupied name stays available for manual correction.
      if (error instanceof FolderNameError) continue;
      throw error;
    }
    index = indexLibrary(data);
  }
  return index;
}

// Run only on opening, restoring or receiving a library, never on a timer
// with an unchanged copy. Keep automatic repairs distinct from user edits.
export function acceptLibrary(
  db: IDBDatabase,
  previous: Local,
  library = previous.library,
  link = previous.link,
): Promise<Local> {
  const next = library && recoverFolderNames(library);
  if (next === previous.library && link === previous.link) return Promise.resolve(previous);
  if (next !== library && link && !link.pending) link = { ...link, repairPending: true };
  return writeLocal(db, previous, next, link);
}
