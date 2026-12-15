import type { Fit, Folder, Index, Note } from "./storage.ts";
import type { FolderNode } from "./tree.ts";

export type Branch = false | "one" | "recursive";
export interface Parameters {
  one: Record<string, boolean>;
  branch: Branch;
  allRecurring: boolean;
  shareDecay: boolean;
}

export function checkParameters(folder: Folder, fields: string[], root: string) {
  const p = folder.parameters;
  if (!p || !p.one || ![false, "one", "recursive"].includes(p.branch)) return false;
  if ((!fields.includes("Priority") || folder.name === root) && p.branch) return false;
  if (typeof p.allRecurring !== "boolean" || typeof p.shareDecay !== "boolean") {
    return false;
  }
  const others = fields.filter((f) => f !== "Priority");
  return Object.keys(p.one).length === others.length &&
    others.every((f) => typeof p.one[f] === "boolean" && (folder.name !== root || !p.one[f]));
}

// Only layout construction reads saved preferences. A sharing ancestor makes
// the child's preference inapplicable until the hierarchy changes again.
function savedMode(folder: Folder, field: string): Branch {
  const settings = folder.parameters;
  if (field === "Priority") return settings.branch;
  return settings.one[field] ? "one" : false;
}

export function modeFor(index: Index, folder: Folder, field: string): Branch | null {
  const layout = index.layouts.get(field);
  if (layout?.tournamentForFolder.has(folder.id)) {
    return layout.tournamentForCards.get(folder.id) === folder.id ? "recursive" : "one";
  }
  return layout?.inheritedFrom.has(folder.id) ? null : false;
}

// A sharing ancestor takes precedence without changing nested folder settings.
export function parameterLayout(root: FolderNode, folders: Map<number, Folder>, field: string) {
  const tournamentForCards = new Map<number, number>([[root.id, root.id]]);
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
      const tournament = tournamentForCards.get(parent.id)!;
      const folder = folders.get(id)!;
      const mode = savedMode(folder, field);
      if (mode === false) {
        tournamentForCards.set(id, tournament);
        continue;
      }
      tournamentForFolder.set(id, tournament);
      if (mode === "one") {
        inheritedFrom.set(id, id);
      } else {
        tournamentForCards.set(id, id);
        if (folder.parameters.shareDecay) sharedFreshness.add(id);
        if (folder.parameters.allRecurring) allRecurring.add(id);
      }
    }
  }
  return { tournamentForCards, tournamentForFolder, inheritedFrom, sharedFreshness, allRecurring };
}

export function startsPriorityTournament(index: Index, folderId: number) {
  return index.layouts.get("Priority")?.tournamentForCards.get(folderId) === folderId;
}

function recurrence(
  layout: ReturnType<typeof parameterLayout> | undefined,
  tournament: number | undefined,
  note?: Note,
) {
  const forced = tournament !== undefined && !!layout?.allRecurring.has(tournament);
  return { forced, recurring: forced || !!note?.recurring };
}

// Only direct participants can be forced by All recurring. A Uniform folder
// enters its parent tournament, while its descendants keep their own switches.
export function itemRecurrence(index: Index, folder: Folder, cardNote?: Note) {
  const layout = index.layouts.get("Priority");
  const tournament = cardNote
    ? layout?.tournamentForCards.get(folder.id)
    : layout?.tournamentForFolder.get(folder.id);
  const item = cardNote ?? (tournament !== undefined ? folder.metadata : undefined);
  const { forced, recurring } = recurrence(layout, tournament, item);
  return {
    recurring,
    forced,
    affectsPriority: tournament !== undefined && !forced,
    inheritedFrom: tournament === undefined ? layout?.inheritedFrom.get(folder.id) : undefined,
  };
}

// The model uses one total weight per participant plus a common
// zero-sum shape. Reuse the original fit when it already has that shape.
// For newly grouped curves, pool the offsets, limiting their magnitude so
// no participant gets a negative weight. No change to the saved fits.
export function decayShapes(
  layout: ReturnType<typeof parameterLayout> | undefined,
  tree: { byId: Map<number, FolderNode> },
  folders: Map<number, Folder>,
  fits: Map<string, Fit>,
) {
  const shapes = new Map<number, number[]>();
  if (!layout?.sharedFreshness.size) return shapes;
  const groups = new Map<number, Map<number, number[]>>();
  function add(tournament: number | undefined, note?: Note) {
    if (
      !note || tournament === undefined || !layout?.sharedFreshness.has(tournament) ||
      !recurrence(layout, tournament, note).recurring
    ) return;
    const state = fits.get("Priority/" + note.id)?.state;
    if (!state || state.freshness_independent) return;
    const group = groups.get(tournament) ?? new Map<number, number[]>();
    group.set(note.id, state.decay_weights_mean!);
    groups.set(tournament, group);
  }
  for (const [id, tournament] of layout.tournamentForFolder) {
    add(tournament, folders.get(id)?.metadata);
  }
  for (const [id, tournament] of layout.tournamentForCards) {
    if (!layout.sharedFreshness.has(tournament)) continue;
    for (const note of tree.byId.get(id)!.cards) add(tournament, note);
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
export function resolveParameter(index: Index, folder: Folder, field: string, cardNote?: Note) {
  const layout = index.layouts.get(field)!;
  const folderEntry = !cardNote && layout.tournamentForFolder.has(folder.id);
  const ownerId = folderEntry ? folder.id : layout.inheritedFrom.get(folder.id);
  const owner = ownerId === undefined ? undefined : index.folders.get(ownerId);
  const source = owner ? owner.metadata : cardNote;
  const tournament = owner
    ? layout.tournamentForFolder.get(owner.id)
    : cardNote
    ? layout.tournamentForCards.get(folder.id)
    : undefined;
  const original = source && index.fits.get(field + "/" + source.id);
  // Decay belongs to the source of the score, which may be a different item.
  const sourceRecurring = field === "Priority" && recurrence(layout, tournament, source).recurring;
  const shareDecay = sourceRecurring && tournament !== undefined &&
    layout.sharedFreshness.has(tournament);
  const fit = original && field === "Priority"
    ? priorityFit(
      original,
      sourceRecurring,
      shareDecay ? index.decayShapes.get(tournament) : undefined,
    )
    : original;
  return {
    source,
    fit,
    tournament,
    sourceRecurring,
    shareDecay,
    owner,
    inherited: !!owner && !folderEntry,
  };
}
