import { addFolder, editCard } from "./editor.ts";
import type { Index } from "./storage.ts";

export interface Capture {
  date: string;
  url: string;
  title: string;
  notes: string;
}

const utf8 = new TextEncoder();
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

// The background sender needs only these two values. Neither can be used
// to read or replace a library snapshot.
export async function captureCredentials(secret: string) {
  const master = await crypto.subtle.importKey("raw", utf8.encode(secret), "HKDF", false, [
    "deriveBits",
  ]);
  const material = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: utf8.encode("xado-captures-v1"),
        info: utf8.encode("upload, encryption and receipts"),
      },
      master,
      768,
    ),
  );
  return {
    token: hex(material.slice(0, 32)),
    key: hex(material.slice(32, 64)),
    receipt: hex(material.slice(64)),
  };
}

function bytes(value: string) {
  if (typeof value !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(value)) {
    throw new Error("Invalid encrypted capture.");
  }
  const result = new Uint8Array(value.length / 2);
  for (let i = 0; i < result.length; i++) result[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return result;
}
function aes(key: string) {
  return crypto.subtle.importKey("raw", bytes(key), "AES-GCM", false, ["encrypt", "decrypt"]);
}
function algorithm(iv: Uint8Array<ArrayBuffer>, id: string) {
  return { name: "AES-GCM", iv, additionalData: utf8.encode("xado-capture-v1/" + id) };
}

function validate(item: Capture) {
  if (
    typeof item.title !== "string" || !item.title.trim() || typeof item.notes !== "string" ||
    typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) ||
    new Date(item.date).toISOString().slice(0, 10) !== item.date || typeof item.url !== "string"
  ) throw new Error("Invalid capture.");
  const url = new URL(item.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Invalid capture URL.");
  }
  return url;
}

export async function sealCapture(
  item: Capture,
  keys: { key: string; receipt: string },
  record: string,
) {
  validate(item);
  // Identify a source row independently of the fetched page title or the
  // encryption nonce. Two deliberate captures of a URL have different IDs.
  const identity = await crypto.subtle.importKey(
    "raw",
    bytes(keys.receipt),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const id = hex(
    new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        identity,
        utf8.encode("xado-record-v1/" + record),
      ),
    ),
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    algorithm(iv, id),
    await aes(keys.key),
    utf8.encode(JSON.stringify(item)),
  );
  return { id, body: new Blob([iv, encrypted], { type: "application/octet-stream" }) };
}

function addCapture(index: Index, item: Capture) {
  const url = validate(item);
  const domain = url.host.replace(/^www\./, "");
  const video = /(^|\.)youtube\.com$/.test(url.hostname) || url.hostname === "youtu.be";
  const path = video ? ["link", "video", "inbox"] : ["link", "inbox"];
  let folder = index.folders.get(index.tree.root.id)!;
  for (const part of path) {
    const child = index.tree.byId.get(folder.id)!.children.find((f) =>
      f.name.toLowerCase() === part
    );
    if (child) folder = index.folders.get(child.id)!;
    else {
      index = addFolder(index, folder, part);
      folder = index.data.folders.at(-1)!;
    }
  }
  return editCard(index, undefined, {
    folder: folder.id,
    title: item.title,
    url: item.url,
    domain,
    captureDate: item.date,
    notes: item.notes,
    tags: [],
    recurring: false,
    suspended: false,
  });
}

export async function importCaptures(
  index: Index,
  secret: string,
  batch: { id: string; data: string }[],
) {
  if (!Array.isArray(batch) || !batch.length || batch.length > 16) {
    throw new Error("Invalid batch.");
  }
  const key = await aes((await captureCredentials(secret)).key);
  const ids = new Set<string>();
  for (const { id, data } of batch) {
    if (!/^[a-f0-9]{64}$/.test(id) || ids.has(id)) throw new Error("Invalid receipt.");
    const payload = bytes(data);
    const plain = await crypto.subtle.decrypt(
      algorithm(payload.slice(0, 12), id),
      key,
      payload.slice(12),
    );
    index = addCapture(index, JSON.parse(new TextDecoder().decode(plain)));
    ids.add(id);
  }
  return { index, ids: [...ids] };
}
