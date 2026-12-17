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
  "tables.ts",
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
const paths: string[] = [];
await Deno.mkdir("dist", { recursive: true });

for (const file of files) {
  const name = file.replace(/\.ts$/, ".js");
  const bytes = file.endsWith(".ts")
    ? new TextEncoder().encode(
      stripTypeScriptTypes(await Deno.readTextFile("src/" + file), {
        mode: "transform",
      }).replaceAll('.ts"', '.js"'),
    )
    : await Deno.readFile("src/" + file);
  await Deno.writeFile("dist/" + name, bytes);
  paths.push(name === "index.html" ? "./" : "./" + name);
  hash.update(name).update(bytes);
}

// Changing any app file changes sw.js, triggering the browser's update process.
const revision = hash.digest("hex").slice(0, 16);
const config = `const CACHE = "xado-shell-${revision}";\nconst FILES = ${JSON.stringify(paths)};\n`;
await Deno.writeTextFile("dist/sw.js", config + sw);
console.log(`Built xado ${revision}.`);
