// Minimal asynchronous IndexedDB test double. Commit all object stores together.
export function database(initialVersion = 0, records = {}) {
  let stores = new Map(
    Object.entries(records).map((
      [name, rows],
    ) => [name, new Map(rows.map((row) => [row.id, structuredClone(row)]))]),
  );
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
          queueMicrotask(() => tx.onabort?.());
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
            set name(next) {
              if (tables.has(next)) throw new Error("Existing store");
              tables.delete(name);
              tables.set(next, table);
              name = next;
            },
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
      if (name !== "xado-cards" || ![9, 10].includes(target)) {
        throw new Error("Wrong database version");
      }
      const req = { result: db };
      queueMicrotask(() => {
        if (version !== target && version !== 0) {
          req.transaction = db.transaction([], "readwrite");
          req.transaction.onabort = () => {
            req.error = new DOMException("Open aborted", "AbortError");
            req.onerror();
          };
          req.transaction.oncomplete = () => {
            version = target;
            req.onsuccess();
          };
          try {
            req.onupgradeneeded({ oldVersion: version });
          } catch {
            req.transaction.abort();
          }
          return;
        }
        if (version === 0) {
          req.onupgradeneeded({ oldVersion: version });
          version = target;
        }
        req.onsuccess();
      });
      return req;
    },
  };
}
