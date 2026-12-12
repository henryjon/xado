import assert from "node:assert/strict";
import { backup, parseBackup } from "../dist/storage.js";

const root = "https://xado.test/";
const source = await Deno.readTextFile("dist/sw.js");

// Run the generated worker with real Cache Storage. Only the browser event
// dispatcher and the network are replaced. Isolate this run from other caches.
const prefix = crypto.randomUUID() + "-";
const store = {
  open: (name) => caches.open(prefix + name),
  delete: (name) => caches.delete(prefix + name),
  keys: async () =>
    (await caches.keys()).filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length)),
};

function worker(fetchFile, script = source) {
  const handlers = {};
  const context = {
    addEventListener: (event, callback) => handlers[event] = callback,
    registration: { scope: root },
    clients: { claim() {} },
    skipWaiting() {},
  };
  new Function("self", "caches", "fetch", script)(context, store, fetchFile);

  function fire(event, properties = {}) {
    let promise;
    handlers[event]({ ...properties, waitUntil: (value) => promise = value });
    assert.ok(promise, "must keep the service worker alive for " + event);
    return promise;
  }
  return {
    install: () => fire("install"),
    activate: () => fire("activate"),
    async ready() {
      let result;
      await fire("message", {
        data: "check-files",
        ports: [{ postMessage: (value) => result = value }],
      });
      return result;
    },
    request(path) {
      let response;
      handlers.fetch({
        request: new Request(new URL(path, root)),
        respondWith: (p) => response = p,
      });
      return response;
    },
  };
}

function online(url) {
  const name = new URL(url).pathname.slice(1) || "index.html";
  return new Response(Deno.readFileSync("dist/" + name));
}

function offline() {
  throw new Error("Network disabled");
}

Deno.test("offline restart, missing file, repair and interrupted update", async () => {
  try {
    const first = worker(online);
    await first.install();
    await first.activate();
    assert.equal(await first.ready(), true);
    const [cache] = await store.keys();
    const cold = worker(offline);
    assert.equal(await cold.ready(), true);
    for await (const file of Deno.readDir("dist")) {
      if (file.name === "sw.js") continue;
      const response = await cold.request(file.name);
      assert.ok(response?.ok, file.name);
      assert.deepEqual(await response.bytes(), await Deno.readFile("dist/" + file.name));
    }
    assert.match(await (await cold.request("/?launch=1")).text(), /welcome to <span>xado/);
    assert.equal(cold.request("https://other.test/"), undefined);
    assert.equal(cold.request("/something-else"), undefined);

    await (await store.open(cache)).delete(root + "plane.svg");
    assert.equal(await cold.ready(), false);
    assert.equal(await worker(online).ready(), true);
    assert.equal(await cold.ready(), true);

    const changed = source.replace(cache, "xado-shell-next");
    const broken = worker(
      (url) =>
        url.endsWith("style.css")
          ? new Response("Oops", { headers: { "Content-Type": "text/html" } })
          : online(url),
      changed,
    );
    await assert.rejects(broken.install(), /style.css/);
    assert.equal(await cold.ready(), true);
    const next = worker(online, changed);
    await next.install();
    await next.activate();
    assert.deepEqual(await store.keys(), ["xado-shell-next"]);
    assert.equal(await worker(offline, changed).ready(), true);
  } finally {
    for (const name of await store.keys()) await store.delete(name);
  }
});

Deno.test("accept an exported ID, reject other data", () => {
  assert.equal(parseBackup(backup("00112233")), "00112233");
  for (const invalid of ["bad", "null", "{}", backup("1"), backup(12345678), backup("1234567x")]) {
    assert.throws(() => parseBackup(invalid));
  }
});
