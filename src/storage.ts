// This database is only for the installation test. It holds one eight-digit ID.
const format = "xado-welcome-v1";

export function backup(id: string): string {
  return JSON.stringify({ format, id });
}

export function parseBackup(text: string): string {
  const data = JSON.parse(text);
  if (data?.format !== format || typeof data.id !== "string" || !/^[0-9]{8}$/.test(data.id)) {
    throw new Error("Invalid xado test backup");
  }
  return data.id;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("xado-welcome", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function localId(restore?: string): Promise<string> {
  const db = await openDatabase();
  try {
    const id = await new Promise<string>((resolve, reject) => {
      // Serialize first launches from multiple tabs in one transaction.
      const tx = db.transaction("settings", "readwrite");
      const store = tx.objectStore("settings");
      const read = store.get("id");
      let value: string;
      read.onsuccess = () => {
        value = restore ?? read.result ??
          String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, "0");
        if (read.result !== value) store.put(value, "id");
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
    });

    // Verify a fresh read after commit before reporting success.
    const read = db.transaction("settings").objectStore("settings").get("id");
    return await new Promise<string>((resolve, reject) => {
      read.onsuccess = () => {
        if (read.result === id) resolve(id);
        else reject(new Error("Could not verify saved ID"));
      };
      read.onerror = () => reject(read.error);
    });
  } finally {
    db.close();
  }
}
