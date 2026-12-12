import type { Deck, Fit, Index, Note } from "./storage.ts";
import type { Folder } from "./tree.ts";

export type Branch = false | "one" | "recursive";
export interface Parameters {
  one: Record<string, boolean>;
  branch: Branch;
  allRecurring: boolean;
  shareDecay: boolean;
}

export function isAllRec(tag: string) {
  return /^allrec(?:::priority)?$/i.test(tag);
}

// Read the local setting, even if an ancestor supplies the displayed score.
// v5 already contains user edits, so keep its Branch and One choices.
export function initialParameters(
  deck: Deck,
  fields: string[],
  root: string,
  keepSettings = false,
): Parameters {
  const meta = deck.metadata;
  const allrec = !!meta?.tags.some(isAllRec);
  const flags = { allRecurring: allrec, shareDecay: allrec };
  if (keepSettings) return { ...deck.parameters!, ...flags };
  const enabled = (field: string) => {
    const rating = meta?.ratings[field];
    return deck.name !== root && !!rating && rating.source !== null && !rating.localNA;
  };
  const one = Object.fromEntries(
    fields.filter((f) => f !== "Priority").map((f) => [f, enabled(f)]),
  );
  const recursive = allrec || meta?.tags.some((tag) => /^rec::priority$/i.test(tag));
  const branch = !enabled("Priority") ? false : recursive ? "recursive" : "one";
  return { one, branch, ...flags };
}

export function checkParameters(deck: Deck, fields: string[], root: string, legacy = false) {
  const p = deck.parameters;
  if (!p || !p.one || ![false, "one", "recursive"].includes(p.branch)) return false;
  if ((!fields.includes("Priority") || deck.name === root) && p.branch) return false;
  if (!legacy && (typeof p.allRecurring !== "boolean" || typeof p.shareDecay !== "boolean")) {
    return false;
  }
  const others = fields.filter((f) => f !== "Priority");
  return Object.keys(p.one).length === others.length &&
    others.every((f) => typeof p.one[f] === "boolean" && (deck.name !== root || !p.one[f]));
}

export function modeFor(deck: Deck, field: string): Branch {
  const settings = deck.parameters!;
  if (field === "Priority") return settings.branch;
  return settings.one[field] ? "one" : false;
}

// Port of tournaments.py's tournament_decks. A sharing ancestor takes precedence
// throughout its subtree without changing any nested folder's own settings.
export function parameterLayout(root: Folder, decks: Map<number, Deck>, field: string) {
  const tournamentForDeck = new Map<number, number>([[root.id, root.id]]);
  const tournamentForFolder = new Map<number, number>();
  const inheritedFrom = new Map<number, number>();
  const sharedFreshness = new Set<number>();
  const allRecurring = new Set<number>();
  const order = [root];
  for (const parent of order) {
    const owner = inheritedFrom.get(parent.id);
    for (const child of parent.children) {
      order.push(child);
      const id = child.id;
      if (owner !== undefined) {
        inheritedFrom.set(id, owner);
        continue;
      }
      const tournament = tournamentForDeck.get(parent.id)!;
      const deck = decks.get(id)!;
      const mode = modeFor(deck, field);
      if (mode === false) {
        tournamentForDeck.set(id, tournament);
        continue;
      }
      tournamentForFolder.set(id, tournament);
      if (mode === "one") {
        inheritedFrom.set(id, id);
      } else {
        tournamentForDeck.set(id, id);
        if (deck.parameters!.shareDecay) sharedFreshness.add(id);
        if (deck.parameters!.allRecurring) allRecurring.add(id);
      }
    }
  }
  return { tournamentForDeck, tournamentForFolder, inheritedFrom, sharedFreshness, allRecurring };
}

export function startsPriorityTournament(index: Index, deckId: number) {
  return index.layouts.get("Priority")?.tournamentForDeck.get(deckId) === deckId;
}

// The Python model uses one total weight per participant plus a common
// zero-sum shape. Reuse the original fit when it already has that shape.
// For newly grouped curves, pool the offsets, limiting their magnitude so
// no participant gets a negative weight. No change to the saved fits.
export function decayShapes(
  layout: ReturnType<typeof parameterLayout> | undefined,
  tree: { byId: Map<number, Folder> },
  notes: Map<number, Note>,
  decks: Map<number, Deck>,
  fits: Map<string, Fit>,
) {
  const shapes = new Map<number, number[]>();
  if (!layout?.sharedFreshness.size) return shapes;
  const groups = new Map<number, Map<number, number[]>>();
  function add(tournament: number | undefined, note?: Note) {
    if (
      !note || tournament === undefined || !layout?.sharedFreshness.has(tournament) ||
      !(note.recurring || layout.allRecurring.has(tournament))
    ) return;
    const state = fits.get("Priority/" + note.id)?.state;
    if (!state || state.freshness_independent) return;
    const group = groups.get(tournament) ?? new Map<number, number[]>();
    group.set(note.id, state.decay_weights_mean!);
    groups.set(tournament, group);
  }
  for (const [id, tournament] of layout.tournamentForFolder) {
    add(tournament, decks.get(id)?.metadata);
  }
  for (const [id, tournament] of layout.tournamentForDeck) {
    if (!layout.sharedFreshness.has(tournament)) continue;
    for (const card of tree.byId.get(id)!.cards) add(tournament, notes.get(card.nid));
  }
  for (const [tournament, group] of groups) {
    const shape = [0, 0, 0, 0, 0];
    let smallest = Infinity;
    for (const weights of group.values()) {
      const mean = average(weights);
      smallest = Math.min(smallest, mean);
      weights.forEach((w, i) => shape[i] += (w - mean) / group.size);
    }
    const depth = -Math.min(...shape);
    const scale = depth > smallest && depth > 0 ? Math.max(0, smallest) / depth : 1;
    shapes.set(tournament, shape.map((x) => x * scale));
  }
  return shapes;
}

function average(weights: number[]) {
  return weights.reduce((sum, w) => sum + w, 0) / weights.length;
}

function priorityFit(fit: Fit, recurring: boolean, shape?: number[]): Fit | undefined {
  const state = fit.state;
  if (!recurring) {
    return state.freshness_independent ? fit : {
      ...fit,
      state: {
        ...state,
        freshness_independent: true,
        decay_weights_mean: undefined,
        decay_timescales_days: undefined,
      },
    };
  }
  // A historical constant has no fitted decay amplitude.
  if (state.freshness_independent) return undefined;
  if (!shape) return fit;
  const weights = state.decay_weights_mean!;
  const mean = average(weights);
  const shared = shape.map((x) => x + mean);
  if (shared.every((w, i) => Math.abs(w - weights[i]) < 1e-10)) return fit;
  return { ...fit, state: { ...state, decay_weights_mean: shared } };
}

// Keep export-time ratings intact. Resolve the live source from the current
// tournament layout, including folders without an original fitted parameter.
export function resolveParameter(index: Index, deck: Deck, field: string, cardNote?: Note) {
  const layout = index.layouts.get(field)!;
  const folderEntry = !cardNote && layout.tournamentForFolder.has(deck.id);
  const ownerId = folderEntry ? deck.id : layout.inheritedFrom.get(deck.id);
  const owner = ownerId === undefined ? undefined : index.decks.get(ownerId);
  const source = owner ? owner.metadata : cardNote;
  const tournament = owner
    ? layout.tournamentForFolder.get(owner.id)
    : cardNote
    ? layout.tournamentForDeck.get(deck.id)
    : undefined;
  const original = source && index.fits.get(field + "/" + source.id);
  const allRecurring = tournament !== undefined && layout.allRecurring.has(tournament);
  const recurring = allRecurring || !!source?.recurring;
  const shareDecay = recurring && tournament !== undefined &&
    layout.sharedFreshness.has(tournament);
  const fit = original && field === "Priority"
    ? priorityFit(original, recurring, shareDecay ? index.decayShapes.get(tournament) : undefined)
    : original;
  return {
    source,
    fit,
    tournament,
    recurring,
    allRecurring,
    shareDecay,
    owner,
    inherited: !!owner && !folderEntry,
    localNA: !cardNote && !!owner && !modeFor(deck, field),
  };
}
