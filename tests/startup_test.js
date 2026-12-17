import assert from "node:assert/strict";
import { database } from "./indexed_db.js";
import { fixture } from "./fixture.js";
import { indexLibrary, loadLocal, openLibrary, writeLocal } from "../dist/storage.js";

const page = await Deno.readTextFile("dist/index.html");
const entry = page.match(/<script type="module" src="\.\/(js-[a-f0-9]{16}\/startup\.js)"/)[1];

class Element {
  constructor(hidden = false) {
    this.hidden = hidden;
    this.dataset = {};
  }
  querySelector() {
    return new Element();
  }
  setAttribute(name, value) {
    this[name] = value;
  }
  replaceChildren(...children) {
    this.children = children;
  }
  append(...children) {
    this.children = [...this.children ?? [], ...children];
  }
  before(element) {
    this.previous = element;
  }
}

function browser() {
  const ids = new Map(
    [...page.matchAll(/<[^>]+ id="([\w-]+)"[^>]*>/g)].map(([tag, id]) => [
      id,
      new Element(tag.includes("hidden")),
    ]),
  );
  const get = (id) => ids.get(id);
  const storage = new Map();
  const state = { reloads: 0 };
  const globals = {
    document: {
      getElementById: get,
      documentElement: new Element(),
      createElement: () => new Element(),
      querySelector: (selector) =>
        selector.startsWith("#") ? get(selector.slice(1)) : new Element(),
      addEventListener() {},
    },
    navigator: { onLine: false },
    location: { hash: "", reload: () => state.reloads++ },
    history: {},
    localStorage: { setItem: (k, v) => storage.set(k, v), getItem: (k) => storage.get(k) },
    scrollTo() {},
    getComputedStyle: () => ({ backgroundColor: "white" }),
    setInterval() {},
    indexedDB: database(),
  };
  const restore = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  return { get, storage, state, [Symbol.dispose]: () => restore.forEach((f) => f()) };
}

Deno.test("the built HTML entry loads real app modules and opens saved cards offline", async () => {
  using env = browser();
  const data = fixture();
  data.notes[0].live = true;
  data.notes[0].title = "Private card";
  const db = await openLibrary();
  await writeLocal(db, await loadLocal(db), indexLibrary(data), null);
  db.close();
  await import(new URL("../dist/" + entry, import.meta.url).href);
  const { get } = env;
  for (let i = 0; i < 250 && get("competitions")["aria-label"] !== "Rate"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const log = get("startup-log").textContent;
  assert.equal(get("home").hidden, false, log);
  assert.equal(get("loading").hidden, true);
  assert.equal(get("total").textContent, "2");
  assert.equal(get("live-count").textContent, "1");
  assert.equal(get("competitions")["aria-label"], "Rate");
  assert.equal(get("rate-badge").hidden, true);
  assert.equal(get("result").previous, get("diagnostics"));
  assert.match(log, /database 10/);
  assert.match(log, /Ready/);
  assert.ok(!log.includes("Private card"));
});

Deno.test("a missing export leaves offline repair and private diagnostics working", async () => {
  using env = browser();
  const source = await Deno.readTextFile("dist/" + entry);
  const run = new Function(
    "load",
    source.replaceAll("import.meta.url", JSON.stringify("https://xado.test/" + entry))
      .replaceAll("import(", "load(").replace("void start();", "return start();"),
  );
  let repair;
  await run((url) => {
    if (url === "./offline.js") {
      return Promise.resolve({ startOffline: (_, done) => repair = done });
    }
    return Promise.reject(
      new SyntaxError("Importing binding name 'withTotalVariance' is not found. Private card"),
    );
  });
  const { get, storage, state } = env;
  assert.equal(get("startup-retry").hidden, false);
  assert.equal(get("diagnostics").hidden, false);
  const issue = storage.get("xado-last-startup-issue");
  assert.match(issue, /SyntaxError · missing withTotalVariance/);
  assert.ok(!issue.includes("Private card"));
  assert.equal(indexedDB.version, 0);
  assert.equal(state.reloads, 0);
  repair();
  assert.equal(state.reloads, 1);
});
