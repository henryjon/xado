import type { Deck, Index, Note } from "./storage.ts";
import type { Folder } from "./tree.ts";

export type Branch = false | "one" | "recursive";
export interface Parameters {
  one: Record<string, boolean>;
  branch: Branch;
}

// Read the local setting, even if an ancestor supplies the displayed score.
// Original tags remain in the Anki snapshot for provenance and allrec behaviour.
export function initialParameters(deck: Deck, fields: string[], root: string): Parameters {
  const meta = deck.metadata;
  const enabled = (field: string) => {
    const rating = meta?.ratings[field];
    return deck.name !== root && !!rating && rating.source !== null && !rating.localNA;
  };
  const one = Object.fromEntries(
    fields.filter((f) => f !== "Priority").map((f) => [f, enabled(f)]),
  );
  const recursive = meta?.tags.some((tag) => /^(all)?rec::priority$/i.test(tag));
  const branch = !enabled("Priority") ? false : recursive ? "recursive" : "one";
  return { one, branch };
}

export function checkParameters(deck: Deck, fields: string[], root: string) {
  const p = deck.parameters;
  if (!p || !p.one || ![false, "one", "recursive"].includes(p.branch)) return false;
  if ((!fields.includes("Priority") || deck.name === root) && p.branch) return false;
  const others = fields.filter((f) => f !== "Priority");
  return Object.keys(p.one).length === others.length &&
    others.every((f) => typeof p.one[f] === "boolean" && (deck.name !== root || !p.one[f]));
}

export function modeFor(deck: Deck, field: string): Branch {
  const settings = deck.parameters!;
  if (field === "Priority") return settings.branch;
  return settings.one[field] ? "one" : false;
}

// Port of tournaments.py's tournament_decks. A One ancestor takes precedence
// throughout its subtree without changing any nested folder's own settings.
export function parameterLayout(root: Folder, decks: Map<number, Deck>, field: string) {
  const tournamentForDeck = new Map<number, number>([[root.id, root.id]]);
  const tournamentForFolder = new Map<number, number>();
  const inheritedFrom = new Map<number, number>();
  const sharedFreshness = new Set<number>();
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
        if (deck.metadata?.tags.some((t) => t.toLowerCase() === "allrec::priority")) {
          sharedFreshness.add(id);
        }
      }
    }
  }
  return { tournamentForDeck, tournamentForFolder, inheritedFrom, sharedFreshness };
}

export function startsPriorityTournament(index: Index, deckId: number) {
  return index.layouts.get("Priority")?.tournamentForDeck.get(deckId) === deckId;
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
  const fit = source && index.fits.get(field + "/" + source.id);
  return {
    source,
    fit,
    tournament,
    owner,
    inherited: !!owner && !folderEntry,
    localNA: !cardNote && !!owner && !modeFor(deck, field),
  };
}
