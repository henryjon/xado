import assert from "node:assert/strict";
import { database } from "./indexed_db.js";
import { fixture, fixtureFolder } from "./fixture.js";
import { indexLibrary, loadLocal, openLibrary, writeLocal } from "../dist/storage.js";

const page = await Deno.readTextFile("dist/index.html");
const entry = page.match(/<script type="module" src="\.\/(js-[a-f0-9]{16}\/startup\.js)"/)[1];

class Element {
  constructor(hidden = false) {
    this.hidden = hidden;
    this.dataset = {};
    this.children = [];
  }
  querySelector(selector) {
    if (selector.startsWith("#mint-")) return this.all.find((el) => el.id === selector.slice(1));
    if (selector === ".table-view") return this.all.find((el) => el.className === "table-view");
    return new Element();
  }
  getBoundingClientRect() {
    return { top: this.top ?? 0 };
  }
  focus() {}
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.onclose?.();
  }
  setAttribute(name, value) {
    this[name] = value;
    if (name === "data-inactive-until") this.dataset.inactiveUntil = value;
  }
  removeAttribute(name) {
    delete this[name];
    if (name === "data-inactive-until") delete this.dataset.inactiveUntil;
  }
  replaceChildren(...children) {
    this.children = children;
  }
  append(...children) {
    this.children = [...this.children, ...children];
  }
  prepend(...children) {
    this.children = [...children, ...this.children];
  }
  before(element) {
    this.previous = element;
  }
  get all() {
    return [this, ...this.children.flatMap((child) => child.all ?? [])];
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
      getElementById: (id) => get(id) ?? get("library-tools").all.find((el) => el.id === id),
      documentElement: new Element(),
      createElement: () => new Element(),
      createDocumentFragment: () => new Element(),
      querySelector: (selector) =>
        selector.startsWith("#") ? get(selector.slice(1)) : new Element(),
      querySelectorAll(selector) {
        assert.equal(selector, "[data-inactive-until]");
        return [...ids.values()].flatMap((el) => el.all.filter((x) => x.dataset.inactiveUntil));
      },
      addEventListener() {},
    },
    navigator: { onLine: false },
    location: { hash: "", reload: () => state.reloads++ },
    history: {
      replaceState(state, _, route) {
        this.state = state;
        location.hash = route || "";
      },
      pushState(state, _, route) {
        this.state = state;
        location.hash = route;
      },
      go(offset) {
        location.hash = this.state.trail.at(offset);
        this.state = null;
        dispatchEvent(new Event("popstate"));
      },
    },
    localStorage: { setItem: (k, v) => storage.set(k, v), getItem: (k) => storage.get(k) },
    scrollTo() {},
    confirm: () => true,
    scrollY: 0,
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

function clickRow(get, key, id) {
  const row = get("rows").all.find((el) => el.dataset[key] === String(id));
  assert.ok(row, key + " " + id);
  get("rows").onclick({ target: { closest: () => row } });
}

async function lockInTree(get) {
  const tool = (label) => get("library-tools").all.find((el) => el.textContent === label);
  const dialog = get("edit-dialog");
  assert.equal(tool("Lockout"), undefined);
  clickRow(get, "folder", 2);
  assert.equal(tool("Touch now"), undefined);
  await tool("Lockout").onclick();
  const picker = dialog.all.find((el) => el.className === "folder-picker");
  assert.equal(picker.all.find((el) => el.className === "folder-selection").textContent, "Child");
  picker.open = true;
  picker.ontoggle();
  assert.deepEqual(
    picker.all.filter((el) => el.className === "folder-choice").map((el) => el.value),
    ["2"],
  );
  dialog.all.find((el) => el.textContent === "Lock for").children[0].value = "2h";
  await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  assert.ok(!dialog.open);
  assert.ok(tool("Active lockouts"));
  const until = Date.now() + 7200000;
  const db = await openLibrary();
  const { library } = await loadLocal(db);
  assert.deepEqual(library.data.info.lockouts, [{
    kind: "folder",
    id: 2,
    setAt: Date.now(),
    until,
  }]);
  assert.equal(library.folders.get(2).metadata, undefined);
  clickRow(get, "folder", 3);
  assert.equal(get("list-title").dataset.inactiveUntil, String(until));
  assert.ok(tool("Folder · Child"));
  assert.ok(!tool("Folder · Child/Nested"));
  await tool("Delete").onclick();
  assert.equal(tool("Active lockouts"), undefined);
  assert.equal(get("list-title").dataset.inactiveUntil, undefined);
  assert.deepEqual((await loadLocal(db)).library.data.info.lockouts, []);
  db.close();
  get("tree").onclick();
}

async function tagInTree(get) {
  clickRow(get, "folder", 2);
  await get("library-tools").all.find((el) => el.textContent === "Edit folder").onclick();
  const dialog = get("edit-dialog");
  dialog.all.find((el) => el.textContent === "Tags · separate with spaces").children[0].value =
    "shared";
  await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  assert.ok(!dialog.open);
  clickRow(get, "folder", 3);
  const panel = get("folder-metadata");
  assert.ok(panel.all.some((el) => el.textContent === "Inherited from Child"));
  assert.ok(panel.all.some((el) => el.className === "tag" && el.textContent === "shared"));
  get("tree").onclick();
}

async function moveInTree(get) {
  assert.match(page, /<button id="move-cards"[^>]*>Move deck<\/button>/);
  assert.equal(document.getElementById("select-cards").textContent, "Select");
  await document.getElementById("select-cards").onclick();
  assert.ok(get("move-cards").disabled);
  clickRow(get, "nid", 2);
  assert.equal(location.hash, "#tree");
  assert.equal(get("selected-count").textContent, "1 selected");
  clickRow(get, "folder", 2);
  assert.ok(get("select-visible").disabled);
  clickRow(get, "folder", 3);
  assert.equal(location.hash, "#tree/3");
  assert.equal(get("selected-count").textContent, "1 selected");
  clickRow(get, "nid", 1);
  assert.equal(get("selected-count").textContent, "2 selected");
  get("move-cards").onclick();
  const dialog = get("edit-dialog");
  assert.ok(dialog.open);
  assert.equal(dialog.all.find((el) => el.className === "move-preview").children.length, 2);
  assert.equal(
    dialog.all.find((el) => el.className === "folder-selection").textContent,
    "Choose folder",
  );
  assert.ok(dialog.all.find((el) => el.type === "submit").disabled);
  await dialog.all.find((el) => el.textContent === "Cancel").onclick();
  assert.equal(get("selected-count").textContent, "2 selected");

  // Reopen the picker and move the top-level and nested cards into Child.
  get("move-cards").onclick();
  const picker = dialog.all.find((el) => el.className === "folder-picker");
  picker.ontoggle();
  picker.all.find((el) => el.className === "folder-choice" && el.value === "2").onclick();
  assert.equal(dialog.all.find((el) => el.type === "submit").textContent, "Move 2 cards");
  await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  assert.ok(!dialog.open && get("selection-tools").hidden);
  assert.equal(location.hash, "#tree/3");
  assert.ok(!get("rows").all.some((el) => el.dataset.nid));
  const db = await openLibrary();
  const { library } = await loadLocal(db);
  db.close();
  assert.deepEqual(library.tree.byId.get(2).cards.map((note) => note.id).sort(), [1, 2]);
  assert.equal(library.tree.byId.get(3).total, 0);
  assert.equal(library.tree.root.cards.length, 0);

  get("tree").onclick();
  clickRow(get, "folder", 2);
  await document.getElementById("select-cards").onclick();
  assert.equal(get("selected-count").textContent, "0 selected");
  clickRow(get, "nid", 1);
  get("cancel-selection").onclick();
  assert.ok(get("selection-tools").hidden);
  clickRow(get, "nid", 1);
  assert.equal(location.hash, "#card/1");
}

async function moveInBrowse(get, paths) {
  get("browse").onclick();
  assert.equal(document.getElementById("select-cards").textContent, "Select");
  await document.getElementById("select-cards").onclick();
  clickRow(get, "nid", 1);
  get("sort").onclick();
  const card = (nid) => get("rows").all.find((el) => el.dataset.nid === String(nid));
  assert.equal(card(1)["aria-pressed"], "true");
  assert.equal(card(2)["aria-pressed"], "false");
  get("search").value = "same";
  get("search").oninput();
  assert.equal(card(1), undefined);
  get("select-visible").onclick();
  assert.equal(get("selected-count").textContent, "2 selected");
  get("select-visible").onclick();
  assert.equal(get("selected-count").textContent, "1 selected");
  clickRow(get, "nid", 2);
  get("move-cards").onclick();
  const dialog = get("edit-dialog");
  const picker = dialog.all.find((el) => el.className === "folder-picker");
  picker.ontoggle();
  const confirm = dialog.all.find((el) => el.type === "submit");
  assert.ok(confirm.disabled);
  picker.all.find((el) => el["aria-label"] === "Expand Child").onclick();
  picker.all.find((el) => el.className === "folder-choice" && el.value === "3").onclick();
  assert.equal(confirm.disabled, false);
  assert.equal(confirm.textContent, "Move 2 cards");
  await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  assert.equal(dialog.open, false);
  assert.equal(location.hash, "#browse");
  assert.ok(get("selection-tools").hidden);
  assert.equal(get("search").value, "same");
  get("search").value = "";
  get("search").oninput();
  assert.deepEqual(paths(), ["Child/Nested", "Child/Nested"]);
  assert.equal(card(1)["aria-pressed"], undefined);
  const db = await openLibrary();
  const { library } = await loadLocal(db);
  db.close();
  assert.equal(library.tree.byId.get(3).total, 2);
  assert.equal(library.pendingClaims.has(1), true);
  assert.equal(library.notes.get(1).body, "Changed offline");
  assert.equal(library.notes.get(1).mint, 15);
  assert.equal(library.tree.root.cards.length, 0);
}

async function fillMissingMint(get) {
  const page = get("workspace");
  const find = (text) => page.all.find((el) => el.textContent === text);
  get("brand").onclick();
  get("competitions").onclick();
  for (let i = 0; i < 250 && !find("1 to set"); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // There is only one active card, so no pair is possible.
  assert.ok(find("1 to set"));
  await find("Mint").onclick();
  assert.equal(location.hash, "#competitions/mint");
  assert.deepEqual(get("path").children.map((el) => el.textContent), ["Home", "Rate"]);
  assert.ok(find("Card · Child/Nested"));
  assert.ok(find("1 remaining"));
  await find("30 min").onclick();
  assert.ok(find("All Mint values are set."));
  get("path").children[1].onclick();
  assert.equal(location.hash, "#competitions");
  for (let i = 0; i < 250 && !find("Tournament uncertainty"); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(find("No tournament has two eligible participants."));
  assert.ok(!find("Mint"));
  const db = await openLibrary();
  const { library } = await loadLocal(db);
  db.close();
  assert.equal(library.notes.get(1).mint, 60);
  assert.equal(library.notes.get(2).mint, 30);
  assert.equal(library.comparisons.size, 0);
}

async function deferredCardSaves(get) {
  const dialog = get("edit-dialog");
  const submit = () => dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  const find = (text) => get("workspace").all.find((el) => el.textContent === text);
  const log = () => get("startup-log").textContent;
  const db = await openLibrary();
  const original = (await loadLocal(db)).library;
  const Worker = globalThis.Worker;
  let starts = 0;
  globalThis.Worker = class extends Worker {
    constructor(...args) {
      starts++;
      super(...args);
    }
  };
  try {
    get("brand").onclick();
    assert.ok(get("rate-badge").hidden);
    get("add").onclick();
    const title = dialog.all.find((el) => el.autofocus);
    title.value = " ";
    await submit();
    assert.ok(dialog.open);
    assert.match(log(), /Add card · failed during update library/);
    title.value = "Secret example";
    await submit();
    assert.ok(!dialog.open);
    assert.ok(!get("rate-badge").hidden);
    const saved = (await loadLocal(db)).library;
    const id = saved.data.notes.find((n) => n.title === title.value).id;
    assert.ok(saved.data.info.priorityPending);
    assert.deepEqual(saved.data.states, original.data.states);
    assert.match(
      log(),
      /Add card · saved in \d+ ms .*IndexedDB wait .*queue writes .*commit .*redraw/,
    );
    get("browse").onclick();
    clickRow(get, "nid", id);
    assert.ok(get("metadata").all.some((el) => /Open Rate/.test(el.textContent)));
    get("title").children[0].onclick();
    dialog.all.find((el) => el.autofocus).value = "Edited private title";
    await submit();
    assert.match(log(), /Edit card · saved in \d+ ms/);
    assert.ok(!log().includes("Secret example") && !log().includes("Edited private title"));
    await get("card-actions").all.find((el) => el.textContent === "Claim").onclick();
    assert.ok(dialog.all.some((el) => /Open Rate/.test(el.textContent)));
    await submit();
    assert.ok(dialog.open);
    const unscored = dialog.all.find((el) => el.className === "switch").children[1];
    unscored.checked = true;
    unscored.onchange();
    await submit();
    assert.ok(!dialog.open);
    const touch = (await loadLocal(db)).library.data.touches.find((t) => t.nid === id);
    assert.equal(touch.score, undefined);
    get("brand").onclick();
    get("contract").onclick();
    assert.ok(!find("Choose a preset"));
    assert.ok(find("Open Rate"));
    assert.equal(starts, 0);
    await find("Open Rate").onclick();
    for (let i = 0; i < 250 && !find("Tournament uncertainty"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(find("Tournament uncertainty"), log());
    assert.equal(starts, 1);
    const after = (await loadLocal(db)).library;
    assert.ok(after.fits.has(id));
    assert.equal(after.data.info.priorityPending, undefined);
    assert.equal(after.comparisons.size, original.comparisons.size);
    assert.match(log(), /Rate · saved in .*Priority fit .*optimise .*factor .*project/);
    get("brand").onclick();
    assert.ok(get("rate-badge").hidden);
    get("contract").onclick();
    assert.ok(find("Choose a preset"));
    get("brand").onclick();
    get("competitions").onclick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(find("Tournament uncertainty"));
    assert.equal(starts, 1);
    await find("Start highest").onclick();
    const rating = find("Draw").onclick();
    assert.ok(get("workspace").all.some((el) => el.className === "rate-progress"));
    await rating;
    assert.match(
      log(),
      /Rate answer · saved in .*Priority fit .*optimise .*factor .*project .*pair search .*IndexedDB wait .*redraw/,
    );
    assert.ok(!log().includes("Edited private title"));
    assert.equal((await loadLocal(db)).library.comparisons.size, original.comparisons.size + 1);
    assert.equal(starts, 3);
  } finally {
    globalThis.Worker = Worker;
    db.close();
  }
}

Deno.test("the built HTML entry opens saved cards and supports individual and group edits offline", async () => {
  using env = browser();
  const data = fixture();
  data.info.settings = { rules: [], presets: [], historical: [], homes: [] };
  data.info.variancePerCard = 100000;
  data.states.push({
    id: 2,
    state: {
      baseline_mean: 0,
      freshness_independent: true,
      covariance_by_parameter: { baseline: { baseline: 1 } },
    },
  });
  data.folders.push(fixtureFolder(3, 2, "xado::Child::Nested"));
  data.notes[0].live = true;
  data.notes[0].title = "Private card";
  data.notes[0].schedules[0].originalFolderId = 3;
  data.notes[1].schedules[0].folderId = 1;
  const at = Date.parse("2026-12-19T10:00:00+01:00");
  const clock = Date.now;
  using _restoreClock = { [Symbol.dispose]: () => Date.now = clock };
  Date.now = () => at + 1000;
  data.touches.push({ at, id: "2/" + at, title: "Test", source: "Xado", nid: 2, score: 1 });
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
  assert.equal(get("live-count").textContent, "2");
  assert.equal(get("competitions")["aria-label"], "Rate");
  assert.equal(get("rate-badge").hidden, true);
  assert.ok(!get("claim"));
  assert.equal(get("today-score").textContent, "0.0000");
  assert.equal(get("result").previous, get("diagnostics"));
  assert.match(log, /database 12/);
  assert.match(log, /Ready/);
  assert.ok(!log.includes("Private card"));

  const page = get("workspace");
  const list = get("live-list");
  await list.all.filter((el) => el.textContent === "Claim")[1].onclick();
  await list.all.find((el) => el.textContent === "50%").onclick();
  await list.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  assert.equal(get("live-count").textContent, "1");
  assert.equal(get("home").hidden, false);
  assert.equal(get("today-score").textContent, "0.5000");
  for (let i = 0; i < 250 && get("competitions")["aria-label"] !== "Rate"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  get("browse").onclick();
  assert.equal(get("column-folder").hidden, false);
  const paths = () =>
    get("rows").all.filter((el) => el.dataset.nid).map((row) => {
      const [name, folder, created] = row.children;
      assert.equal(name.className, "row-name");
      assert.equal(folder.className, "row-folder");
      assert.equal(Date.parse(created.dateTime), Number(row.dataset.nid));
      return folder.textContent;
    });
  assert.deepEqual(paths(), ["No folder", "Child/Nested"]);
  get("sort").onclick();
  assert.deepEqual(paths(), ["Child/Nested", "No folder"]);
  get("search").value = "private";
  get("search").oninput();
  assert.deepEqual(paths(), ["Child/Nested"]);
  const liveTitle = get("rows").all.find((el) => el.className === "row-name");
  assert.equal(liveTitle["aria-description"], "Inactive · Live");
  assert.ok(liveTitle.all.some((el) => el.className === "live-mark"));
  get("tree").onclick();
  assert.equal(get("column-folder").hidden, true);
  assert.ok(!get("rows").all.some((el) => el.className === "row-folder"));

  await lockInTree(get);
  await tagInTree(get);
  await moveInTree(get);
  const dialog = get("edit-dialog");
  const field = (name) => get("metadata").all.find((el) => el["aria-label"] === "Edit " + name);
  const save = () => dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
  assert.equal(get("detail").hidden, false);
  assert.deepEqual(
    get("metadata").all.filter((el) => el.className === "edit-label").map((el) => el.textContent),
    ["Folder", "Tags", "Mint", "Maction", "Notes", "URL", "Domain"],
  );
  assert.equal(get("title").children[0]["aria-description"], "Inactive · Live");
  assert.ok(!get("metadata").all.some((el) => el.id === "card-live"));
  assert.ok(get("metadata").all.some((el) => el.textContent === "Score at touch"));
  assert.ok(!get("card-actions").all.some((el) => el.textContent === "Touch now"));
  await get("card-actions").all.find((el) => el.textContent === "Claim").onclick();
  assert.ok(dialog.all.some((el) => el.textContent === "Score at touch 1"));
  assert.ok(!dialog.all.some((el) => el.textContent === "Time ago"));
  await dialog.all.find((el) => el.textContent === "Cancel").onclick();
  assert.ok(get("metadata").all.some((el) => el.textContent === "Inherited from Child"));
  field("Tags").onclick();
  assert.equal(dialog.all.find((el) => el.autofocus).value, "");
  assert.ok(dialog.all.some((el) => el.className === "tag" && el.textContent === "shared"));
  await dialog.all.find((el) => el.textContent === "Cancel").onclick();
  const cardMint = () =>
    get("metadata").all.find((el) => el.className === "mint-controls").children;
  assert.deepEqual(cardMint().map((b) => b.textContent), ["−", "0 min", "+"]);
  assert.equal(cardMint()[0].disabled, true);
  await cardMint()[2].onclick();
  assert.equal(cardMint()[1].textContent, "1 min");
  assert.equal(location.hash, "#card/1");
  assert.equal(dialog.open, false);
  await cardMint()[0].onclick();
  assert.equal(cardMint()[1].textContent, "0 min");
  field("Mint").onclick();
  const minutes = dialog.all.find((el) => el.name === "mint");
  assert.equal(minutes.value, "0");
  minutes.value = "15";
  await save();
  assert.equal(cardMint()[1].textContent, "15 min");
  get("title").children[0].onclick();
  assert.equal(dialog.all.find((el) => el.autofocus).value, "Private card");
  await dialog.all.find((el) => el.textContent === "Cancel").onclick();
  field("Notes").onclick();
  assert.ok(dialog.open);
  dialog.all.find((el) => el.autofocus).value = "Changed offline";
  await save();
  assert.equal(dialog.open, false);
  assert.equal(location.hash, "#card/1");
  field("Folder").onclick();
  const picker = dialog.all.find((el) => el.className === "folder-picker");
  assert.ok(picker.open);
  picker.ontoggle();
  assert.equal(
    picker.all.find((el) => el.className === "folder-selection").textContent,
    "Child",
  );
  picker.all.find((el) => el.className === "folder-choice" && el.value === "1").onclick();
  await save();
  assert.equal(dialog.open, false);
  assert.deepEqual(get("path").children.map((el) => el.textContent), ["Home", "Tree"]);
  assert.ok(!get("metadata").all.some((el) => el.className === "tag"));
  const reopened = await openLibrary();
  const saved = (await loadLocal(reopened)).library.notes.get(1);
  reopened.close();
  assert.equal(saved.fields.Notes, "Changed offline");
  assert.equal(saved.body, "Changed offline");
  assert.equal(saved.title, "Private card");
  assert.deepEqual(saved.tags, []);
  assert.ok(!("live" in saved));
  assert.equal(saved.schedules[0].folderId, 1);
  assert.equal(saved.schedules[0].originalFolderId, 0);
  await moveInBrowse(get, paths);
  get("data").onclick();
  get("mint").onclick();
  assert.equal(location.hash, "#mint");
  const controls = () => page.all.filter((el) => el.className === "mint-controls");
  const values = () => controls().map((el) => el.children[1].textContent);
  assert.deepEqual(values(), ["15 min", "0 min"]);
  // Simulate the edited row moving up 50px on redraw.
  page.querySelector(".table-view").scrollTop = 200;
  controls()[0].children[2].top = 50;
  await controls()[0].children[2].onclick();
  assert.deepEqual(values(), ["30 min", "0 min"]);
  assert.equal(page.querySelector(".table-view").scrollTop, 150);
  await controls()[0].children[1].onclick();
  assert.ok(dialog.open);
  const duration = dialog.all.find((el) => el.name === "mint");
  assert.equal(duration.value, "30");
  duration.value = "120";
  await save();
  assert.equal(dialog.open, false);
  assert.equal(location.hash, "#mint");
  await controls()[0].children[0].onclick();
  assert.deepEqual(values(), ["60 min", "0 min"]);
  const table = page.all.find((el) => el.className === "mint-table");
  table.children[1].children[0].onclick();
  assert.equal(location.hash, "#card/1");
  await fillMissingMint(get);
  await deferredCardSaves(get);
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
