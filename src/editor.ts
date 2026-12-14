import { indexLibrary } from "./storage.ts";
import type { Deck, Index, Note, Schedule } from "./storage.ts";
import { modeFor, resolveParameter } from "./parameters.ts";
import { qualifiedRule } from "./rules.ts";
import type { Historical, Lockout } from "./rules.ts";

function homeId(index: Index, schedule: Schedule) {
  return index.tree.byId.has(schedule.odid) ? schedule.odid : schedule.did;
}

export function home(index: Index, note: Note) {
  return index.decks.get(homeId(index, note.schedules[0]))!;
}
export function parseAfter(value: string) {
  if (!value.trim()) return 0;
  const match = /^(\d{4}-\d\d-\d\d)(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/
    .exec(value.trim());
  if (
    !match || !Number.isFinite(Date.parse(match[1])) ||
    new Date(match[1]).toISOString().slice(0, 10) !== match[1]
  ) return NaN;
  return Date.parse(match[0].length === 10 ? match[0] + "T00:00:00" : match[0].replace(" ", "T"));
}
export interface Edit {
  title: string;
  notes: string;
  after: string;
  url: string;
  domain?: string;
  captureDate?: string;
  tags: string[];
  recurring: boolean;
  live?: boolean;
  deck: number;
  suspended: boolean;
}
function newId(index: Index) {
  let id = Date.now();
  while (
    index.data.info.retired?.some((p) => p.nid === id) || index.sources.has(id) ||
    index.decks.has(id)
  ) id++;
  return id;
}
function fresh(index: Index, id: number, did: number, title: string): Note {
  return {
    id,
    schedules: [{
      did,
      odid: 0,
      mod: Math.floor(Date.now() / 1000),
      queue: 0,
      template: "Xado",
      reviews: [],
    }],
    title,
    body: "",
    fields: { Title: title, Notes: "", ShowAfter: "", Url: "" },
    typeName: "Xado",
    tags: [],
    recurring: false,
    touches: [],
    ratings: Object.fromEntries(
      Object.keys(index.data.info.fields).map((f) => [f, { source: null, atExport: null }]),
    ),
  };
}
export function editCard(index: Index, nid: number | undefined, edit: Edit): Index {
  const { data } = index;
  const old = nid === undefined ? undefined : index.notes.get(nid);
  if (nid !== undefined && !old) throw new Error("Card no longer exists.");
  if (!edit.title.trim() || !index.tree.byId.has(edit.deck) || !index.decks.has(edit.deck)) {
    throw new Error("Choose a title and folder.");
  }
  if (!Number.isFinite(parseAfter(edit.after))) {
    throw new Error("Use a valid ISO date or date and time.");
  }
  if (edit.tags.some((t) => /^live$/i.test(t))) {
    throw new Error("Use the Live switch instead of the live tag.");
  }
  if (edit.tags.some((t) => /^(rep|rec|na::.*)$/i.test(t))) {
    throw new Error("Use folder settings and the Recurring switch for legacy flags.");
  }
  const note = old ?? fresh(index, newId(index), edit.deck, edit.title);
  const moved = old && home(index, old).id !== edit.deck;
  const suspensionChanged = edit.suspended !== (note.schedules[0].queue === -1);
  const changed = editNote(note, edit);
  changed.live = edit.live ?? note.live ?? false;
  changed.schedules = note.schedules.map((s) => ({
    ...s,
    ...(moved ? { did: edit.deck, odid: 0 } : {}),
    mod: Math.floor(Date.now() / 1000),
    ...(suspensionChanged ? { queue: edit.suspended ? -1 : 0 } : {}),
  }));
  const notes = old ? data.notes.map((n) => n.id === nid ? changed : n) : [...data.notes, changed];
  return indexLibrary({ ...data, info: { ...data.info, count: notes.length }, notes });
}
function editNote<T extends Note>(note: T, edit: Edit): T {
  const title = edit.title.trim();
  const fields: Record<string, string> = { ...note.fields, ShowAfter: edit.after.trim() };
  if (title !== note.title) fields.Title = title;
  if (edit.notes !== (note.body || note.fields.Notes || "")) fields.Notes = edit.notes;
  if (edit.domain !== undefined) fields.Domain = edit.domain.trim();
  if (edit.captureDate !== undefined) fields.CaptureDate = edit.captureDate;
  if (edit.url !== (note.fields.Url ?? "")) fields.Url = edit.url.trim();
  return {
    ...note,
    title,
    body: edit.notes,
    fields,
    tags: [...new Set(edit.tags.filter(Boolean))],
    recurring: edit.recurring,
  };
}
export function setLive(index: Index, nid: number, live: boolean) {
  const note = index.notes.get(nid);
  if (!note) throw new Error("Card no longer exists.");
  if (note.live === live) return index;
  const notes = index.data.notes.map((n) => n.id === nid ? { ...n, live } : n);
  return indexLibrary({ ...index.data, notes });
}

// Change just the saved preference. All recurring and inherited Priority
// are resolved separately and never overwrite the individual choice.
export function setRecurring(index: Index, target: Note | Deck, recurring: boolean) {
  if ("recurring" in target) {
    const notes = index.data.notes.map((n) => n.id === target.id ? { ...n, recurring } : n);
    return indexLibrary({ ...index.data, notes });
  }
  const { data } = ensureFolder(index, target);
  if (!modeFor(target, "Priority")) {
    throw new Error("Set Branch to Uniform or Recursive before changing Recurring.");
  }
  const decks = data.decks.map((d) =>
    d.id === target.id
      ? {
        ...d,
        metadata: { ...d.metadata!, recurring },
      }
      : d
  );
  return indexLibrary({ ...data, decks });
}

export function editFolder(index: Index, deck: Deck, edit: Edit) {
  if (deck.id === index.tree.root.id) throw new Error("Cannot edit the root.");
  if (!edit.title.trim() || !Number.isFinite(parseAfter(edit.after))) {
    throw new Error("Provide a title and a valid ShowAfter date.");
  }
  const m = deck.metadata;
  if (!m) throw new Error("No folder metadata.");
  if (edit.tags.some((t) => /^(rep|rec|rec::priority|allrec(?:::priority)?|na::.*)$/i.test(t))) {
    throw new Error("Use folder settings and the Recurring switch for legacy flags.");
  }
  const metadata = editNote(m, {
    ...edit,
    recurring: modeFor(deck, "Priority") ? edit.recurring : m.recurring,
    tags: [...edit.tags, ...m.tags.filter((t) => /^(rep|rec::priority)$/i.test(t))],
  });
  return indexLibrary({
    ...index.data,
    decks: index.data.decks.map((d) => d.id === deck.id ? { ...d, metadata } : d),
  });
}
export function addFolder(index: Index, parent: Deck, name: string) {
  name = name.trim();
  const full = parent.name + "::" + name;
  if (
    !name || name.includes("::") ||
    index.data.decks.some((d) => d.name.toLowerCase() === full.toLowerCase())
  ) throw new Error("Choose a unique folder name.");
  const id = newId(index);
  const note = fresh(index, id, id, name);
  const deck: Deck = {
    id,
    parentId: parent.id,
    name: full,
    metadata: { ...note, states: [] },
    parameters: {
      one: Object.fromEntries(
        Object.keys(index.data.info.fields).filter((f) => f !== "Priority").map((f) => [f, false]),
      ),
      branch: false,
      allRecurring: false,
      shareDecay: false,
    },
  };
  return indexLibrary({ ...index.data, decks: [...index.data.decks, deck] });
}
export function deleteCard(index: Index, nid: number) {
  const note = index.notes.get(nid);
  if (!note) throw new Error("Card no longer exists.");
  return removeItems(index, new Set(), new Map([[nid, home(index, note)]]));
}

export function planFolderDeletion(index: Index, id: number) {
  const target = index.tree.byId.get(id);
  if (!target) throw new Error("Folder no longer exists.");
  if (!target.parent) throw new Error("Cannot delete the root folder.");
  // Use the same hierarchy and filtered-card placement as Browse, regardless
  // of which rows are visible in the current search.
  const branch = [target];
  for (const folder of branch) branch.push(...folder.children);
  const decks = branch.map((folder) => index.decks.get(folder.id)!);
  const deckIds = new Set(decks.map((deck) => deck.id));
  const removed = new Map<number, Deck>();
  for (const folder of branch) {
    for (const note of folder.cards) {
      // A legacy note survives if another template belongs outside this branch.
      if (note.schedules.every((s) => deckIds.has(homeId(index, s)))) {
        removed.set(note.id, index.decks.get(folder.id)!);
      }
    }
  }
  const cardCount = removed.size;
  for (const deck of decks) if (deck.metadata) removed.set(deck.metadata.id, deck);
  const names = new Set(decks.map((deck) => deck.name));
  const settings = index.data.info.settings;
  return {
    cardCount,
    subfolderCount: decks.length - 1,
    presets: settings?.presets.filter((p) => p.bounds.some((b) => removed.has(b.nid)))
      .map((p) => p.label) ?? [],
    requirements:
      settings?.rules.filter((r) => qualifiedRule(index, r).decks.some((name) => names.has(name)))
        .map((r) => r.name) ?? [],
    apply: () => removeItems(index, deckIds, removed),
  };
}

function removeItems(
  index: Index,
  deckIds: Set<number>,
  removed: Map<number, Deck>,
) {
  const { data } = index;
  const info = data.info;
  const retired: Historical[] = [...info.retired ?? []];
  for (const [nid, deck] of removed) {
    for (const field of Object.keys(info.fields)) {
      const rating = resolveParameter(index, deck, field, index.notes.get(nid));
      const active = !rating.inherited && rating.tournament !== undefined;
      const fit = index.fits.get(field + "/" + nid)?.state;
      const recurring = field === "Priority" && info.fields[field].time_dependent !== false &&
        (active ? rating.sourceRecurring : fit?.freshness_independent === false);
      const shared = active
        ? (rating.shareDecay ? index.decks.get(rating.tournament!)!.name : "")
        : fit?.shared_freshness_tournament ?? "";
      retired.push({ field, nid, deck: deck.name, recurring, shared: recurring ? shared : "" });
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
    if (!note.schedules.some((s) => deckIds.has(s.did) || deckIds.has(s.odid))) return note;
    const schedules = note.schedules.filter((s) => !deckIds.has(homeId(index, s))).map((s) =>
      deckIds.has(s.did) || deckIds.has(s.odid) ? { ...s, did: homeId(index, s), odid: 0 } : s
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
        l.kind === "deck" ? !deckIds.has(l.id) : !removed.has(l.id)
      ),
    },
    states: data.states.filter((s) => !removed.has(s.nid)),
    decks: data.decks.filter((d) => !deckIds.has(d.id)).map((deck) => {
      if (!deck.metadata) return deck;
      const metadata = retain(deck.metadata);
      return metadata === deck.metadata ? deck : { ...deck, metadata };
    }),
  });
}
export function touch(index: Index, nid: number, at = Date.now()) {
  const note = index.notes.get(nid);
  if (!note || !Number.isSafeInteger(at) || at <= 0 || at > Date.now()) {
    throw new Error("Choose a valid touch time.");
  }
  const id = nid + "/" + at;
  if (index.touches.has(id)) throw new Error("This touch has already been recorded.");
  return indexLibrary({
    ...index.data,
    notes: index.data.notes.map((n) =>
      n.id !== nid ? n : { ...n, touches: [at, ...n.touches].sort((a, b) => b - a) }
    ),
    touches: [...index.data.touches, { id, nid, at, title: note.title, source: "Xado" }],
  });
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
export function duration(text: string) {
  const parts = /^(\d+(?:\.\d*)?|\.\d+)([mhdwny])$/.exec(text.trim());
  if (!parts) throw new Error("Enter a duration such as 30m, 2h, 1d or 1w.");
  const ms = Math.round(
    Number(parts[1]) *
      ({ m: 60, h: 3600, d: 86400, w: 604800, n: 2592000, y: 31536000 } as Record<string, number>)[
        parts[2]
      ] * 1000,
  );
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error("Use a positive duration.");
  return ms;
}

// Folders with no legacy representative acquire an identity when first edited.
export function ensureFolder(index: Index, deck: Deck) {
  if (deck.id === index.tree.root.id) throw new Error("Cannot edit the root.");
  if (deck.metadata) return index;
  const note = fresh(index, newId(index), deck.id, deck.name.split("::").at(-1)!);
  const metadata = { ...note, states: [] };
  return indexLibrary({
    ...index.data,
    decks: index.data.decks.map((d) => d.id === deck.id ? { ...d, metadata } : d),
  });
}
