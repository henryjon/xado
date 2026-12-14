import { upgradeSnapshot } from "./upgrade.ts";
import { indexLibrary } from "./storage.ts";
import type { Index, Link } from "./storage.ts";
import { importCaptures } from "./captures.ts";
import { refit } from "./actions.ts";

const encoder = new TextEncoder();
const endpoint = "/api/sync";
const revisionHeader = "X-Xado-Revision";

export class SyncError extends Error {}

export function normalizeKey(input: string): string {
  const key = input.replace(/[\s-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{48}$/.test(key)) throw new SyncError("Paste the full 48-character sync key.");
  return key;
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function deriveKeys(input: string) {
  const master = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalizeKey(input)),
    "HKDF",
    false,
    ["deriveBits", "deriveKey"],
  );
  const params = (purpose: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: encoder.encode("xado-sync-v1"),
    info: encoder.encode(purpose),
  });
  const token = await crypto.subtle.deriveBits(params("authentication"), master, 256);
  const encryption = await crypto.subtle.deriveKey(
    params("encryption"),
    master,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { token: hex(new Uint8Array(token)), encryption };
}

function algorithm(iv: Uint8Array<ArrayBuffer>, revision: number) {
  return { name: "AES-GCM", iv, additionalData: encoder.encode("xado-v1/" + revision) };
}

async function seal(data: Index, key: CryptoKey, revision: number) {
  const stream = new Blob([JSON.stringify(data.data)]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  const plain = await new Response(stream).arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(algorithm(iv, revision), key, plain);
  return new Blob([iv, sealed], { type: "application/octet-stream" });
}

async function unseal(body: ArrayBuffer, key: CryptoKey, revision: number) {
  try {
    const iv = new Uint8Array(body.slice(0, 12));
    const plain = await crypto.subtle.decrypt(algorithm(iv, revision), key, body.slice(12));
    const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"));
    const data = await new Response(stream).json();
    const format = data.format;
    const library = indexLibrary(upgradeSnapshot(data));
    return { library, upgrade: library.data.format !== format };
  } catch {
    throw new SyncError("Could not verify the synced copy. Your local cards are unchanged.");
  }
}

export interface Choice {
  revision: number;
  keep: "device" | "cloud";
}

export interface Conflict {
  revision: number;
  touches: number;
  comparisons: number;
  count: number;
  created: string;
}

type Outcome = { conflict: Conflict } | { library: Index | null; link: Link };

// IndexedDB returns each table in key order, which can differ from the file
// uploaded immediately before a restart. Compare records by ID on retries.
function sameLibrary(a: Index, b: Index) {
  if (JSON.stringify(a.data.info) !== JSON.stringify(b.data.info)) return false;
  for (const name of ["notes", "folders", "fits", "touches", "comparisons"] as const) {
    const left: ReadonlyMap<number | string, unknown> = a[name];
    const right: ReadonlyMap<number | string, unknown> = b[name];
    if (left.size !== right.size) return false;
    for (const [id, row] of left) {
      if (JSON.stringify(row) !== JSON.stringify(right.get(id))) return false;
    }
  }
  return true;
}

// Always check the server first. A device with no local data can only pull.
// If an upload succeeded but its reply was lost, equal copies reconcile on retry.
export async function syncOnce(
  local: Index | null,
  link: Link,
  choice?: Choice,
  transport = fetch,
): Promise<Outcome> {
  if (
    !globalThis.crypto?.subtle || !globalThis.CompressionStream || !globalThis.DecompressionStream
  ) {
    throw new SyncError("Private sync requires an up-to-date browser and HTTPS.");
  }
  const { encryption, token } = await deriveKeys(link.secret);
  const checkInbox = local && link.revision > 0 && !link.pending && !link.upgrade && !choice;
  async function call(revision: number, body?: Blob, receipts?: string[]) {
    const headers = new Headers({
      Authorization: "Bearer " + token,
      [revisionHeader]: String(revision),
    });
    if (body) headers.set("Content-Type", body.type);
    if (!body && checkInbox) headers.set("X-Xado-Inbox", "1");
    if (receipts) headers.set("X-Xado-Captures", receipts.join(","));
    const response = await transport(endpoint, {
      method: body ? "PUT" : "GET",
      headers,
      body,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 401) {
      throw new SyncError("Sync key not recognized. Check the key and try again.");
    }
    if (response.status === 409 && receipts) {
      // Another device advanced the library while we were preparing the
      // captures. Our original copy was clean. Pull the winning snapshot.
      return null;
    }
    if (response.status === 409) {
      throw new SyncError("Another device just synced. Retry to compare copies.");
    }
    if (response.status === 413) {
      throw new SyncError("The library exceeds the encrypted sync size limit.");
    }
    const raw = response.headers.get(revisionHeader);
    const version = Number(raw);
    if (!response.ok || !raw || !Number.isSafeInteger(version) || version < revision) {
      throw new SyncError("Sync service unavailable. Your local copy is safe.");
    }
    return { response, version };
  }

  const { response, version } = (await call(local ? link.revision : 0))!;
  const done = (library: Index | null, revision: number, upgrade = false) => ({
    library,
    link: {
      secret: link.secret,
      revision,
      pending: false,
      checked: Date.now(),
      ...(upgrade ? { upgrade: true } : {}),
    },
  });
  let receipts: string[] | undefined;
  if (version !== (local ? link.revision : 0)) {
    if (response.status !== 200) throw new SyncError("Incomplete sync response. Retry later.");
    const { library: remote, upgrade } = await unseal(
      await response.arrayBuffer(),
      encryption,
      version,
    );
    if (!local) return done(remote, version, upgrade);
    if (remote.data.info.id !== local.data.info.id) {
      throw new SyncError("This key belongs to a different library. No cards were replaced.");
    }
    if (!link.pending) return done(remote, version, upgrade);
    if (sameLibrary(local, remote)) return done(local, version, upgrade);
    if (choice?.revision !== version) {
      const { count, created } = remote.data.info;
      return {
        conflict: {
          revision: version,
          count,
          created,
          touches: remote.touches.size,
          comparisons: remote.comparisons.size,
        },
      };
    }
    if (choice.keep === "cloud") return done(remote, version, upgrade);
  } else {
    const inbox = checkInbox && response.headers.get("X-Xado-Inbox") === "1";
    if (response.status !== (inbox ? 200 : 204)) {
      throw new SyncError("Unexpected response from the sync service.");
    }
    if (!local) return done(local, version);
    if (inbox) {
      try {
        const batch = await importCaptures(local, normalizeKey(link.secret), await response.json());
        receipts = batch.ids;
        local = batch.index;
        if (local.data.info.settings) {
          local = await refit(local, Object.keys(local.data.info.fields));
        }
      } catch {
        throw new SyncError("Could not add captured links. They are still queued for retry.");
      }
    } else if (!link.pending && !link.upgrade && version > 0) return done(local, version);
  }

  const upload = await seal(local, encryption, version + 1);
  const result = await call(version, upload, receipts);
  if (!result) {
    const winner = (await call(version))!;
    if (winner.version <= version) throw new SyncError("Sync changed. Try again.");
    const { library, upgrade } = await unseal(
      await winner.response.arrayBuffer(),
      encryption,
      winner.version,
    );
    if (library.data.info.id !== local.data.info.id) throw new SyncError("Different library.");
    return done(library, winner.version, upgrade);
  }
  if (result.response.status !== 204 || result.version !== version + 1) {
    throw new SyncError("Upload not confirmed. Retry to check.");
  }
  return done(local, result.version);
}
