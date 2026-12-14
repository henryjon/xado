import type { Index } from "./storage.ts";
import { folderPath } from "./tree.ts";

export interface Rule {
  name: string;
  description: string;
  tags: string[];
  decks: string[];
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
  deck: string;
  recurring: boolean;
  shared: string;
}
export interface Settings {
  rules: Rule[];
  presets: Preset[];
  homes: [number, number][];
  historical: Historical[];
}

export type Lockout = { kind: "note" | "deck"; id: number; until: number };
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
        strings(rule.tags) && strings(rule.decks) && typeof rule.outside === "boolean" &&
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
        typeof h.deck === "string" && typeof h.recurring === "boolean" &&
        typeof h.shared === "string",
    );
  }
}
// Edit relative paths, preserving the old qualified form for sync and matching.
// A rule that explicitly covered the entire library must survive editing.
export function relativeRule(index: Index, rule: Rule): Rule {
  return { ...rule, decks: rule.decks.map((path) => folderPath(index, path) || "/") };
}

export function qualifiedRule(index: Index, rule: Rule): Rule {
  const root = index.data.info.root;
  const decks = rule.decks.map((path) => {
    if (path === "/") return root;
    if (path === root || path.startsWith(root + "::")) return path;
    return root + "::" + path;
  });
  return { ...rule, decks };
}

// A rule is a private, declarative predicate. No user code is executed.
export function matches(rule: Rule, deck: string, tags: string[], live = false) {
  // Preserve private rules that referenced the former card tag.
  if (rule.tags.some((t) => tags.includes(t) || (live && /^live$/i.test(t)))) return true;
  const inside = rule.decks.some((d) => deck === d || deck.startsWith(d + "::"));
  return rule.decks.length > 0 && (rule.outside ? !inside : inside);
}
export function explain(rule: Rule) {
  const parts = rule.tags.map((t) => /^live$/i.test(t) ? "Live is on" : "Tag “" + t + "”");
  if (rule.decks.length) {
    parts.push(
      (rule.outside ? "Outside " : "In ") + rule.decks.join(" or ") + " (including subfolders)",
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
