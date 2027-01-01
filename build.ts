// Build a standalone site using only Deno and its built-in Node compatibility APIs.
import { stripTypeScriptTypes } from "node:module";
import { createHash } from "node:crypto";

const files = [
  "index.html",
  "theme.js",
  "style.css",
  "app.ts",
  "actions.ts",
  "edit-ui.ts",
  "folder-picker.ts",
  "claim-ui.ts",
  "tables.ts",
  "mint-ui.ts",
  "mint.svg",
  "charts.ts",
  "rate-chart.ts",
  "statistics.ts",
  "statistics.svg",
  "gaps.ts",
  "gaps.svg",
  "contract-ui.ts",
  "competitions-ui.ts",
  "requirements-ui.ts",
  "competitions.svg",
  "data.svg",
  "tables.svg",
  "requirements.svg",
  "parameters.svg",
  "appearance.svg",
  "settings.svg",
  "startup.ts",
  "offline.ts",
  "storage.ts",
  "parameters-ui.ts",
  "rules.ts",
  "questions.ts",
  "variance.ts",
  "model.ts",
  "competitions.ts",
  "fitting.ts",
  "fit-worker.ts",
  "editor.ts",
  "folders.ts",
  "contract.ts",
  "tree.ts",
  "parameters.ts",
  "history.ts",
  "ui.ts",
  "activity.ts",
  "touches.svg",
  "comparisons.svg",
  "sync.ts",
  "live-upgrade.ts",
  "captures.ts",
  "manifest.webmanifest",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
  "plane.svg",
  "folder.svg",
  "tournament.svg",
  "cards.svg",
  "sky.svg",
];
const sw = await Deno.readTextFile("src/sw.js");
const hash = createHash("sha256").update(sw);
const output = new Map<string, Uint8Array>();
const encoder = new TextEncoder();
for (const file of files) {
  const name = file.replace(/\.ts$/, ".js");
  const bytes = file.endsWith(".ts")
    ? encoder.encode(
      stripTypeScriptTypes(await Deno.readTextFile("src/" + file), {
        mode: "transform",
      }).replaceAll('.ts"', '.js"'),
    )
    : await Deno.readFile("src/" + file);
  output.set(name, bytes);
  hash.update(name).update(bytes);
}

// Version the whole module graph together. Relative imports and the fitting
// worker stay inside this directory, even across a service worker handover.
const revision = hash.digest("hex").slice(0, 16);
const directory = "js-" + revision;
await Deno.mkdir("dist/" + directory, { recursive: true });
const paths: string[] = [];
const scripts: Record<string, string> = {};
const imports: Record<string, string> = {};
for (const [file, bytes] of output) {
  const module = file.endsWith(".js") && file !== "theme.js";
  const name = module ? directory + "/" + file : file;
  const content = file === "index.html"
    ? encoder.encode(
      new TextDecoder().decode(bytes).replace("./startup.js", "./" + directory + "/startup.js"),
    )
    : bytes;
  await Deno.writeFile("dist/" + name, content);
  paths.push(name === "index.html" ? "./" : "./" + name);
  if (module) {
    scripts[name] = createHash("sha256").update(bytes).digest("hex");
    imports["./dist/" + file] = "./dist/" + name;
  }
}

// Tests import the exact release files through stable module names.
await Deno.writeTextFile(".test-imports.json", JSON.stringify({ imports }));
const config =
  `const CACHE = "xado-shell-${revision}";\nconst FILES = ${JSON.stringify(paths)};\n` +
  `const SCRIPTS = ${JSON.stringify(scripts)};\n`;
await Deno.writeTextFile("dist/sw.js", config + sw);

// Only remove files produced by previous builds.
for await (const file of Deno.readDir("dist")) {
  if (file.isDirectory && /^js-[0-9a-f]{16}$/.test(file.name) && file.name !== directory) {
    await Deno.remove("dist/" + file.name, { recursive: true });
  }
  if (file.isFile && imports["./dist/" + file.name]) await Deno.remove("dist/" + file.name);
}
console.log(`Built xado ${revision}.`);
