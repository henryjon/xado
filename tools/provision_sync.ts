// Run once per private deployment from web/. Publish only the one-way verifier.
import { deriveKeys, hex, normalizeKey } from "../src/sync.ts";

const path = "../private/xado-sync-key.txt";
const config = await Deno.readTextFile("wrangler.jsonc");
const current = JSON.parse(config).vars.SYNC_VERIFIER;
let secret: string;
try {
  secret = normalizeKey(await Deno.readTextFile(path));
} catch (error) {
  if (!(error instanceof Deno.errors.NotFound) || current) throw error;
  await Deno.mkdir("../private", { recursive: true, mode: 0o700 });
  secret = hex(crypto.getRandomValues(new Uint8Array(24)));
  await Deno.writeTextFile(path, secret, { mode: 0o600, createNew: true });
}
const { token } = await deriveKeys(secret);
const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
const verifier = hex(new Uint8Array(digest));
if (current && current !== verifier) throw new Error("Deployment already uses a different key.");
if (!current) {
  await Deno.writeTextFile(
    "wrangler.jsonc",
    config.replace('"SYNC_VERIFIER": ""', '"SYNC_VERIFIER": "' + verifier + '"'),
  );
}
console.log("Verified the private sync key at " + path);
