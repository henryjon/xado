import { itemScorer, MissingPriority, prepare } from "./contract.ts";
import { type Index, indexLibrary, type Link } from "./storage.ts";
import { itemTitle } from "./tree.ts";

// One-time conversion. Removing the old fields and writing both copies of
// each new touch in the same transaction makes a second run a no-op.
export function migrateLive(index: Index, now = Date.now()): Index {
  if (
    !index.data.notes.some((n) => "live" in n) &&
    !index.data.folders.some((f) => f.metadata && "live" in f.metadata)
  ) return index;
  const { data, pendingClaims } = index;
  const add = data.notes.filter((n) => "live" in n && n.live && !pendingClaims.has(n.id));
  const touches = [...data.touches];
  const times = new Map<number, number>();
  if (add.length) {
    // Score the entire batch against one pre-touch baseline, excluding both
    // kinds of already chosen items. A missing fit never triggers a refit.
    const selection = prepare(index, now);
    for (const note of add) selection.inactive.add(note.id);
    let score: ReturnType<typeof itemScorer> | undefined;
    try {
      score = itemScorer(selection);
    } catch (error) {
      if (!(error instanceof MissingPriority)) throw error;
    }
    for (const note of add) {
      const nid = note.id;
      let at = now;
      while (note.touches.includes(at) || index.touches.has(nid + "/" + at)) at--;
      let value = 1;
      try {
        const item = selection.items.get(nid);
        if (score && item) value = score(item);
      } catch (error) {
        if (!(error instanceof MissingPriority)) throw error;
      }
      touches.push({
        id: nid + "/" + at,
        nid,
        at,
        score: value,
        bounty: null,
        title: itemTitle(index, note),
        source: "Xado",
      });
      times.set(nid, at);
    }
  }
  const notes = data.notes.map((note) => {
    if (!("live" in note)) return note;
    const copy = { ...note };
    delete copy.live;
    const at = times.get(note.id);
    if (at) copy.touches = [at, ...note.touches].sort((a, b) => b - a);
    return copy;
  });
  const folders = data.folders.map((folder) => {
    if (!folder.metadata || !("live" in folder.metadata)) return folder;
    const metadata = { ...folder.metadata };
    delete metadata.live;
    return { ...folder, metadata };
  });
  return indexLibrary({ ...data, notes, folders, touches });
}

// A clean device can adopt the winning device's timestamps if both upgrade
// offline. Actual user edits always keep the normal sync conflict protection.
export function upgradeCopy(library: Index | null, link: Link | null, now = Date.now()) {
  const next = library && migrateLive(library, now);
  return {
    library: next,
    link: link && next !== library ? { ...link, liveUpgrade: true } : link,
  };
}
