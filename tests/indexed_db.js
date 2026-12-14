// Minimal asynchronous IndexedDB test double. Commit all object stores together.
export function database(initialVersion = 0) {
  let stores = new Map();
  let version = initialVersion;
  const db = {
    close() {},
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
          if (!table) throw new Error("Missing store " + name);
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
    open(name, target) {
      if (name !== "xado-cards" || target !== 10) throw new Error("Wrong database version");
      const req = { result: db };
      queueMicrotask(() => {
        if (version !== target) {
          let aborted = false;
          req.transaction = {
            abort() {
              aborted = true;
            },
          };
          req.onupgradeneeded({ oldVersion: version });
          if (aborted) {
            req.error = new DOMException("Open aborted", "AbortError");
            return req.onerror();
          }
          version = target;
        }
        req.onsuccess();
      });
      return req;
    },
  };
}
