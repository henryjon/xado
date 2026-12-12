import assert from "node:assert/strict";
import { settingsPage } from "../dist/requirements-ui.js";
import { indexLibrary } from "../dist/storage.js";
import { fixture } from "./fixture.js";

Deno.test("the home gear opens a menu with just Requirements and Contract presets", async () => {
  const html = await Deno.readTextFile("dist/index.html");
  const buttons = (name) => {
    const nav = html.split('aria-label="' + name + '"')[1].split("</nav>")[0];
    return [...nav.matchAll(/<button id="([^"]+)"/g)].map((match) => match[1]);
  };
  assert.ok(buttons("Home").includes("settings"));
  assert.ok(!buttons("Home").some((id) => ["requirements", "presets"].includes(id)));
  assert.deepEqual(buttons("Settings"), ["requirements", "presets"]);
  assert.match(html, /src="\.\/settings\.svg"/);
  assert.equal(html.match(/type="file"/g).length, 1);
  assert.match(html, /type="file" id="backup-file"/);
});

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  get all() {
    return [this, ...this.children.flatMap((c) => c.all)];
  }
}

Deno.test("each settings page shows only its own editor and never offers a file picker", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    const root = new Element("section");
    for (const route of ["#requirements", "#presets"]) {
      settingsPage(root, indexLibrary(data), {}, route);
      assert.ok(!root.all.some((el) => el.tag === "input" || el.tag === "button"));
    }
    data.info.settings = {
      rules: [{
        name: "Rule A",
        description: "",
        tags: ["sample"],
        decks: [],
        outside: false,
        detector: "manual",
        implies: [],
      }],
      presets: [{ label: "Preset B", entropy: 3, available: [], unavailable: [], bounds: [] }],
      homes: [],
      historical: [],
    };
    const index = indexLibrary(data);
    const labels = () => root.all.map((el) => el.textContent);
    settingsPage(root, index, {}, "#requirements");
    assert.ok(labels().includes("New requirement") && labels().includes("Rule A"));
    assert.ok(!labels().includes("New preset") && !labels().includes("Preset B · 3 bits"));
    settingsPage(root, index, {}, "#presets");
    assert.ok(labels().includes("New preset") && labels().includes("Preset B · 3 bits"));
    assert.ok(!labels().includes("New requirement") && !labels().includes("Rule A"));
  } finally {
    globalThis.document = previous;
  }
});
