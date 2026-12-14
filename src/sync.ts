import { indexLibrary, removeScheduleQueues } from "./storage.ts";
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

export async function unseal(body: ArrayBuffer, key: CryptoKey, revision: number) {
  try {
    const iv = new Uint8Array(body.slice(0, 12));
    const plain = await crypto.subtle.decrypt(algorithm(iv, revision), key, body.slice(12));
    const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"));
    return indexLibrary(await new Response(stream).json());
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
  const checkInbox = local && link.revision > 0 && !link.pending && !choice;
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
    if (response.status === 409 && body && checkInbox) {
      // Only captures or cleanup were pending. Pull the winning snapshot.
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
  const done = <T extends Index | null>(library: T, revision: number, cleanup = false) => ({
    library,
    link: {
      secret: link.secret,
      revision,
      pending: false,
      ...(cleanup ? { cleanup: true } : {}),
      checked: Date.now(),
    },
  });
  async function receive(response: Response, revision: number) {
    const stored = await unseal(await response.arrayBuffer(), encryption, revision);
    const library = removeScheduleQueues(stored);
    return done(library, revision, library !== stored);
  }
  let receipts: string[] | undefined;
  if (version !== (local ? link.revision : 0)) {
    if (response.status !== 200) throw new SyncError("Incomplete sync response. Retry later.");
    const incoming = await receive(response, version);
    if (!local) return incoming;
    const remote = incoming.library;
    if (remote.data.info.id !== local.data.info.id) {
      throw new SyncError("This key belongs to a different library. No cards were replaced.");
    }
    if (!link.pending) return incoming;
    if (sameLibrary(local, remote)) return { ...incoming, library: local };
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
    if (choice.keep === "cloud") return incoming;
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
    } else if (!link.pending && !link.cleanup && version > 0) return done(local, version);
  }

  const upload = await seal(local, encryption, version + 1);
  const result = await call(version, upload, receipts);
  if (!result) {
    const winner = (await call(version))!;
    if (winner.version <= version) throw new SyncError("Sync changed. Try again.");
    const incoming = await receive(winner.response, winner.version);
    if (incoming.library.data.info.id !== local.data.info.id) {
      throw new SyncError("Different library.");
    }
    return incoming;
  }
  if (result.response.status !== 204 || result.version !== version + 1) {
    throw new SyncError("Upload not confirmed. Retry to check.");
  }
  return done(local, result.version);
}
