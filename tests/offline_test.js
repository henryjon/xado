import assert from "node:assert/strict";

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
        ports: [{ postMessage: (value) => result = value.result }],
      });
      return result;
    },
    request(path, method = "GET") {
      let response;
      handlers.fetch({
        request: new Request(new URL(path, root), { method }),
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

async function* assets(dir = "") {
  for await (const file of Deno.readDir("dist/" + dir)) {
    if (file.isDirectory) yield* assets(dir + file.name + "/");
    else if (file.name !== "sw.js") yield dir + file.name;
  }
}

Deno.test("startup uses the last theme before painting and tolerates blocked storage", async () => {
  const html = await Deno.readTextFile("dist/index.html");
  assert.match(html, /<script src="\.\/theme\.js"><\/script>[\s\S]*?<link rel="stylesheet"/);
  const initialize = new Function(
    "document",
    "localStorage",
    await Deno.readTextFile("dist/theme.js"),
  );
  const start = (getItem) => {
    const dataset = {};
    initialize({ documentElement: { dataset } }, { getItem });
    return dataset.theme ?? "light";
  };
  assert.equal(start((key) => key === "xado-theme" ? "dark" : null), "dark");
  assert.equal(start(() => "light"), "light");
  assert.equal(start(() => null), "light");
  assert.equal(
    start(() => {
      throw new Error("Storage unavailable");
    }),
    "light",
  );
});

Deno.test("offline restart, missing file, repair and interrupted update", async () => {
  try {
    const first = worker(online);
    await first.install();
    await first.activate();
    assert.equal(await first.ready(), true);
    const [cache] = await store.keys();
    const cold = worker(offline);
    assert.equal(await cold.ready(), true);
    for await (const file of assets()) {
      const response = await cold.request(file);
      assert.ok(response?.ok, file);
      assert.deepEqual(await response.bytes(), await Deno.readFile("dist/" + file));
    }
    assert.match(await (await cold.request("/?launch=1")).text(), /id="rows"/);
    assert.equal(cold.request("https://other.test/"), undefined);
    assert.equal(cold.request("/something-else"), undefined);
    assert.equal(cold.request("/api/sync"), undefined);
    assert.equal(cold.request("/api/sync", "PUT"), undefined);

    await (await store.open(cache)).delete(root + "plane.svg");
    assert.equal(await cold.ready(), false);
    assert.equal(await worker(online).ready(), "repaired");
    assert.equal(await cold.ready(), true);

    const folder = cache.replace("xado-shell-", "js-");
    const actions = root + folder + "/actions.js";
    const page = await (await cold.request("/")).text();
    assert.ok(page.includes("./" + folder + "/startup.js"));
    assert.equal(cold.request("/actions.js"), undefined);
    assert.equal(cold.request("/js-previous/actions.js"), undefined);
    // A cached HTTP 200 from before withTotalVariance was exported used to
    // pass verification but stop the entire module graph from loading.
    const stale = () => new Response("export function button() {}");
    await (await store.open(cache)).put(actions, stale());
    assert.equal(await cold.ready(), false);
    assert.equal(await worker(online).ready(), "repaired");
    assert.match(
      await (await cold.request(actions)).text(),
      /export async function withTotalVariance/,
    );
    assert.equal(await cold.ready(), true);

    const changed = source.replace(cache, "xado-shell-next");
    const mixed = worker((url) => url === actions ? stale() : online(url), changed);
    await assert.rejects(mixed.install(), /actions\.js/);
    assert.equal(await cold.ready(), true);
    const oldPage = worker((url) => url === root ? new Response("Old home") : online(url), changed);
    await assert.rejects(oldPage.install(), /Could not download/);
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
