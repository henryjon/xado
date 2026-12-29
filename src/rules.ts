import type { Index } from "./storage.ts";
import { folderPath } from "./tree.ts";

export interface Rule {
  name: string;
  description: string;
  tags: string[];
  folders: string[];
  outside: boolean;
  detector: "manual" | "location" | "laptop" | "hours";
  implies: string[];
}
export interface Preset {
  label: string;
  entropy: number;
  available: string[];
  unavailable: string[];
  bounds: { field: string; nid: number; op: "<=" | ">=" }[];
}
export interface Historical {
  nid: number;
  field: string;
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

export type Lockout = { kind: "note" | "folder"; id: number; until: number };
export type Context = Map<string, boolean>;

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error("Invalid xado settings. Check the rules, presets and reference IDs.");
}
export function checkSettings(settings: Settings, fields: string[]) {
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
      requireValid(
        fields.includes(b.field) && Number.isSafeInteger(b.nid) && b.nid > 0 &&
          ["<=", ">="].includes(b.op),
      );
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
      Number.isSafeInteger(h.nid) && h.nid > 0 && fields.includes(h.field) &&
        typeof h.folder === "string" && typeof h.recurring === "boolean" &&
        typeof h.shared === "string",
    );
  }
}
function qualifyFolder(index: Index, path: string) {
  const root = index.data.info.root;
  if (path === "/") return root;
  if (path === root || path.startsWith(root + "::")) return path;
  return root + "::" + path;
}

// Only shorten a path if saving the result would still target the same folder.
// "/" and the root name both have special meanings in requirement rules.
export function relativeFolder(index: Index, path: string) {
  const relative = folderPath(index, path) || "/";
  return qualifyFolder(index, relative) === path ? relative : path;
}

export function relativeRule(index: Index, rule: Rule): Rule {
  return { ...rule, folders: rule.folders.map((path) => relativeFolder(index, path)) };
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

// A rule is a private, declarative predicate. No user code is executed.
export function matches(rule: Rule, folder: string, tags: string[], live = false) {
  // The Live switch is also available as a requirement predicate.
  if (rule.tags.some((t) => tags.includes(t) || (live && /^live$/i.test(t)))) return true;
  const inside = rule.folders.some((d) => folder === d || folder.startsWith(d + "::"));
  return rule.folders.length > 0 && (rule.outside ? !inside : inside);
}
export function explain(rule: Rule) {
  const parts = rule.tags.map((t) => /^live$/i.test(t) ? "Live is on" : "Tag “" + t + "”");
  if (rule.folders.length) {
    parts.push(
      (rule.outside ? "Outside " : "In ") + rule.folders.join(" or ") + " (including subfolders)",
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
