// Mac only. The refresh reads one encrypted server revision. Reading the
// saved file needs neither network access nor permission to write anything.
import { deriveKeys, SyncError, unseal } from "../src/sync.ts";
import { removeObsoleteFields } from "../src/storage.ts";
import type { Index } from "../src/storage.ts";

const endpoint = "https://xado.hjgiles001.workers.dev/api/sync";
const keyFile = "../private/xado-sync-key.txt";
const directory = "../private/snapshot";
const file = directory + "/xado-library.enc";

type Snapshot = { library: Index; revision: number; fetchedAt: string };

export async function downloadSnapshot(secret: string, transport = fetch) {
  const { token, encryption } = await deriveKeys(secret);
  const response = await transport(endpoint, {
    method: "GET",
    headers: { Authorization: "Bearer " + token, "X-Xado-Revision": "0" },
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401) throw new SyncError("The Mac sync key was not recognised.");
  if (response.status === 204) throw new SyncError("No synced library yet. Sync xado first.");
  const revision = Number(response.headers.get("X-Xado-Revision"));
  if (response.status !== 200 || !Number.isSafeInteger(revision) || revision < 1) {
    throw new SyncError("Could not retrieve a complete synced library.");
  }
  const bytes = await response.arrayBuffer();
  const library = await unseal(bytes, encryption, revision);
  const fetchedAt = new Date().toISOString();
  // Keep the original encrypted bytes. Neither the key nor the decrypted
  // records belong in the file, the command line or the terminal output.
  const encrypted = JSON.stringify({
    revision,
    fetchedAt,
    payload: new Uint8Array(bytes).toBase64(),
  });
  return { encrypted, snapshot: { library, revision, fetchedAt } };
}

async function save(encrypted: string) {
  try {
    await Deno.mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
  }
  const temp = await Deno.makeTempFile({ dir: directory });
  try {
    await Deno.writeTextFile(temp, encrypted, { mode: 0o600 });
    await Deno.rename(temp, file);
  } catch (error) {
    await Deno.remove(temp).catch(() => {});
    throw error;
  }
}

export async function decryptSnapshot(encrypted: string, secret: string): Promise<Snapshot> {
  const { revision, fetchedAt, payload } = JSON.parse(encrypted);
  if (
    !Number.isSafeInteger(revision) || revision < 1 || typeof fetchedAt !== "string" ||
    !Number.isFinite(Date.parse(fetchedAt)) || typeof payload !== "string"
  ) {
    throw new SyncError("Invalid snapshot. Run deno task snapshot again.");
  }
  const { encryption } = await deriveKeys(secret);
  const library = await unseal(Uint8Array.fromBase64(payload).buffer, encryption, revision);
  return { library, revision, fetchedAt };
}

export async function readSnapshot(): Promise<Snapshot> {
  return decryptSnapshot(await Deno.readTextFile(file), await Deno.readTextFile(keyFile));
}

export function summary({ library, revision, fetchedAt }: Snapshot) {
  return [
    "Synced revision " + revision + " · downloaded " + fetchedAt,
    removeObsoleteFields(library) === library
      ? "No obsolete fields in this snapshot."
      : "Obsolete fields remain in this snapshot. Sync the updated app, then run deno task snapshot again.",
    library.notes.size + " cards",
  ].join("\n");
}

if (import.meta.main) {
  const action = Deno.args[0];
  try {
    if (action === "refresh") {
      const { encrypted, snapshot } = await downloadSnapshot(await Deno.readTextFile(keyFile));
      await save(encrypted);
      console.log(summary(snapshot));
    } else if (action === "summary") {
      console.log(summary(await readSnapshot()));
    } else {
      throw new SyncError("Use deno task snapshot or deno task snapshot:summary.");
    }
  } catch (error) {
    const message = error instanceof SyncError
      ? error.message
      : error instanceof Deno.errors.NotFound
      ? "Missing sync key or snapshot. Check the key file and run deno task snapshot."
      : action === "refresh"
      ? "Refresh failed. Check your connection and file permissions."
      : "Could not read the local copy. Run deno task snapshot to refresh it.";
    console.error(message);
    if (action === "refresh") console.error("Any existing snapshot is unchanged.");
    Deno.exitCode = 1;
  }
}
