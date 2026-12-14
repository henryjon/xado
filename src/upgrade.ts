// One-release reader for v9. Its inputs are private copies from IndexedDB or
// JSON.parse. The live index, editors and model only work with the current schema.
import type { Library, Link } from "./storage.ts";

type Row = Record<string, unknown>;
type StoredNote = { schedules: Row[]; tags: string[]; typeName?: string };
type StoredFit = { state: Row };
type Snapshot = {
  format: string;
  info: {
    settings?: { rules: Row[]; historical: Row[] };
    retired?: Row[];
    lockouts?: Row[];
  };
  decks: { metadata?: StoredNote & { states: StoredFit[] } }[];
  notes: StoredNote[];
  states: StoredFit[];
  touches: Row[];
  comparisons: Row[];
};

function rename(row: Row, previous: string, current: string) {
  if (!Object.hasOwn(row, previous)) return;
  if (Object.hasOwn(row, current)) throw new Error("Ambiguous library fields.");
  row[current] = row[previous];
  delete row[previous];
}

function updateNote(note: StoredNote) {
  delete note.typeName;
  for (const schedule of note.schedules) {
    rename(schedule, "did", "folderId");
    rename(schedule, "odid", "originalFolderId");
  }
}

function updateFit(fit: StoredFit) {
  rename(fit.state, "deck", "folder");
}

export function upgradeSnapshot(input: unknown): Library {
  const snapshot = input as Snapshot;
  if (snapshot?.format !== "xado-cards-v9") return input as Library;
  const { info } = snapshot;
  for (const note of snapshot.notes) updateNote(note);
  for (const { metadata } of snapshot.decks) {
    if (!metadata) continue;
    updateNote(metadata);
    metadata.tags = metadata.tags.filter((t) => !/^(rep|rec::priority)$/i.test(t));
    for (const fit of metadata.states) updateFit(fit);
  }
  for (const fit of snapshot.states) updateFit(fit);
  for (const rule of info.settings?.rules ?? []) rename(rule, "decks", "folders");
  for (const row of info.settings?.historical ?? []) rename(row, "deck", "folder");
  for (const row of info.retired ?? []) rename(row, "deck", "folder");
  for (const lock of info.lockouts ?? []) {
    if (lock.kind === "deck") lock.kind = "folder";
  }
  for (const touch of snapshot.touches) {
    if (touch.source === "Anki") touch.source = "Review";
  }
  for (const entry of snapshot.comparisons) rename(entry, "legacy", "originalRatings");
  rename(snapshot, "decks", "folders");
  snapshot.format = "xado-cards-v10";
  return input as Library;
}

// All requests and writes belong to the same versionchange transaction.
// A validation or storage error rolls back both the data and the store rename.
export function upgradeDatabase(tx: IDBTransaction, validate: (library: Library) => void) {
  tx.objectStore("decks").name = "folders";
  const info = tx.objectStore("info").getAll();
  const names = ["notes", "folders", "states", "touches", "comparisons"] as const;
  const reads = Object.fromEntries(names.map((key) => [key, tx.objectStore(key).getAll()]));
  const sync = tx.objectStore("sync");
  const checkpoint = sync.get("current");
  // Requests run in order. Schedule writes synchronously from the last read.
  checkpoint.onsuccess = () => {
    try {
      if (!info.result.length && names.every((key) => !reads[key].result.length)) return;
      if (info.result.length !== 1 || info.result[0].format !== "xado-cards-v9") {
        throw new Error("Unexpected local library format.");
      }
      const { format, ...details } = info.result[0];
      const library = upgradeSnapshot({
        format,
        info: details,
        notes: reads.notes.result,
        decks: reads.folders.result,
        states: reads.states.result,
        touches: reads.touches.result,
        comparisons: reads.comparisons.result,
      });
      validate(library);
      tx.objectStore("info").put({ ...library.info, format: library.format });
      for (const name of ["notes", "folders", "states"] as const) {
        const table = tx.objectStore(name);
        for (const row of library[name]) table.put(row);
      }
      const touches = tx.objectStore("touches");
      for (const row of library.touches) {
        if (row.source === "Review") touches.put(row);
      }
      const comparisons = tx.objectStore("comparisons");
      for (const row of library.comparisons) {
        if (row.originalRatings) comparisons.put(row);
      }
      const link: Link | null = checkpoint.result?.link ?? null;
      sync.put({
        id: "current",
        stamp: crypto.randomUUID(),
        link: link && { ...link, upgrade: true },
      });
    } catch {
      tx.abort();
    }
  };
}
