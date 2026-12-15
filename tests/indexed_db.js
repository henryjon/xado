// Minimal asynchronous IndexedDB test double. Commit all object stores together.
export function database(initialVersion = 0, initial = {}) {
  let stores = new Map(
    Object.entries(initial).map((
      [name, rows],
    ) => [name, new Map(rows.map((row) => [row.id, structuredClone(row)]))]),
  );
  let version = initialVersion;
  const db = {
    get version() {
      return version;
    },
    get objectStoreNames() {
      const names = [...stores.keys()];
      names.contains = (name) => stores.has(name);
      return names;
    },
    deleteObjectStore(name) {
      stores.delete(name);
    },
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
          clearTimeout(timer);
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
      const timer = setTimeout(() => {
        if (tx.aborted) return;
        if (mode === "readwrite") stores = tables;
        tx.oncomplete();
      }, 0);
      return tx;
    },
  };
  return {
    failUpgradeCommit: false,
    get version() {
      return version;
    },
    rows(name) {
      return structuredClone([...stores.get(name).values()]);
    },
    open(name, target = version || 1) {
      if (name !== "xado-cards") throw new Error("Wrong database name");
      const req = { result: db };
      queueMicrotask(() => {
        if (version > target) {
          req.error = new DOMException("Database is newer", "VersionError");
          return req.onerror();
        }
        if (version === target) return req.onsuccess();
        const previous = stores;
        stores = structuredClone(stores);
        const tx = req.transaction = db.transaction([], "versionchange");
        tx.onabort = () => {
          stores = previous;
          req.error = new DOMException("Open aborted", "AbortError");
          req.onerror();
        };
        tx.oncomplete = () => {
          if (this.failUpgradeCommit) return tx.abort();
          version = target;
          req.onsuccess();
        };
        req.onupgradeneeded({ oldVersion: version });
      });
      return req;
    },
  };
}
