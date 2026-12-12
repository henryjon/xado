// Use the same migrations for Anki exports and for backups opened by the app.
import { withHistory } from "../src/history.ts";
import { indexLibrary } from "../src/storage.ts";

const snapshot = await new Response(Deno.stdin.readable).json();
const { data } = snapshot.history
  ? indexLibrary(withHistory(indexLibrary(snapshot.library).data, snapshot.history))
  : indexLibrary(snapshot);
await new Blob([JSON.stringify(data)]).stream().pipeTo(Deno.stdout.writable);
