// Minimal asynchronous IndexedDB test double. Commit all object stores together.
export function database(initial = {}) {
  let stores = new Map(
    Object.entries(initial).map(([name, rows]) => [
      name,
      new Map(rows.map((row) => [row.id, row])),
    ]),
  );
  const db = {
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore(name) {
      if (stores.has(name)) throw new Error("Existing store");
      stores.set(name, new Map());
    },
    transaction(_names, mode) {
      const tables = mode === "readwrite" ? structuredClone(stores) : stores;
      const tx = {
        abort() {
          tx.aborted = true;
          tx.onabort();
        },
        objectStore(name) {
          const table = tables.get(name);
          function request(data) {
            const read = { result: structuredClone(data) };
            queueMicrotask(() => read.onsuccess?.());
            return read;
          }
          return {
            getAll: () => request([...table.values()]),
            get: (id) => request(table.get(id)),
            clear: () => table.clear(),
            delete: (id) => table.delete(id),
            put: (row) => table.set(row.id, structuredClone(row)),
            add(row) {
              if (table.has(row.id)) throw new Error("Duplicate row");
              table.set(row.id, structuredClone(row));
            },
          };
        },
      };
      setTimeout(() => {
        if (tx.aborted) return;
        if (mode === "readwrite") stores = tables;
        tx.oncomplete();
      }, 0);
      return tx;
    },
  };
  return {
    open(name, version) {
      if (name !== "xado-cards" || version !== 8) throw new Error("Wrong database version");
      const req = { result: db };
      queueMicrotask(() => {
        if (!stores.has("comparisons")) req.onupgradeneeded();
        req.onsuccess();
      });
      return req;
    },
  };
}
