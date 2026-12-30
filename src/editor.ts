import { itemScore } from "./contract.ts";
import { indexLibrary } from "./storage.ts";
import { itemTouchTimes, needsClaim, validBounty } from "./history.ts";
import type { Touch } from "./history.ts";
import type { Folder, Index, Note, Schedule } from "./storage.ts";
import {
  itemRecurrence,
  mintOwner,
  modeFor,
  recurrenceAt,
  resolveParameter,
} from "./parameters.ts";
import type { Mint } from "./parameters.ts";
import { folderLocation, relocateFolder, withFolderTitle } from "./folders.ts";
import type { FolderLocation } from "./folders.ts";
import {
  folderBranch,
  folderName,
  folderTitleMode,
  itemNotes,
  itemTitle,
  urlField,
} from "./tree.ts";
import { qualifiedRule } from "./rules.ts";
import type { Historical, Lockout } from "./rules.ts";

function homeId(index: Index, schedule: Schedule) {
  return index.tree.byId.has(schedule.originalFolderId)
    ? schedule.originalFolderId
    : schedule.folderId;
}

export function home(index: Index, note: Note) {
  return index.folders.get(homeId(index, note.schedules[0]))!;
}
interface Details {
  mint?: Mint;
  notes: string;
  url: string;
  domain?: string;
  tags: string[];
  recurring: boolean;
}
export interface CardEdit extends Details {
  title: string;
  maction?: string;
  captureDate?: string;
  live?: boolean;
  folder: number;
}
export interface FolderEdit extends Details, FolderLocation {
  itemTitle?: string;
}
function newId(index: Index) {
  let id = Date.now();
  while (
    index.data.info.retired?.some((p) => p.nid === id) || index.sources.has(id) ||
    index.folders.has(id)
  ) id++;
  return id;
}
function fresh(index: Index, id: number, folderId: number, title: string): Note {
  return {
    id,
    schedules: [{
      folderId,
      originalFolderId: 0,
      mod: Math.floor(Date.now() / 1000),
      template: "Xado",
      reviews: [],
    }],
    title,
    body: "",
    fields: { Title: title, Notes: "", Url: "" },
    live: false,
    mint: 0,
    tags: [],
    recurring: false,
    touches: [],
    ratings: Object.fromEntries(
      Object.keys(index.data.info.fields).map((f) => [f, { source: null, atExport: null }]),
    ),
  };
}
// A move changes every schedule together and clears any filtered location.
function editedSchedules(note: Note, destination?: number, mod = Math.floor(Date.now() / 1000)) {
  return note.schedules.map((s) => ({
    ...s,
    ...(destination === undefined ? {} : { folderId: destination, originalFolderId: 0 }),
    mod,
  }));
}

// Validate the whole selection and rebuild the library only once, even for
// cards selected across different folders. Unmoved cards keep their metadata.
export function moveCards(index: Index, ids: ReadonlySet<number>, destination: number) {
  if (!index.tree.byId.has(destination) || !index.folders.has(destination)) {
    throw new Error("Choose a folder in this library.");
  }
  const moved = new Map<number, Note>();
  const mod = Math.floor(Date.now() / 1000);
  for (const id of ids) {
    const note = index.notes.get(id);
    if (!note) throw new Error("A selected card no longer exists.");
    if (home(index, note).id === destination) continue;
    moved.set(id, { ...note, schedules: editedSchedules(note, destination, mod) });
  }
  if (!moved.size) return index;
  const notes = index.data.notes.map((n) => moved.get(n.id) ?? n);
  return indexLibrary({ ...index.data, notes });
}

// A new card needs a complete form. Edits can supply just the changed fields.
export function editCard(index: Index, nid: number | undefined, edit: CardEdit): Index;
export function editCard(index: Index, nid: number, edit: Partial<CardEdit>): Index;
export function editCard(index: Index, nid: number | undefined, edit: Partial<CardEdit>): Index {
  const { data } = index;
  const old = nid === undefined ? undefined : index.notes.get(nid);
  if (nid !== undefined && !old) throw new Error("Card no longer exists.");
  const title = edit.title?.trim() ?? old?.title;
  const previous = old && home(index, old).id;
  const folder = edit.folder ?? previous;
  if (
    title === undefined || (edit.title !== undefined && !title) ||
    folder === undefined || !index.tree.byId.has(folder) || !index.folders.has(folder)
  ) {
    throw new Error("Choose a title and folder.");
  }
  if (edit.tags?.some((t) => /^live$/i.test(t))) {
    throw new Error("Use the Live switch instead of the live tag.");
  }
  const note = old ?? fresh(index, newId(index), folder, title);
  const moved = old && previous !== folder;
  const changed = editNote(note, title, edit);
  if (edit.mint !== undefined && mintOwner(index, index.folders.get(folder)!)) {
    throw new Error("Mint is inherited. Edit it on the sharing folder.");
  }
  if (recurrenceAt(index, folder, note.recurring).forcedBy !== undefined) {
    changed.recurring = note.recurring;
  }
  if (edit.captureDate !== undefined) changed.fields.CaptureDate = edit.captureDate;
  if (!old || edit.maction !== undefined) changed.fields.Maction = edit.maction ?? "";
  changed.live = edit.live ?? note.live ?? false;
  changed.schedules = editedSchedules(note, moved ? folder : undefined);
  const notes = old ? data.notes.map((n) => n.id === nid ? changed : n) : [...data.notes, changed];
  return indexLibrary({ ...data, info: { ...data.info, count: notes.length }, notes });
}
function editNote<T extends Note>(note: T, title: string, edit: Partial<Details>): T {
  const fields = { ...note.fields };
  if (title !== note.title) fields.Title = title;
  if (edit.notes !== undefined && edit.notes !== itemNotes(note)) fields.Notes = edit.notes;
  if (edit.domain !== undefined) fields.Domain = edit.domain.trim();
  if (edit.url !== undefined) {
    const key = urlField(note);
    if (edit.url !== (note.fields[key] ?? "")) fields[key] = edit.url.trim();
  }
  return {
    ...note,
    title,
    mint: edit.mint === undefined ? note.mint : edit.mint,
    ...(edit.notes === undefined ? {} : { body: edit.notes }),
    fields,
    tags: edit.tags ? [...new Set(edit.tags.filter(Boolean))] : note.tags,
    recurring: edit.recurring ?? note.recurring,
  };
}
export function setLive(index: Index, nid: number, live: boolean) {
  const note = index.notes.get(nid);
  if (!note) throw new Error("Card no longer exists.");
  if (note.live === live) return index;
  const notes = index.data.notes.map((n) => n.id === nid ? { ...n, live } : n);
  return indexLibrary({ ...index.data, notes });
}

export function setFolderMint(index: Index, id: number, mint: Mint) {
  const folder = index.folders.get(id);
  if (!folder || mintOwner(index, folder)?.id !== id) {
    throw new Error("Only the folder sharing Mint can set its duration.");
  }
  const metadata = folder.metadata ?? newFolderMetadata(index, folder);
  const folders = index.data.folders.map((f) =>
    f.id === id ? { ...f, metadata: { ...metadata, mint } } : f
  );
  return indexLibrary({ ...index.data, folders });
}

// Change just the saved preference. All recurring and inherited Priority
// are resolved separately and never overwrite the individual choice.
export function setRecurring(index: Index, target: Note | Folder, recurring: boolean) {
  const state = "recurring" in target
    ? itemRecurrence(index, home(index, target), target)
    : itemRecurrence(index, target);
  if (state.forcedBy !== undefined) throw new Error("Recurring is inherited from All recurring.");
  if ("recurring" in target) {
    const notes = index.data.notes.map((n) => n.id === target.id ? { ...n, recurring } : n);
    return indexLibrary({ ...index.data, notes });
  }
  const { data } = ensureFolder(index, target);
  if (!state.available) {
    throw new Error(
      "Only folders with their own Uniform or Recursive Branch can change Recurring.",
    );
  }
  const folders = data.folders.map((d) =>
    d.id === target.id
      ? {
        ...d,
        metadata: { ...d.metadata!, recurring },
      }
      : d
  );
  return indexLibrary({ ...data, folders });
}

export function editFolder(index: Index, folder: Folder, edit: FolderEdit) {
  const data = relocateFolder(index, folder.id, edit);
  const current = index.folders.get(folder.id)!;
  const updated = data.folders.find((f) => f.id === folder.id)!;
  if (
    edit.mint !== undefined && (!updated.parameters.oneMint ||
      mintOwner(index, index.folders.get(edit.parentId)!))
  ) {
    throw new Error("Only the folder sharing Mint can set its duration.");
  }
  const m = updated.metadata ?? newFolderMetadata(index, updated);
  const title = edit.itemTitle?.trim();
  const mode = title === undefined ? folderTitleMode(index, current) : title ? "custom" : "name";
  const state = recurrenceAt(index, edit.parentId, m.recurring, current);
  const details = editNote(m, m.title, {
    ...edit,
    recurring: state.available && state.forcedBy === undefined ? edit.recurring : m.recurring,
  });
  const metadata = withFolderTitle(updated, details, mode, title);
  return indexLibrary({
    ...data,
    folders: data.folders.map((d) => d.id === folder.id ? { ...d, metadata } : d),
  });
}
export function addFolder(index: Index, parent: Folder, input: string, title = "") {
  const { parentId, name, path } = folderLocation(index, { parentId: parent.id, name: input });
  const id = newId(index);
  const custom = title.trim();
  const note = fresh(index, id, id, custom || name);
  const folder: Folder = {
    id,
    parentId,
    name: path,
    metadata: { ...note, states: [], titleMode: custom ? "custom" : "name" },
    parameters: {
      one: Object.fromEntries(
        Object.keys(index.data.info.fields).filter((f) => f !== "Priority").map((f) => [f, false]),
      ),
      branch: false,
      allRecurring: false,
      shareDecay: false,
      oneGap: false,
    },
  };
  return indexLibrary({ ...index.data, folders: [...index.data.folders, folder] });
}
export function deleteCard(index: Index, nid: number) {
  const note = index.notes.get(nid);
  if (!note) throw new Error("Card no longer exists.");
  return removeItems(index, new Set(), new Map([[nid, home(index, note)]]));
}

export function planFolderDeletion(index: Index, id: number) {
  const { nodes: branch, ids: folderIds } = folderBranch(index, id);
  const folders = branch.map((folder) => index.folders.get(folder.id)!);
  const removed = new Map<number, Folder>();
  for (const folder of branch) {
    for (const note of folder.cards) {
      // Keep cards with another schedule outside this branch.
      if (note.schedules.every((s) => folderIds.has(homeId(index, s)))) {
        removed.set(note.id, index.folders.get(folder.id)!);
      }
    }
  }
  const cardCount = removed.size;
  for (const folder of folders) if (folder.metadata) removed.set(folder.metadata.id, folder);
  const names = new Set(folders.map((folder) => folder.name));
  const settings = index.data.info.settings;
  return {
    cardCount,
    subfolderCount: folders.length - 1,
    presets: settings?.presets.filter((p) => p.bounds.some((b) => "nid" in b && removed.has(b.nid)))
      .map((p) => p.label) ?? [],
    requirements:
      settings?.rules.filter((r) => qualifiedRule(index, r).folders.some((name) => names.has(name)))
        .map((r) => r.name) ?? [],
    apply: () => removeItems(index, folderIds, removed),
  };
}

function removeItems(
  index: Index,
  folderIds: Set<number>,
  removed: Map<number, Folder>,
) {
  const { data } = index;
  const info = data.info;
  const retired: Historical[] = [...info.retired ?? []];
  for (const [nid, folder] of removed) {
    for (const field of Object.keys(info.fields)) {
      const rating = resolveParameter(index, folder, field, index.notes.get(nid));
      const active = !rating.inherited && rating.tournament !== undefined;
      const fit = index.fits.get(field + "/" + nid)?.state;
      const recurring = field === "Priority" && info.fields[field].time_dependent !== false &&
        (active ? rating.sourceRecurring : fit?.freshness_independent === false);
      const shared = active
        ? rating.decayGroup?.name ?? ""
        : fit?.shared_freshness_tournament ?? "";
      retired.push({ field, nid, folder: folder.name, recurring, shared: recurring ? shared : "" });
    }
  }
  const detach = <T extends Note>(note: T): T => {
    let ratings = note.ratings;
    for (const [field, rating] of Object.entries(note.ratings)) {
      if (rating.source === null || !removed.has(rating.source)) continue;
      if (ratings === note.ratings) ratings = { ...ratings };
      ratings[field] = { source: null, atExport: null };
    }
    return ratings === note.ratings ? note : { ...note, ratings };
  };
  // Keep surviving templates and restore filtered placements to their home.
  const retain = <T extends Note>(original: T): T => {
    const note = detach(original);
    if (
      !note.schedules.some((s) => folderIds.has(s.folderId) || folderIds.has(s.originalFolderId))
    ) return note;
    const schedules = note.schedules.filter((s) => !folderIds.has(homeId(index, s))).map((s) =>
      folderIds.has(s.folderId) || folderIds.has(s.originalFolderId)
        ? { ...s, folderId: homeId(index, s), originalFolderId: 0 }
        : s
    );
    return { ...note, schedules };
  };
  const notes = data.notes.filter((n) => !removed.has(n.id)).map(retain);
  return indexLibrary({
    ...data,
    notes,
    info: {
      ...info,
      count: notes.length,
      retired,
      lockouts: info.lockouts?.filter((l) =>
        l.kind === "folder" ? !folderIds.has(l.id) : !removed.has(l.id)
      ),
    },
    states: data.states.filter((s) => !removed.has(s.nid)),
    folders: data.folders.filter((d) => !folderIds.has(d.id)).map((folder) => {
      if (!folder.metadata) return folder;
      const metadata = retain(folder.metadata);
      return metadata === folder.metadata ? folder : { ...folder, metadata };
    }),
  });
}

function checkTouchTime(index: Index, note: Note, at: number, now: number) {
  if (!Number.isSafeInteger(at) || at <= 0 || at > now) {
    throw new Error("Choose a valid touch time in the past.");
  }
  if (index.touches.has(note.id + "/" + at) || note.touches.includes(at)) {
    throw new Error("This touch has already been recorded.");
  }
}

// Touches belong to note IDs. A folder's metadata ID can differ from its
// folder ID, and the folder ID may even be the ID of an unrelated card.
function touchSource(index: Index, nid: number) {
  const note = index.sources.get(nid);
  if (!note) throw new Error("This item no longer exists.");
  if (index.folderSources.get(nid)?.id === index.tree.root.id) {
    throw new Error("Cannot touch the root.");
  }
  return note;
}

export function canTouchFolder(index: Index, folder: Folder) {
  return !!modeFor(index, folder, "Priority");
}

export type TouchTarget = number | Folder;

export function touchTarget(index: Index, target: TouchTarget) {
  const folder = typeof target === "number"
    ? index.folderSources.get(target)
    : index.folders.get(target.id);
  if (folder) {
    if (!canTouchFolder(index, folder)) {
      throw new Error("Only folders with an active Uniform or Recursive branch can be touched.");
    }
    // A folder may predate its first edit. Commit this metadata only on save.
    const ready = ensureFolder(index, folder);
    return { index: ready, note: ready.folders.get(folder.id)!.metadata! };
  }
  if (typeof target !== "number") throw new Error("This folder no longer exists.");
  return { index, note: touchSource(index, target) };
}

// Priority reads the newest time from the item, while Statistics reads the log.
// Commit both together, including when a timestamp changes the log's primary key.
function saveTouches(index: Index, note: Note, times: number[], touches: Touch[]) {
  const { data } = index;
  const owner = index.folderSources.get(note.id);
  times.sort((a, b) => b - a);
  if (owner) {
    const folders = data.folders.map((folder) =>
      folder === owner ? { ...folder, metadata: { ...owner.metadata!, touches: times } } : folder
    );
    return indexLibrary({ ...data, folders, touches });
  }
  const notes = data.notes.map((n) => n.id === note.id ? { ...note, touches: times } : n);
  return indexLibrary({ ...data, notes, touches });
}

export type Claim = { bounty: number; note?: string } | { noBounty: true; note?: string };

function claimed(event: Touch, claim: Claim, now: number): Touch {
  const claimNote = claim.note?.trim();
  const saved = { ...event, claimedAt: now, ...(claimNote ? { claimNote } : {}) };
  if ("noBounty" in claim) {
    // Unscored is distinct from a recorded 0% bounty and from a pending touch.
    delete saved.score;
    delete saved.bounty;
  } else {
    if (!validBounty(claim.bounty)) throw new Error("Enter a bounty between 0 and 1.");
    saved.bounty = claim.bounty;
  }
  return saved;
}

export function claimTouch(index: Index, id: string, claim: Claim) {
  const event = index.touches.get(id);
  if (!event) throw new Error("This touch no longer exists.");
  if (!needsClaim(event)) throw new Error("This touch is not waiting for a claim.");
  const updated = claimed(event, claim, Date.now());
  return indexLibrary({
    ...index.data,
    touches: index.data.touches.map((t) => t === event ? updated : t),
  });
}

export function touch(index: Index, target: TouchTarget, touchNote?: string) {
  return recordTouch(index, target, { touchNote });
}

export function touchAndClaim(index: Index, target: TouchTarget, claim: Claim, at?: number) {
  return recordTouch(index, target, { claim, at });
}

function recordTouch(
  from: Index,
  target: TouchTarget,
  { touchNote, claim, at: enteredTime }: { touchNote?: string; claim?: Claim; at?: number },
) {
  const now = Date.now();
  const at = enteredTime ?? now;
  const { index, note } = touchTarget(from, target);
  const nid = note.id;
  checkTouchTime(index, note, at, now);
  const id = nid + "/" + at;
  const event: Touch = { id, nid, at, title: itemTitle(index, note), source: "Xado" };
  if (!claim || "bounty" in claim) {
    // Score the current library before the touch changes any recurring Priority.
    event.score = itemScore(index, note, now);
    event.bounty = null;
  }
  const text = touchNote?.trim();
  if (text) event.note = text;
  return saveTouches(index, { ...note, live: false }, [at, ...note.touches], [
    ...index.data.touches,
    claim ? claimed(event, claim, now) : event,
  ]);
}

export function changeTouch(
  index: Index,
  { nid, at }: Pick<Touch, "nid" | "at">,
  change: { at: number } | { delete: true },
) {
  const note = touchSource(index, nid);
  const times = itemTouchTimes(index, nid);
  const position = times.indexOf(at);
  if (position === -1) throw new Error("This touch no longer exists.");

  // Some older times exist only on the card. Do not invent log entries for them.
  const event = index.touches.get(nid + "/" + at);
  let log = index.data.touches;
  if ("delete" in change) {
    times.splice(position, 1);
    if (event) log = log.filter((t) => t !== event);
  } else {
    if (change.at === at) return index;
    checkTouchTime(index, note, change.at, Date.now());
    times[position] = change.at;
    if (event) {
      const moved = { ...event, at: change.at, id: nid + "/" + change.at };
      log = log.map((t) => t === event ? moved : t);
    }
  }
  return saveTouches(index, note, times, log);
}

export function lock(index: Index, entry: Lockout) {
  const info = {
    ...index.data.info,
    lockouts: (index.data.info.lockouts ?? []).filter((l) =>
      l.until > Date.now() && (entry.kind !== l.kind || entry.id !== l.id)
    ),
  };
  if (entry.until > Date.now()) info.lockouts.push(entry);
  return indexLibrary({ ...index.data, info });
}

const durationSeconds: Record<string, number> = {
  S: 1,
  M: 60,
  h: 3600,
  d: 86400,
  w: 7 * 86400,
  m: 30 * 86400,
  y: 365 * 86400,
};

export function duration(text: string) {
  const parts = /^(\d+(?:\.\d*)?|\.\d+)([a-zA-Z])$/.exec(text.trim());
  if (!parts || !durationSeconds[parts[2]]) {
    throw new Error("Enter a duration such as 30S, 15M, 2h, 1d, 1w, 2m or 1y.");
  }
  const ms = Math.round(Number(parts[1]) * durationSeconds[parts[2]] * 1000);
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error("Use a positive duration.");
  return ms;
}

function newFolderMetadata(index: Index, folder: Folder) {
  const note = fresh(index, newId(index), folder.id, folderName(folder));
  return { ...note, states: [], titleMode: "name" as const };
}

// Create folder metadata on the first edit.
export function ensureFolder(index: Index, folder: Folder) {
  if (folder.id === index.tree.root.id) throw new Error("Cannot edit the root.");
  if (folder.metadata) return index;
  const metadata = newFolderMetadata(index, folder);
  return indexLibrary({
    ...index.data,
    folders: index.data.folders.map((d) => d.id === folder.id ? { ...d, metadata } : d),
  });
}
