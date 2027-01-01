import type { Folder, Index, Note } from "./storage.ts";
import { isMint, type Mint } from "./parameters.ts";
import {
  displayFolderPath,
  folderKeySeparator,
  parseFolderPath,
  relativeFolderKey,
} from "./tree.ts";

export interface Rule {
  name: string;
  description: string;
  tags: string[];
  folders: string[];
  outside: boolean;
  detector: "manual" | "location" | "laptop" | "hours";
  implies: string[];
}
type LimitOperator = "<=" | ">=";
export type MintLimit = { minutes: Mint; op: LimitOperator };
export type PresetBound = MintLimit | { nid: number; op: LimitOperator };

export interface Preset {
  label: string;
  entropy: number;
  available: string[];
  unavailable: string[];
  bounds: PresetBound[];
}
export interface Historical {
  nid: number;
  folder: string;
  recurring: boolean;
  shared: string;
}
export interface Settings {
  rules: Rule[];
  presets: Preset[];
  homes: [number, number][];
  historical: Historical[];
}

export type Lockout = { kind: "note" | "folder"; id: number; setAt?: number; until: number };
export type Context = Map<string, boolean>;

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error("Invalid xado settings. Check the rules, presets and reference IDs.");
}
export function checkSettings(settings: Settings) {
  const { rules, presets, homes, historical } = settings;
  const strings = (a: string[]) =>
    Array.isArray(a) && a.every((x) => typeof x === "string" && x.trim());
  requireValid(
    Array.isArray(rules) && Array.isArray(presets) && Array.isArray(homes) &&
      Array.isArray(historical),
  );
  const names = new Set(rules.map((r) => r.name));
  requireValid(names.size === rules.length);
  const refs = (a: string[]) => strings(a) && a.every((n) => names.has(n));
  for (const rule of rules) {
    requireValid(
      typeof rule.name === "string" && rule.name.trim() && typeof rule.description === "string" &&
        strings(rule.tags) && strings(rule.folders) && typeof rule.outside === "boolean" &&
        ["manual", "location", "laptop", "hours"].includes(rule.detector) && refs(rule.implies),
    );
  }
  for (const p of presets) {
    requireValid(
      typeof p.label === "string" && p.label.trim() && Number.isFinite(p.entropy) &&
        p.entropy >= 0 &&
        refs(p.available) && refs(p.unavailable) && p.available.every((x) =>
          !p.unavailable.includes(x)
        ) && Array.isArray(p.bounds),
    );
    for (const b of p.bounds) {
      requireValid(b && typeof b === "object" && ["<=", ">="].includes(b.op));
      if ("minutes" in b) requireValid(isMint(b.minutes) && !("nid" in b));
      else requireValid(Number.isSafeInteger(b.nid) && b.nid > 0);
    }
  }
  requireValid(new Set(presets.map((p) => p.label)).size === presets.length);
  for (const a of homes) {
    requireValid(
      Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && Math.abs(a[0]) <= 90 &&
        Math.abs(a[1]) <= 180,
    );
  }
  for (const h of historical) {
    requireValid(
      Number.isSafeInteger(h.nid) && h.nid > 0 &&
        typeof h.folder === "string" && typeof h.recurring === "boolean" &&
        typeof h.shared === "string",
    );
  }
}
function qualifyFolder(index: Index, path: string) {
  const root = index.data.info.root;
  if (path === "/") return root;
  if (path === root || path.startsWith(root + folderKeySeparator)) return path;
  return root + folderKeySeparator + path;
}

// Only shorten a path if saving the result would still target the same folder.
// "/" and the root name both have special meanings in requirement rules.
function relativeFolder(index: Index, path: string) {
  const relative = relativeFolderKey(index, path) || "/";
  return qualifyFolder(index, relative) === path ? relative : path;
}

export function ruleFolderPath(index: Index, key: string) {
  const relative = relativeFolder(index, key);
  return relative === "/" ? "/" : displayFolderPath(relative);
}

export function ruleFolderPaths(index: Index, rule: Rule) {
  return rule.folders.map((key) => ruleFolderPath(index, key));
}

export function parseRuleFolderPath(index: Index, path: string) {
  return qualifyFolder(index, path === "/" ? "/" : parseFolderPath(path));
}

export function qualifiedRule(index: Index, rule: Rule): Rule {
  return { ...rule, folders: rule.folders.map((path) => qualifyFolder(index, path)) };
}

// Preserve the original path style when moving a referenced folder.
export function mapRuleFolders(index: Index, rule: Rule, update: (path: string) => string): Rule {
  const folders = rule.folders.map((saved) => {
    const original = qualifyFolder(index, saved);
    const next = update(original);
    if (next === original) return saved;
    return original === saved ? next : relativeFolder(index, next);
  });
  return { ...rule, folders };
}

// Contract and Settings evaluate the same direct and inherited tags.
// The tree already includes a folder's own tags, even for non-branch folders.
export function ruleMatcher(index: Index, folder: Folder, card?: Note) {
  const sources = index.tree.byId.get(folder.id)?.tagSources;
  const own = card?.tags ?? [];
  const tags = sources?.size ? [...own, ...sources.keys()] : own;
  const item = card ?? folder.metadata;
  const live = !!item && index.pendingClaims.has(item.id);
  return (rule: Rule) => matches(rule, folder.name, tags, live);
}

export function matches(rule: Rule, folder: string, tags: string[], live = false) {
  // Live status is also available as a requirement predicate.
  if (rule.tags.some((t) => /^live$/i.test(t) ? live : tags.includes(t))) return true;
  const inside = rule.folders.some((d) =>
    folder === d || folder.startsWith(d + folderKeySeparator)
  );
  return rule.folders.length > 0 && (rule.outside ? !inside : inside);
}
export function explain(index: Index, rule: Rule) {
  const parts = rule.tags.map((t) => /^live$/i.test(t) ? "Awaiting claim" : "Tag “" + t + "”");
  if (rule.folders.length) {
    parts.push(
      (rule.outside ? "Outside " : "In ") + ruleFolderPaths(index, rule).join(" or ") +
        " (including subfolders)",
    );
  }
  return parts.join(" or ") || "No matches";
}
export function context(
  rules: Rule[],
  preset: Preset | undefined,
  overrides: Context,
  now: Date,
  laptop: boolean,
  nearHome?: boolean,
): Context {
  const states: Context = new Map();
  for (const r of rules) {
    if (r.detector === "location" && nearHome !== undefined) states.set(r.name, nearHome);
    if (
      (r.detector === "laptop" && laptop) || (r.detector === "hours" &&
        ([0, 6].includes(now.getDay()) || now.getHours() < 8 || now.getHours() >= 18))
    ) states.set(r.name, true);
  }
  for (const name of preset?.available ?? []) states.set(name, true);
  for (const name of preset?.unavailable ?? []) states.set(name, false);
  for (const [name, value] of overrides) states.set(name, value);
  for (const [name, ok] of states) {
    if (ok) {
      for (
        const target of rules.find((r) => r.name === name)?.implies ?? []
      ) if (!states.has(target)) states.set(target, true);
    }
  }
  return states;
}
export function atHome(homes: Settings["homes"], lat: number, lon: number) {
  const rad = Math.PI / 180;
  return homes.some(([x, y]) => {
    const a = Math.sin((lat - x) * rad / 2) ** 2 +
      Math.cos(lat * rad) * Math.cos(x * rad) * Math.sin((lon - y) * rad / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(Math.min(1, a))) <= 1;
  });
}
