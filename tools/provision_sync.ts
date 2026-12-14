// Run once per private deployment from web/. Publish only the one-way verifier.
import { deriveKeys, hex, normalizeKey } from "../src/sync.ts";
import { captureCredentials } from "../src/captures.ts";

const path = "../private/xado-sync-key.txt";
let config = await Deno.readTextFile("wrangler.jsonc");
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
  config = config.replace('"SYNC_VERIFIER": ""', '"SYNC_VERIFIER": "' + verifier + '"');
}
const credentials = await captureCredentials(secret);
const expected = hex(
  new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credentials.token)),
  ),
);
const captureVerifier = JSON.parse(config).vars.CAPTURE_VERIFIER;
if (captureVerifier && captureVerifier !== expected) throw new Error("Wrong capture verifier.");
if (!captureVerifier) {
  config = config.replace('"CAPTURE_VERIFIER": ""', '"CAPTURE_VERIFIER": "' + expected + '"');
}
if (JSON.parse(config).vars.CAPTURE_VERIFIER !== expected) throw new Error("Missing verifier.");
if (!current || !captureVerifier) await Deno.writeTextFile("wrangler.jsonc", config);
await Deno.writeTextFile("../private/xado-capture.json", JSON.stringify(credentials), {
  mode: 0o600,
});
console.log("Verified the private sync key at " + path);
