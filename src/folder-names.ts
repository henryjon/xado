// Repair for libraries saved by the former title-only folder editor.
// Ordinary folder edits do not depend on this recovery path.
import { FolderNameError, relocateFolder } from "./folders.ts";
import { indexLibrary, writeLocal } from "./storage.ts";
import type { Index, Library, Local } from "./storage.ts";
import { folderName, usesFolderName } from "./tree.ts";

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
      data = relocateFolder(index, folder.id, { parentId: folder.parentId!, name });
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
