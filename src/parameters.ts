import type { Fit, Folder, Index, Note } from "./storage.ts";
import type { FolderNode } from "./tree.ts";

export type Branch = false | "one" | "recursive";
export const mintMinutes = [1, 5, 15, 30, 60, 120] as const;
export type Mint = typeof mintMinutes[number] | null;

export function isMint(value: unknown): value is Mint {
  return value === null || mintMinutes.some((minutes) => minutes === value);
}

export interface Parameters {
  one: Record<string, boolean>;
  oneMint?: boolean;
  branch: Branch;
  allRecurring: boolean;
  shareDecay: boolean;
  oneGap?: boolean;
}

export function checkParameters(folder: Folder, fields: string[], root: string) {
  const p = folder.parameters;
  if (!p || !p.one || ![false, "one", "recursive"].includes(p.branch)) return false;
  if ((!fields.includes("Priority") || folder.name === root) && p.branch) return false;
  if (typeof p.allRecurring !== "boolean" || typeof p.shareDecay !== "boolean") {
    return false;
  }
  for (const flag of [p.oneGap, p.oneMint]) {
    if (flag !== undefined && typeof flag !== "boolean") return false;
    if (folder.name === root && flag) return false;
  }
  const others = fields.filter((f) => f !== "Priority");
  return Object.keys(p.one).length === others.length &&
    others.every((f) => typeof p.one[f] === "boolean" && (folder.name !== root || !p.one[f]));
}

// Manual sharing spans the whole subtree, even across Priority tournament boundaries.
// The outermost switch wins without overwriting any nested preferences.
function sharingFolder(index: Index, folder: Folder, key: "oneGap" | "oneMint") {
  let owner: Folder | undefined;
  for (let node = index.tree.byId.get(folder.id); node?.parent; node = node.parent) {
    const current = index.folders.get(node.id)!;
    if (current.parameters[key]) owner = current;
  }
  return owner;
}

export function gapOwner(index: Index, folder: Folder) {
  return sharingFolder(index, folder, "oneGap");
}

export function mintOwner(index: Index, folder: Folder) {
  return sharingFolder(index, folder, "oneMint");
}

// The saved mode applies only if the destination allows a separate entry.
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

// Each rule names the folder that supplies it. Several independent groups can
// compete in the same tournament. An outer group includes nested flat folders.
interface PriorityRules {
  allRecurring?: number;
  shareDecay?: number;
}

// A sharing ancestor takes precedence without changing nested folder settings.
export function parameterLayout(root: FolderNode, folders: Map<number, Folder>, field: string) {
  const tournamentForCards = new Map<number, number>([[root.id, root.id]]);
  const tournamentForFolder = new Map<number, number>();
  const inheritedFrom = new Map<number, number>();
  const rulesForContents = new Map<number, PriorityRules>();
  const order = [root];
  for (const parent of order) {
    const owner = inheritedFrom.get(parent.id);
    for (const child of parent.children) {
      order.push(child);
      const id = child.id;
      const folder = folders.get(id)!;
      const mode = owner === undefined ? savedMode(folder, field) : null;
      if (field === "Priority") {
        // A branch enters its parent group as one item. Its own settings
        // start inside it, never on the entry itself.
        const outer = mode ? undefined : rulesForContents.get(parent.id);
        const { allRecurring, shareDecay } = folder.parameters;
        if (outer || allRecurring || shareDecay) {
          rulesForContents.set(id, {
            allRecurring: outer?.allRecurring ?? (allRecurring ? id : undefined),
            shareDecay: outer?.shareDecay ?? (shareDecay ? id : undefined),
          });
        }
      }
      if (owner !== undefined) {
        inheritedFrom.set(id, owner);
        continue;
      }
      const tournament = tournamentForCards.get(parent.id)!;
      if (mode === false) {
        tournamentForCards.set(id, tournament);
        continue;
      }
      tournamentForFolder.set(id, tournament);
      if (mode === "one") {
        inheritedFrom.set(id, id);
      } else {
        tournamentForCards.set(id, id);
      }
    }
  }
  return { tournamentForCards, tournamentForFolder, inheritedFrom, rulesForContents };
}

export function startsPriorityTournament(index: Index, folderId: number) {
  return index.layouts.get("Priority")?.tournamentForCards.get(folderId) === folderId;
}

function isRecurring(rules: PriorityRules | undefined, saved = false) {
  return rules?.allRecurring !== undefined || saved;
}

// Both the editor and saved items use the containing folder's rules. A card
// under Uniform can be recurring without changing the shared Priority.
export function recurrenceAt(index: Index, parentId: number, saved: boolean, folder?: Folder) {
  const layout = index.layouts.get("Priority");
  const competes = !!layout?.tournamentForCards.has(parentId);
  const available = !folder || (competes && !!savedMode(folder, "Priority"));
  const rules = available ? layout?.rulesForContents.get(parentId) : undefined;
  return {
    available,
    recurring: available && isRecurring(rules, saved),
    forcedBy: rules?.allRecurring,
    affectsPriority: available && competes && rules?.allRecurring === undefined,
    inheritedFrom: layout?.inheritedFrom.get(parentId),
  };
}

export function itemRecurrence(index: Index, folder: Folder, cardNote?: Note) {
  return cardNote
    ? recurrenceAt(index, folder.id, cardNote.recurring)
    : recurrenceAt(index, folder.parentId!, !!folder.metadata?.recurring, folder);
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
  if (!layout?.rulesForContents.size) return shapes;
  const groups = new Map<number, Map<number, number[]>>();
  function add(rules?: PriorityRules, note?: Note) {
    if (!note || rules?.shareDecay === undefined || !isRecurring(rules, note.recurring)) return;
    const state = fits.get("Priority/" + note.id)?.state;
    if (!state || state.freshness_independent) return;
    const group = groups.get(rules.shareDecay) ?? new Map<number, number[]>();
    group.set(note.id, state.decay_weights_mean!);
    groups.set(rules.shareDecay, group);
  }
  for (const id of layout.tournamentForFolder.keys()) {
    const folder = folders.get(id)!;
    add(layout.rulesForContents.get(folder.parentId!), folder.metadata);
  }
  for (const [id, rules] of layout.rulesForContents) {
    if (rules.shareDecay === undefined || !layout.tournamentForCards.has(id)) continue;
    for (const note of tree.byId.get(id)!.cards) add(rules, note);
  }
  for (const [groupId, group] of groups) {
    const shape = [0, 0, 0, 0, 0];
    let smallest = Infinity;
    for (const weights of group.values()) {
      const mean = average(weights);
      smallest = Math.min(smallest, mean);
      weights.forEach((w, i) => shape[i] += (w - mean) / group.size);
    }
    const depth = -Math.min(...shape);
    const scale = depth > smallest && depth > 0 ? Math.max(0, smallest) / depth : 1;
    shapes.set(groupId, shape.map((x) => x * scale));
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
  const rules = tournament === undefined
    ? undefined
    : layout.rulesForContents.get(owner ? owner.parentId! : folder.id);
  const sourceRecurring = field === "Priority" && isRecurring(rules, source?.recurring);
  const decayGroup = sourceRecurring && rules?.shareDecay !== undefined
    ? index.folders.get(rules.shareDecay)
    : undefined;
  const fit = original && field === "Priority"
    ? priorityFit(
      original,
      sourceRecurring,
      decayGroup && index.decayShapes.get(decayGroup.id),
    )
    : original;
  return {
    source,
    fit,
    tournament,
    sourceRecurring,
    shareDecay: !!decayGroup,
    decayGroup,
    owner,
    inherited: !!owner && !folderEntry,
  };
}
