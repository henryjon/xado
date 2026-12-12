// Use the same migrations for Anki exports and for backups opened by the app.
import { indexLibrary } from "../src/storage.ts";

const snapshot = await new Response(Deno.stdin.readable).json();
const { data } = indexLibrary(snapshot);
await new Blob([JSON.stringify(data)]).stream().pipeTo(Deno.stdout.writable);
