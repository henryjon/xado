// Receives one record over stdin. No key, URL or note goes in the command line.
import { sealCapture } from "../src/captures.ts";

const endpoint = "https://xado.hjgiles001.workers.dev/api/captures";
const credentials = JSON.parse(await Deno.readTextFile("../private/xado-capture.json"));
const { item, record } = await new Response(Deno.stdin.readable).json();
const { id, body } = await sealCapture(item, credentials, record).catch((error) => {
  // A malformed URL must not hold up the remaining lines on every retry.
  if (error instanceof TypeError || error.message === "Invalid capture URL.") Deno.exit(2);
  throw error;
});
if (body.size > 64 * 1024) Deno.exit(2);
const response = await fetch(endpoint, {
  method: "POST",
  headers: { Authorization: "Bearer " + credentials.token, "X-Xado-Capture": id },
  body,
  redirect: "error",
  signal: AbortSignal.timeout(20000),
});
if (response.status !== 204) Deno.exit(1);
