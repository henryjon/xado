import assert from "node:assert/strict";
import { competitionsView, rateBadge, ratePage, rateShortcut } from "../dist/competitions-ui.js";
import { answer, problem } from "../dist/competitions.js";
import { fit, setFitLog, tournamentRankings, withTotalVariance } from "../dist/actions.js";
import { renderActivity } from "../dist/activity.js";
import { itemScore } from "../dist/contract.js";
import { mintDetails, mintPage, mintRateView } from "../dist/mint-ui.js";
import { contractView, priorityTablePage } from "../dist/contract-ui.js";
import {
  cardActions,
  cardViews,
  edit,
  editCardField,
  moveCardsDialog,
  newFolder,
  touchButtons,
} from "../dist/edit-ui.js";
import { settingsPage } from "../dist/requirements-ui.js";
import { statisticsView } from "../dist/statistics.js";
import { varianceChart } from "../dist/rate-chart.js";
import { liveCardsView } from "../dist/claim-ui.js";
import { indexLibrary, updateParameters } from "../dist/storage.js";
import { editCard, editFolder, ensureFolder, setRecurring } from "../dist/editor.js";
import {
  folderParameters,
  priorityReading,
  ratingReadout,
  recurringSwitch,
} from "../dist/parameters-ui.js";
import { itemRecurrence } from "../dist/parameters.js";
import { labels } from "../dist/model.js";
import {
  cardScoreFormat,
  detailFields,
  folderBreadcrumbs,
  markTitle,
  refreshActivity,
  webLink,
} from "../dist/ui.js";
import { cardFolder } from "../dist/tree.js";
import { claimTouch } from "../dist/editor.js";
import { addPending, awaiting, fixture, fixtureFolder, withPriorities } from "./fixture.js";

function renderLiveCards(count, list, index, actions) {
  liveCardsView(count, list, actions)(index);
}

Deno.test("Home places Gaps after Contract and has distinct Tree and Browse icons", async () => {
  const html = await Deno.readTextFile("dist/index.html");
  const buttons = (name) => {
    const nav = html.split('aria-label="' + name + '"')[1].split("</nav>")[0];
    return [...nav.matchAll(/<button id="([^"]+)"/g)].map((match) => match[1]);
  };
  assert.deepEqual(buttons("Home"), [
    "add",
    "contract",
    "gaps",
    "competitions",
    "tree",
    "browse",
    "data",
    "statistics",
    "settings",
  ]);
  assert.match(
    html,
    /<button id="tree" class="paper">\s*<img src="\.\/folder\.svg"[^>]*>Tree\s*<\/button>/,
  );
  assert.match(
    html,
    /<button id="browse" class="paper">\s*<img src="\.\/cards\.svg"[^>]*>Browse\s*<\/button>/,
  );
  assert.equal(html.match(/id="browse"/g).length, 1);
  assert.match(html, /Today’s score <strong id="today-score">0\.0000</);
  const home = html.split('aria-label="Home"')[1].split("</nav>")[0];
  assert.match(
    home,
    /<details id="home-live">\s*<summary>Live cards<span class="live-mark" aria-hidden="true">/,
  );
  assert.match(home, /<span id="live-count">0<\/span><\/summary>\s*<div id="live-list">/);
  assert.ok(!html.includes('id="back"'));
  assert.match(html, /<button id="competitions"[^>]*>\s*<img [^>]+>Rate\s*<span id="rate-badge"/);
  assert.ok(!home.includes('id="claim"'));
  assert.deepEqual(buttons("Data"), ["tables", "comparisons", "mint"]);
  assert.deepEqual(buttons("Settings"), ["requirements", "presets", "parameters", "appearance"]);
  assert.match(html, /<button id="presets" class="paper">\s*<img [^>]+>Contract\s*<\/button>/);
  assert.match(html, /src="\.\/settings\.svg"/);
  assert.equal(html.match(/type="file"/g).length, 1);
  assert.match(html, /type="file" id="backup-file"/);
});

class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
  }
  append(...children) {
    this.children.push(...children);
  }
  prepend(...children) {
    this.children.unshift(...children);
  }
  focus() {
    this.focused = true;
  }
  getBoundingClientRect() {
    return { top: 0 };
  }
  querySelector(selector) {
    if (selector.startsWith("#mint-")) return this.all.find((el) => el.id === selector.slice(1));
    if (selector === ".table-view") return this.all.find((el) => el.className === "table-view");
    assert.equal(selector, '[aria-pressed="true"]');
    return this.all.find((el) => el["aria-pressed"] === "true") ?? null;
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
  get all() {
    return [this, ...this.children.flatMap((c) => c.all ?? [])];
  }
}

function selectionIn(dialog) {
  return dialog.all.find((el) => el.className === "folder-selection").textContent;
}

function openFolders(dialog) {
  const picker = dialog.all.find((el) => el.className === "folder-picker");
  picker.open = true;
  picker.ontoggle();
  return picker;
}

function folderChoices(picker) {
  return picker.all.filter((el) => el.className === "folder-choice").map((
    el,
  ) => [el.value, el.textContent]);
}

function chooseFolder(dialog, id, ...ancestors) {
  const picker = openFolders(dialog);
  for (const name of ancestors) {
    picker.all.find((el) => el["aria-label"] === "Expand " + name).onclick();
  }
  picker.all.find((el) => el.className === "folder-choice" && el.value === String(id)).onclick();
  assert.equal(picker.open, false);
}

async function createInPicker(dialog, parent, name) {
  const picker = openFolders(dialog);
  const caption = parent ? "New folder in " + parent : "New folder at top level";
  await picker.all.find((el) => el["aria-label"] === caption).onclick();
  const editor = picker.all.find((el) => el.className === "folder-create");
  editor.all.find((el) => el.tag === "input").value = name;
  await editor.all.find((el) => el.textContent === "Create folder").onclick();
  return editor;
}

Deno.test("card shows ± 1 SD at the source's touch age and updates both values together", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    const day = 86400000;
    const state = data.states[0].state;
    // Baseline and the first weight share exactly the same random component.
    // The fixture uses a one-day timescale, different from the fitter's default.
    const loadings = [1, 1, 0, 0, 0, 0];
    state.covariance_by_parameter = Object.fromEntries(labels.map((label, i) => [
      label,
      Object.fromEntries(labels.map((key, j) => [key, loadings[i] * loadings[j]])),
    ]));
    data.notes[0].recurring = true;
    const index = indexLibrary(data);
    const value = priorityReading(index, index.folders.get(2), index.notes.get(1), day);
    const readout = ratingReadout(value);
    const [number, uncertainty] = readout.el.children;
    assert.equal(number.tag, "strong");
    assert.equal(uncertainty.tag, "small");
    assert.equal(number.textContent, "2.0000");
    assert.equal(uncertainty.textContent, "± 0.00");
    readout.refresh(2 * day);
    assert.equal(number.textContent, "2.6321");
    assert.equal(uncertainty.textContent, "± 0.63");
    assert.match(uncertainty.title, /1 SD = 0.6321/);
    assert.match(uncertainty["aria-label"], /one standard deviation/);

    // A child inherits both estimates from the folder, even when it has a
    // previous direct fit and its own, more recent touch.
    data.folders[1].parameters.branch = "one";
    data.folders[1].metadata = {
      ...structuredClone(data.notes[0]),
      id: 8,
      touches: [],
    };
    data.states.push({ id: 8, state });
    const shared = indexLibrary(data);
    const inherited = priorityReading(shared, shared.folders.get(2), shared.notes.get(1), day);
    assert.equal(inherited.display, "2.9991");
    assert.equal(ratingReadout(inherited).el.children[1].textContent, "± 1.00");
    assert.equal(inherited.origin, "Inherited from Child");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("constant ratings use baseline SD and unavailable uncertainty is never shown as zero", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const index = indexLibrary(fixture());
    const card = (id) => {
      const value = priorityReading(index, index.folders.get(2), index.notes.get(id));
      return ratingReadout(value).el.children.map((el) => el.textContent);
    };
    const state = index.fits.get(1).state;
    assert.deepEqual(card(1), ["3.0000"]);
    assert.deepEqual(card(2), ["Unrated"]);
    state.covariance_by_parameter = { baseline: { baseline: .04 } };
    assert.deepEqual(card(1), ["3.0000", "± 0.20"]);
    state.covariance_by_parameter = { baseline: { baseline: .004 ** 2 } };
    assert.deepEqual(card(1), ["3.0000", "± <0.01"]);
    index.notes.get(1).recurring = true;
    assert.equal(card(1).length, 1);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("card breadcrumbs follow Tree to the containing folder, including original placements", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Inside"),
      fixtureFolder(4, null, "Filtered"),
    );
    data.notes[0].schedules[0] = {
      ...data.notes[0].schedules[0],
      folderId: 4,
      originalFolderId: 3,
    };
    data.notes[1].schedules[0].folderId = 1;
    const index = indexLibrary(data);
    const routes = [];
    const buttons = (id) =>
      folderBreadcrumbs(
        cardFolder(index.tree, index.notes.get(id)),
        (route) => routes.push(route),
      );
    const path = buttons(1);
    assert.deepEqual(path.map((el) => el.textContent), ["Tree", "Child", "Inside"]);
    for (const el of path) el.onclick();
    assert.deepEqual(routes, ["#tree", "#tree/2", "#tree/3"]);
    assert.deepEqual(buttons(2).map((el) => el.textContent), ["Tree"]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("card Scores always show three decimal places without exponents", () => {
  for (
    const [value, expected] of [
      [1, "1.000"],
      [1.23456, "1.235"],
      [0.002, "0.002"],
      [1e-10, "0.000"],
      [Number.MIN_VALUE, "0.000"],
      [1e21, "1000000000000000000000.000"],
    ]
  ) assert.equal(cardScoreFormat.format(value), expected);
  assert.match(cardScoreFormat.format(Number.MAX_VALUE), /^\d+\.000$/);
});

Deno.test("Statistics fits only the daily bars and keeps both charts interactive", () => {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  try {
    const root = new Element("div");
    const now = new Date(2026, 11, 15, 11).getTime();
    const touches = [
      { at: now - 36 * 3600000, score: 2, title: "First item" },
      { at: now, score: .25, title: "Last item" },
    ];
    const render = statisticsView(root, {});
    render({ sources: new Map(), data: { touches } }, now);
    root.all.find((el) => el.textContent === "2d").onclick();
    const plots = root.all.filter((el) => el.role === "slider");
    assert.equal(plots.length, 2);
    const [cumulative, daily] = plots;
    const [recentHeading, dayHeading] = root.all.filter((el) => el.className === "chart-heading");
    const headline = (heading) => heading.children[1].children.map((el) => el.textContent);
    assert.deepEqual(headline(dayHeading), ["0.25", "Today"]);
    assert.deepEqual(headline(recentHeading), ["2.25", "Total Score"]);
    assert.equal(daily.all.filter((el) => el.tag === "rect").length, 30);
    const trend = daily.all.find((el) => el.class === "chart-trend");
    assert.equal(trend.tag, "line");
    assert.equal(trend.x1, "10");
    assert.equal(trend.x2, "590");
    const zero = Number(daily.all.find((el) => el.tag === "rect").y);
    assert.ok(160 >= Number(trend.y1) && Number(trend.y1) > zero);
    assert.ok(zero > Number(trend.y2) && Number(trend.y2) >= 0);
    assert.ok(!cumulative.all.some((el) => el.class === "chart-trend"));
    assert.ok(root.all.some((el) => el.textContent?.startsWith("Best fit = ")));
    assert.ok(root.all.some((el) => el.textContent === "Day 0 = 16 Nov"));
    const line = cumulative.all.find((el) => el.tag === "path" && el.fill === "none");
    assert.match(line.d, /^M0 160 H150 V[\d.]+ H600 V[\d.]+ H600$/);
    const title = root.all.find((el) => el.className === "chart-item");
    assert.equal(title.textContent, "Last item");
    assert.match(cumulative["aria-valuetext"], /Last item, Score 2\.25$/);
    const graph = cumulative.all.find((el) => el.tag === "svg");
    graph.getBoundingClientRect = () => ({ left: 30, width: 300 });
    cumulative.onpointerdown({ clientX: 180 });
    assert.equal(title.textContent, "First item");
    assert.match(cumulative["aria-valuetext"], /First item, Score 2$/);
    cumulative.onkeydown({ key: "Home", preventDefault() {} });
    assert.equal(title.textContent, "No scored touch yet");
    assert.match(cumulative["aria-valuetext"], /Score 0$/);
    assert.match(daily["aria-valuetext"], /Score 0\.25$/);
    daily.onkeydown({ key: "ArrowLeft", preventDefault() {} });
    assert.match(daily["aria-valuetext"], /Score 0$/);
    assert.deepEqual(headline(dayHeading), ["0", "14 Dec"]);
    daily.all.find((el) => el.tag === "svg").getBoundingClientRect = graph.getBoundingClientRect;
    daily.onpointerdown({ clientX: 305 });
    assert.deepEqual(headline(dayHeading), ["2", "13 Dec"]);
    assert.deepEqual(headline(recentHeading), ["2.25", "Total Score"]);
    render({ sources: new Map(), data: { touches: [touches[0]] } }, now);
    assert.deepEqual(headline(dayHeading), ["0", "Today"]);
    assert.ok(root.all.some((el) => el.class === "chart-trend"));
    assert.ok(!root.all.some((el) => el.textContent === "No scored touches in this period."));
    render({ sources: new Map(), data: { touches: [{ at: now }] } }, now);
    assert.ok(!root.all.some((el) => el.class === "chart-trend"));
    assert.equal(
      root.all.filter((el) => el.textContent === "No scored touches in this period.").length,
      2,
    );
    assert.ok(!root.all.some((el) => /NaN|Infinity/.test(el.d)));
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Cumulative Score defaults to local midnight and marks today's daily fit on both scales", () => {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  try {
    const root = new Element("div");
    const render = statisticsView(root, {});
    const now = new Date(2026, 11, 15, 12).getTime();
    const touches = Array.from({ length: 30 }, (_, i) => ({
      at: new Date(2026, 11, 15 - i, 3).getTime(),
      score: i ? 10 : 1,
      title: "Item " + i,
    }));
    const index = { sources: new Map(), data: { touches } };
    render(index, now);
    const group = root.all.find((el) => el["aria-label"] === "Cumulative Score period");
    const [today, two, week, month] = group.children;
    assert.deepEqual(group.children.map((el) => el.textContent), ["Today", "2d", "7d", "1m"]);
    const chart = root.all.find((el) => el.className?.endsWith("intraday"));
    const plot = () => chart.all.find((el) => el.role === "slider");
    const line = () => plot().all.find((el) => el.class === "chart-reference");
    const total = () => chart.all.find((el) => el.tag === "strong").textContent;
    const step = () => plot().all.find((el) => el.tag === "path" && el.fill === "none").d;
    assert.equal(today["aria-pressed"], "true");
    assert.equal(total(), "1");
    assert.equal(plot()["aria-valuemax"], String(12 * 3600000));
    assert.match(step(), /^M0 160 H150 /);
    assert.equal(plot().all.find((el) => el.tag === "tspan").textContent, "00:00");
    // OLS at day 29 for 29 days of 10 followed by a day of 1.
    const expected = 10 - 9 * (1 / 30 + 14.5 ** 2 / 2247.5);
    const checkLine = () => {
      assert.equal(line().x1, "0");
      assert.equal(line().x2, "600");
      assert.equal(line().y1, line().y2);
      const top = Number(
        plot().all.find((el) => el.className === "chart-scale").children[0].textContent,
      );
      assert.ok(Math.abs((1 - Number(line().y1) / 160) * top - expected) < 1e-10);
      assert.ok(
        chart.all.some((el) =>
          el.textContent === "Daily fit for today · " + expected.toPrecision(5)
        ),
      );
    };
    checkLine();
    const perTouch = chart.all.find((el) => el.textContent === "Per touch");
    perTouch.onclick();
    assert.match(step(), /^M0 160 H300 /);
    checkLine();
    for (const [button, sum] of [[two, "11"], [week, "61"], [month, "291"]]) {
      button.onclick();
      assert.equal(button["aria-pressed"], "true");
      assert.equal(today["aria-pressed"], "false");
      assert.equal(perTouch["aria-pressed"], "true");
      assert.equal(total(), sum);
      assert.equal(line(), undefined);
      assert.ok(!chart.all.some((el) => el.className === "chart-fit-label"));
    }
    render(index, now + 60000);
    assert.equal(month["aria-pressed"], "true");
    today.onclick();
    checkLine();
    chart.all.find((el) => el.textContent === "Clock").onclick();
    const midnight = new Date(2026, 11, 16).getTime();
    render(index, midnight);
    assert.equal(total(), "0");
    assert.equal(plot()["aria-valuemax"], "0");
    assert.ok(line() && Number(line().y1) < 160);
    assert.ok(!/NaN|Infinity/.test(step()));
    render({ sources: new Map(), data: { touches: [touches[28]] } }, midnight);
    assert.ok(Number(line().y1) > Number(step().split(" ")[1]));
    assert.ok(Number(line().y1) <= 160);
    render({ sources: new Map(), data: { touches: [] } }, midnight);
    assert.equal(line(), undefined);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Cumulative Score links every step to its item on both x-axis scales", () => {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  try {
    const root = new Element("div");
    const render = statisticsView(root, {});
    const now = new Date(2026, 11, 15, 12).getTime();
    const middle = now - 24 * 3600000;
    const touches = [
      { at: middle, score: 2, title: "First at noon" },
      { at: middle - 20_000, score: 1, title: "Earlier title", nid: 1 },
      { at: middle, score: 4, title: "Deleted item", nid: 99 },
      { at: now - 1, title: "Unscored" },
    ];
    const index = { sources: new Map(), data: { touches } };
    render(index, now);
    root.all.find((el) => el.textContent === "2d").onclick();
    const [clock, perTouch] = root.all.find((el) => el.className === "chart-controls").children;
    const plot = () => root.all.find((el) => el.role === "slider");
    const cursor = () => plot().all.find((el) => el.class === "chart-cursor").x1;
    const graph = () => plot().all.find((el) => el.tag === "svg");
    const readout = () => root.all.find((el) => el.className === "chart-readout");
    const check = (title, score) => {
      assert.equal(readout().all.find((el) => el.className === "chart-item").textContent, title);
      assert.equal(readout().children.at(-1).textContent, String(score));
      assert.ok(plot()["aria-valuetext"].endsWith(title + ", Score " + score));
    };
    assert.equal(clock["aria-pressed"], "true");
    graph().getBoundingClientRect = () => ({ left: 0, width: 600 });
    // Just before the simultaneous touches, rounding to the minute would select both early.
    plot().onpointermove({ clientX: 299.97 });
    check("Earlier title", 1);
    plot().onpointermove({ clientX: 300 });
    check("Deleted item", 7);
    perTouch.onclick();
    assert.equal(clock["aria-pressed"], "false");
    assert.equal(perTouch["aria-pressed"], "true");
    assert.equal(plot()["aria-valuemax"], "3");
    const line = graph().all.find((el) => el.tag === "path" && el.fill === "none");
    assert.match(line.d, /^M0 160 H150 V[\d.]+ H300 V[\d.]+ H450 V[\d.]+ H600$/);
    const ticks = () =>
      plot().all.filter((el) => el.tag === "text").map(({ children: [time, day] }) => {
        assert.equal(time.x, day.x);
        return [time.x, time.textContent, day.textContent];
      });
    assert.deepEqual(ticks(), [
      ["0%", "12:00", "13 Dec"],
      ["25%", "11:59", "14 Dec"],
      ["50%", "12:00", "14 Dec"],
      ["75%", "12:00", "14 Dec"],
      ["100%", "12:00", "15 Dec"],
    ]);
    check("Deleted item", 7);
    assert.equal(cursor(), "450");
    graph().getBoundingClientRect = () => ({ left: 20, width: 300 });
    plot().onpointerdown({ clientX: 120 });
    check("Earlier title", 1);
    assert.equal(cursor(), "150");
    plot().onpointermove({ clientX: 170 });
    check("First at noon", 3);
    assert.match(plot()["aria-valuetext"], /^14 Dec, 12:00 · Touch 2,/);
    assert.equal(cursor(), "300");
    const key = (key) => plot().onkeydown({ key, preventDefault() {} });
    key("ArrowRight");
    check("Deleted item", 7);
    key("ArrowLeft");
    check("First at noon", 3);
    key("Home");
    check("No scored touch yet", 0);
    assert.match(plot()["aria-valuetext"], /^13 Dec, 12:00,/);
    key("End");
    check("Deleted item", 7);

    // Keep the selected scale on a periodic refresh, even as touches fall out of the window.
    render(index, now + 60_000);
    assert.equal(plot()["aria-valuemax"], "3");
    render(index, now + 24 * 3600000 + 1);
    assert.equal(plot()["aria-valuemax"], "0");
    assert.deepEqual(ticks(), [["0%", "12:00", "14 Dec"], ["100%", "12:00", "16 Dec"]]);
    assert.ok(!plot().all.some((el) => /NaN|Infinity/.test(el.d)));
    check("No scored touches in this period.", 0);
    render({ sources: new Map(), data: { touches: [touches[0]] } }, now);
    assert.equal(cursor(), "300");
    assert.deepEqual(ticks()[1], ["50%", "12:00", "14 Dec"]);
    check("First at noon", 2);
    clock.onclick();
    assert.equal(clock["aria-pressed"], "true");
    assert.equal(cursor(), "600");
    check("First at noon", 2);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Statistics shows Cumulative Score, Daily Score and then the collapsed Touches log", () => {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  try {
    const root = new Element("div");
    const render = statisticsView(root, {});
    const data = fixture();
    const now = Date.now();
    for (let n = 0; n < 81; n++) {
      const at = now - n * 1000;
      data.touches.push({
        id: "2/" + at,
        nid: 2,
        at,
        title: "Touch " + n,
        source: "Xado",
        score: .123456,
      });
    }
    const index = indexLibrary(data);
    render(index, now);
    const history = root.children.at(-1);
    assert.deepEqual(
      root.children.at(-2).all.filter((el) => el.tag === "h2").map((el) => el.textContent),
      [
        "Cumulative Score",
        "Daily Score",
      ],
    );
    assert.equal(history.tag, "details");
    assert.equal(history.children[0].textContent, "Touches · 82");
    const rows = () => history.all.filter((e) => e.className === "event");
    const titles = () =>
      history.all.filter((e) => e.className === "event-title").map((e) => e.textContent);
    assert.ok(!history.open);
    assert.equal(rows().length, 0);
    history.open = true;
    history.ontoggle();
    assert.equal(rows().length, 80);
    assert.equal(titles()[0], "Touch 0");
    const more = history.all.find((e) => e.className === "more-history");
    more.onclick();
    assert.ok(more.hidden);
    assert.equal(rows().length, 82);
    assert.equal(titles().at(-1), "Same");
    const sort = history.all.find((e) => e.textContent === "Date ↓");
    sort.onclick();
    assert.equal(titles()[0], "Same");
    const search = history.all.find((e) => e.type === "search");
    search.value = "touch 80";
    search.oninput();
    assert.equal(history.children[0].textContent, "Touches · 1 of 82");
    assert.deepEqual(titles(), ["Touch 80"]);
    const row = rows()[0];
    row.open = true;
    row.ontoggle();
    assert.ok(row.all.some((el) => el.tag === "dd" && el.children[0] === "0.123456"));
    render(index, now + 60000);
    assert.equal(rows()[0], row);
    assert.ok(history.open && row.open);
    assert.equal(search.value, "touch 80");
    assert.equal(sort.textContent, "Date ↑");
    const changed = indexLibrary({ ...data, touches: data.touches.slice(0, -1) });
    render(changed, now + 120000);
    assert.equal(rows().length, 0);
    assert.ok(history.open && history.all.some((e) => e.textContent === "No matching touches."));
    search.value = "1";
    search.oninput();
    assert.equal(titles()[0], "Same");
    history.open = false;
    history.ontoggle();
    render(indexLibrary({ ...data, touches: [] }), now);
    assert.ok(!history.open);
    history.open = true;
    history.ontoggle();
    search.value = "";
    search.oninput();
    assert.ok(history.all.some((e) => e.textContent === "No touches yet."));
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("inactive markers follow the last applicable lockout and preserve Live across expiry", () => {
  const previous = globalThis.document;
  const labels = [];
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    querySelectorAll: () => labels.filter((label) => label.dataset.inactiveUntil),
  };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Nested"));
    data.notes[0].schedules[0].originalFolderId = 3;
    addPending(data, data.notes[1].id);
    const end = Date.now() + 60000;
    data.info.lockouts = [
      { kind: "folder", id: 2, until: end },
      { kind: "note", id: 1, until: end + 1 },
    ];
    const index = indexLibrary(data);
    const label = (source) => markTitle(new Element("span"), index, source);
    const card = label(index.notes.get(1)),
      live = label(index.notes.get(2)),
      nested = label(index.folders.get(3));
    labels.push(card, live, nested);
    assert.equal(card.dataset.inactiveUntil, String(end + 1));
    assert.equal(nested.dataset.inactiveUntil, String(end));
    assert.equal(live["aria-description"], "Inactive · Live");
    assert.ok(live.children.some((el) => el.className === "live-mark"));
    refreshActivity(end);
    assert.equal(nested.dataset.inactiveUntil, undefined);
    assert.ok(card.dataset.inactiveUntil);
    refreshActivity(end + 1);
    assert.equal(card.dataset.inactiveUntil, undefined);
    assert.equal(card["aria-description"], undefined);
    assert.equal(live.dataset.inactiveUntil, "Infinity");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Live and recurring markers are independent and follow pending claims", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.notes[0].recurring = true;
    data.notes[0].title = "Title";
    const original = indexLibrary(data);
    let index = awaiting(awaiting(original, 1), 2);
    const marks = (note) =>
      markTitle(new Element("span"), index, note).children.map((
        el,
      ) => [el.className, el["aria-label"]]);
    const dot = ["live-mark", "Live"];
    const infinity = ["recurring-mark", "Recurring"];
    assert.deepEqual(marks(index.notes.get(1)), [infinity, dot]);
    assert.deepEqual(marks(index.notes.get(2)), [dot]);
    assert.equal(index.notes.get(1).title, "Title");
    index = claimTouch(index, index.pendingClaims.get(1)[0].id, { bounty: 1 });
    assert.deepEqual(marks(index.notes.get(1)), [infinity]);
    index = ensureFolder(index, index.folders.get(2));
    assert.deepEqual(marks(index.folders.get(2).metadata), []);
  } finally {
    globalThis.document = previous;
  }
});

function folderRecurring(index, folder) {
  return recurringSwitch(index, "folder-recurring", itemRecurrence(index, folder)).control;
}

Deno.test("One gap is independent of Branch and shows which ancestor groups a subfolder", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Middle"));
    let index = indexLibrary(data);
    const controls = (id) =>
      folderParameters(index, index.folders.get(id), (folder, p, name) => {
        assert.equal(name, "one-gap");
        index = updateParameters(index, folder, p);
      }, folderRecurring).controls;
    const toggle = (id) => controls(id).all.find((el) => el.id === "one-gap");
    const set = (id, value) => {
      const el = toggle(id);
      assert.equal(el.role, "switch");
      el.checked = value;
      el.onchange();
    };
    assert.equal(toggle(2).checked, false);
    set(3, true);
    set(2, true);
    assert.equal(toggle(2).checked, true);
    assert.equal(toggle(3), undefined);
    const inherited = controls(3).all.find((el) => el.className === "inherited");
    assert.deepEqual(inherited.children.map((el) => el.textContent), [
      "One gap",
      "N/A",
      "Grouped under Child",
    ]);
    set(2, false);
    assert.equal(toggle(3).checked, true);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Rate fills missing Mint once per shared folder and keeps skipped cards pending", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    data.folders[1].parameters.oneMint = true;
    data.folders[2].parameters.oneMint = true;
    data.notes[0].schedules[0].folderId = 3;
    data.notes[1].schedules[0].folderId = 1;
    data.notes[1].fields.Maction = "First step";
    addPending(data, data.notes[1].id);
    let index = indexLibrary(data);
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    let saves = 0;
    const render = mintRateView(root, {
      save: async (from, apply, needsRefit = false) => {
        assert.equal(from, index);
        assert.deepEqual(needsRefit, false);
        saves++;
        index = await apply();
        render(index);
        return index;
      },
    });
    render(index);
    assert.ok(find("2 remaining") && find("First step"));
    assert.ok(root.all.some((el) => el.className === "live-mark"));
    assert.deepEqual(
      root.all.find((el) => el.tag === "fieldset").children.map((el) => el.textContent),
      ["1 min", "5 min", "15 min", "30 min", "60 min", "120 min"],
    );
    await find("Skip").onclick();
    assert.ok(find("Shared folder · Child") && find("2 remaining"));
    assert.equal(saves, 0);
    await Promise.all([find("60 min").onclick(), find("5 min").onclick()]);
    assert.equal(saves, 1);
    assert.equal(index.folders.get(2).metadata.mint, 60);
    assert.equal(index.folders.get(3).metadata, undefined);
    assert.equal(index.notes.get(1).mint, 0);
    assert.ok(find("1 remaining") && find("First step") && !find("Skip"));
    await find("1 min").onclick();
    assert.equal(index.notes.get(2).mint, 1);
    assert.equal(index.pendingClaims.has(2), true);
    assert.ok(find("All Mint values are set."));
    assert.equal(index.comparisons.size, 0);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Mint lists shared folders once, sorts by minutes then pending zeros, and edits the owning item", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    data.folders[1].parameters.oneMint = true;
    data.folders[2].parameters.oneMint = true;
    data.notes[0].schedules[0].folderId = 3;
    data.notes[1].schedules[0].folderId = 1;
    data.notes[1].mint = 5;
    addPending(data, data.notes[1].id);
    let index = indexLibrary(data);
    index = editCard(index, undefined, {
      title: "Third",
      folder: 1,
      tags: [],
      recurring: false,
      url: "",
      notes: "",
      mint: 120,
    });
    const routes = [];
    const actions = {
      save: (from, apply, needsRefit = false) => {
        assert.equal(from, index);
        assert.deepEqual(needsRefit, false);
        index = apply();
      },
      go: (route) => routes.push(route),
    };
    const root = new Element("section");
    const rows = () => {
      mintPage(root, index, actions);
      return root.all.find((el) => el.tag === "tbody").children;
    };
    const buttons = (row) => row.all.find((el) => el.className === "mint-controls").children;
    const duration = (row) => buttons(row)[1];
    const values = () => rows().map((row) => duration(row).textContent);
    assert.deepEqual(values(), ["5 min", "120 min", "0 min"]);
    assert.equal(root.all.find((el) => el.tag === "th").textContent, "Title");
    const titles = () =>
      rows().map((row) => {
        const [icon, title] = row.all.find((el) => el.tag === "button").children;
        return [icon.src, icon.alt, title.textContent];
      });
    assert.deepEqual(titles(), [
      ["./cards.svg", "Card", "Same"],
      ["./cards.svg", "Card", "Third"],
      ["./folder.svg", "Folder", "Child"],
    ]);
    assert.ok(rows()[0].all.some((el) => el.className === "live-mark"));
    const open = (folder, id) => {
      const line = mintDetails(index, actions, index.folders.get(folder), index.notes.get(id));
      line.all.find((el) => el["aria-label"] === "Edit Mint").onclick();
    };
    const picker = () => dialog.all.find((el) => el.name === "mint");
    const save = async (minutes) => {
      picker().value = minutes;
      await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    };
    open(2);
    assert.deepEqual(picker().children.map((el) => el.value), [
      "0",
      "1",
      "5",
      "15",
      "30",
      "60",
      "120",
    ]);
    await save("15");
    assert.deepEqual(values(), ["5 min", "15 min", "120 min"]);
    rows()[0].onclick();
    rows()[1].onclick();
    assert.deepEqual(routes, ["#card/2", "#tree/2"]);
    const inherited = mintDetails(index, actions, index.folders.get(3), index.notes.get(1));
    assert.ok(!inherited.all.some((el) => el["aria-label"] === "Edit Mint"));
    assert.ok(inherited.all.some((el) => el.textContent?.includes("15 min · Inherited from")));
    const controls =
      folderParameters(index, index.folders.get(3), () => {}, folderRecurring).controls;
    assert.ok(!controls.all.some((el) => el.id === "one-Mint"));
    assert.ok(controls.all.some((el) => el.textContent === "15 min · Inherited from Child"));
    edit(index, actions, index.folders.get(1), index.notes.get(2));
    const draft = dialog.all.find((el) => el.className === "mint-controls").children;
    picker().value = "60";
    picker().onchange();
    await draft[2].onclick();
    assert.equal(picker().value, "120");
    assert.equal(draft[2].disabled, true);
    await draft[0].onclick();
    chooseFolder(dialog, 2);
    assert.ok(draft.every((el) => el.disabled));
    await draft[2].onclick();
    assert.equal(picker().value, "15");
    chooseFolder(dialog, 1);
    assert.ok(draft.every((el) => !el.disabled));
    assert.equal(picker().value, "60");
    await save("60");
    assert.deepEqual(values(), ["15 min", "60 min", "120 min"]);
    open(1, 2);
    await save("0");
    assert.deepEqual(values(), ["15 min", "120 min", "0 min"]);
    index = editFolder(index, index.folders.get(2), {
      name: "Child",
      parentId: 1,
      itemTitle: "Watch a film",
      notes: "",
      url: "",
      tags: [],
      recurring: false,
      mint: 120,
    });
    index = updateParameters(index, 2, { ...index.folders.get(2).parameters, branch: "recursive" });
    assert.deepEqual(titles().slice(0, 2), [
      ["./cards.svg", "Card", "Third"],
      ["./tournament.svg", "Priority tournament folder", "Watch a film"],
    ]);
    const shared = rows()[1];
    let stopped = false;
    shared.children.at(-1).onclick({ stopPropagation: () => stopped = true });
    assert.ok(stopped);
    assert.deepEqual(buttons(shared).map((b) => b.textContent), ["−", "120 min", "+"]);
    assert.equal(buttons(shared)[2].disabled, true);
    assert.equal(duration(shared)["aria-label"], "Edit Mint for Watch a film, 120 min");
    root.querySelector(".table-view").scrollTop = 300;
    await buttons(shared)[0].onclick();
    assert.equal(index.folders.get(2).metadata.mint, 60);
    assert.equal(index.notes.get(1).mint, 0);
    await duration(rows()[0]).onclick();
    assert.equal(picker().value, "60");
    await save("30");
    assert.equal(index.folders.get(2).metadata.mint, 30);
    assert.equal(index.notes.get(1).mint, 0);
    assert.deepEqual(values(), ["30 min", "120 min", "0 min"]);
    assert.equal(root.querySelector(".table-view").scrollTop, 300);
    const unset = rows()[2];
    assert.equal(duration(unset).textContent, "0 min");
    assert.equal(buttons(unset)[0].disabled, true);
    await buttons(unset)[2].onclick();
    assert.deepEqual(values(), ["1 min", "30 min", "120 min"]);
    assert.equal(index.notes.get(2).mint, 1);
    const set = rows()[0];
    assert.equal(buttons(set)[0].disabled, false);
    await buttons(set)[2].onclick();
    assert.equal(index.notes.get(2).mint, 5);
    await duration(rows()[0]).onclick();
    await save("0");
    assert.equal(index.notes.get(2).mint, 0);
    assert.deepEqual(routes, ["#card/2", "#tree/2"]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("inherited settings show N/A and the ancestor's score regardless of saved choices", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Middle"),
      fixtureFolder(4, 3, "xado::Child::Middle::End"),
    );
    const parent = data.folders[1], middle = data.folders[2];
    parent.parameters.branch = "one";
    const meta = structuredClone(data.notes[0]);
    meta.id = 10;
    data.states.push({
      id: 10,
      state: { baseline_mean: 2.5, freshness_independent: true, last_rated: null },
    });
    parent.metadata = meta;
    middle.parameters.branch = "recursive";
    middle.parameters.allRecurring = true;
    data.notes[1].schedules[0].folderId = 4;
    let index = indexLibrary(data);
    index = ensureFolder(index, index.folders.get(3));
    const changes = [];
    const render = (id) =>
      folderParameters(
        index,
        index.folders.get(id),
        (...args) => changes.push(args),
        folderRecurring,
      );
    const find = (ui, id) => ui.controls.all.find((c) => c.id === id);
    const child = render(3);
    const end = render(4);
    for (const ui of [child, end]) {
      for (
        const id of [
          "branch-false",
          "branch-one",
          "branch-recursive",
        ]
      ) {
        assert.equal(find(ui, id), undefined);
      }
      assert.ok(!find(ui, "all-recurring").disabled);
      assert.ok(!find(ui, "share-decay").disabled);
      const rows = ui.controls.all.filter((c) => c.className === "inherited");
      const row = rows.find((c) => c.children[0].textContent === "Branch");
      assert.equal(row.children[1].textContent, "N/A");
      assert.ok(!row.all.some((el) => el.tag === "input" || el.role === "switch"));
      assert.ok(!find(ui, "one-Mint").disabled);
      assert.ok(row.all.some((e) => e.textContent === "Inherited from Child"));
      assert.ok(row.all.some((e) => e.textContent === "2.5000"));
      assert.ok(!ui.scores.all.some((e) => e.textContent === "Mint"));
    }
    const card = priorityReading(index, index.folders.get(4), index.notes.get(2));
    assert.equal(card.display, "2.5000");
    assert.equal(card.origin, "Inherited from Child");
    const owner = render(2);
    assert.ok(owner.scores.all.some((e) => e.textContent === "Priority"));
    assert.ok(!find(owner, "branch-recursive").disabled);
    const mint = find(child, "one-Mint");
    mint.checked = true;
    mint.onchange();
    assert.deepEqual(changes[0], [3, {
      ...middle.parameters,
      oneMint: true,
    }, "one-Mint"]);
    index = updateParameters(index, 2, {
      ...parent.parameters,
      branch: "recursive",
    });
    const enabled = render(3);
    const labels = ["All recurring", "Share decay", "Branch", "Recurring"];
    for (const ui of [owner, child, enabled, render(4)]) {
      const { controls } = ui;
      const hasBranch = ui === owner || ui === enabled;
      assert.deepEqual(
        controls.all.map((el) => el.textContent).filter((s) => labels.includes(s)),
        hasBranch ? labels : labels.slice(0, -1),
      );
      if (hasBranch) {
        const branch = controls.children.findIndex((el) => el.className === "branch");
        assert.equal(controls.children[branch + 1].className, "recurrence");
      }
    }
    for (const id of ["branch-recursive", "all-recurring"]) {
      assert.ok(!find(enabled, id).disabled && find(enabled, id).checked);
    }
    assert.ok(!find(render(4), "branch-one").disabled);
    assert.equal(priorityReading(index, index.folders.get(4)), undefined);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("∞ respects All recurring but never copies a Uniform folder’s switch to its cards", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.notes[0].recurring = true;
    Object.assign(data.notes[1].schedules[0], { folderId: 1, originalFolderId: 2 });
    const original = structuredClone(data.notes);
    let index = indexLibrary(data);
    const set = (changes) => {
      index = updateParameters(index, 2, { ...index.folders.get(2).parameters, ...changes });
    };
    const mark = (note) => markTitle(new Element("button"), index, note).children[0];
    const folder = () => mark(index.folders.get(2).metadata);
    const card = (id) => mark(index.notes.get(id));
    assert.equal(card(1).textContent, "∞");
    assert.equal(card(1)["aria-label"], "Recurring");
    assert.equal(card(2), undefined);
    set({ branch: "recursive", allRecurring: true });
    index = setRecurring(index, index.folders.get(2), false);
    assert.equal(folder(), undefined);
    assert.equal(card(2).textContent, "∞");
    set({ branch: "one" });
    assert.equal(folder(), undefined);
    assert.equal(card(2).textContent, "∞");
    set({ allRecurring: false });
    assert.equal(card(1).textContent, "∞");
    assert.equal(card(2), undefined);
    index = setRecurring(index, index.folders.get(2), true);
    assert.equal(folder().textContent, "∞");
    assert.equal(card(1).textContent, "∞");
    assert.equal(card(2), undefined);
    set({ branch: false });
    assert.equal(folder(), undefined);
    assert.equal(card(2), undefined);
    assert.equal(card(1).textContent, "∞");
    assert.deepEqual(index.data.notes, original);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("All recurring stops at a Uniform participant, including nested folders and Contract", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.info.contractOptions = 2;
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Group"),
      fixtureFolder(4, 3, "xado::Child::Group::Nested"),
    );
    data.notes[0].schedules[0].folderId = 3;
    data.notes[1].schedules[0].folderId = 4;
    let index = indexLibrary(data);
    // Configure the nested folder before Uniform takes over its Priority.
    for (const [id, branch] of [[4, "recursive"], [3, "one"], [2, "recursive"]]) {
      const settings = index.folders.get(id).parameters;
      index = updateParameters(index, id, { ...settings, branch, allRecurring: id === 2 });
      index = ensureFolder(index, index.folders.get(id));
      if (id === 4) index = setRecurring(index, index.folders.get(id), true);
    }
    index = indexLibrary(withPriorities(index.data));
    const marked = (note) => markTitle(new Element("span"), index, note).children.length;
    const folder = (id) => index.folders.get(id).metadata;
    assert.equal(marked(folder(2)), 0);
    assert.equal(marked(folder(3)), 1);
    assert.equal(marked(folder(4)), 0);
    assert.equal(marked(index.notes.get(1)), 0);
    assert.equal(marked(index.notes.get(2)), 0);
    assert.throws(() => setRecurring(index, index.folders.get(4), false), /Branch/);
    assert.equal(folder(4).recurring, true);
    assert.equal(marked(folder(4)), 0);
    assert.equal(marked(index.notes.get(2)), 0);
    const root = new Element("section");
    contractView(root, {})(index);
    await root.all.find((el) => el.textContent === "Strong priority").onclick();
    assert.ok(root.all.some((el) => el.textContent === "Choose B"));
    assert.equal(root.all.filter((el) => el.className === "recurring-mark").length, 0);
  } finally {
    globalThis.document = previous;
  }
});

async function openPriorityTable(page, index) {
  const root = new Element("section");
  const visited = [];
  const actions = { go: (route) => visited.push(route) };
  if (page === "Data") priorityTablePage(root, index, actions);
  else {
    await competitionsView(root, actions)(index);
    const section = root.all.find((el) =>
      el.tag === "details" && el.children[0].textContent === "Priority table and model fit"
    );
    section.open = true;
    section.ontoggle();
  }
  return { root, visited };
}

Deno.test("Data and Rate tournament rows open their folder or card after switching tournaments", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    // The folder and one card share ID 2. Both cards have the same title.
    data.folders[1].parameters.branch = "recursive";
    const base = indexLibrary(data);
    const index = indexLibrary(withPriorities(ensureFolder(base, base.folders.get(2)).data));
    assert.notEqual(index.folders.get(2).metadata.id, 2);
    for (const page of ["Data", "Rate"]) {
      const { root, visited } = await openPriorityTable(page, index);
      const rows = () => root.all.filter((el) => el.tag === "tr");
      const [header, folder] = rows();
      assert.equal(header.onclick, undefined);
      assert.ok(folder.all.some((el) => el.tag === "button" && el.textContent === "Child"));
      folder.onclick({ target: folder.children[1] });
      assert.deepEqual(visited, ["#tree/2"]);
      const picker = root.all.find((el) =>
        el.tag === "label" && el.textContent === "Tournament"
      ).children[0];
      picker.value = "xado::Child";
      picker.onchange();
      for (const row of rows().slice(1)) {
        const title = row.all.find((el) => el.tag === "button");
        assert.equal(title.textContent, "Same");
        assert.equal(title.type, "button");
        row.onclick({ target: title });
      }
      assert.deepEqual(visited.slice(1).sort(), ["#card/1", "#card/2"]);
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Priority table and Rate use the same tournaments and grouped probabilities", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Group"),
      fixtureFolder(4, 3, "xado::Child::Group::Shared"),
    );
    data.folders[1].parameters.branch = "recursive";
    data.folders[2].parameters.branch = "one";
    data.notes = ["A", "B", "C", "D"].map((title, i) => {
      const note = structuredClone(data.notes[1]);
      note.id = i + 1;
      note.title = title;
      note.schedules[0].folderId = [4, 4, 2, 1][i];
      return note;
    });
    data.states = [];
    data.info.count = data.notes.length;
    data.folders[3].parameters.oneMint = true;
    let index = indexLibrary(data);
    for (const id of [2, 3, 4]) index = ensureFolder(index, index.folders.get(id));
    index = indexLibrary(withPriorities(index.data));
    for (const page of ["Data", "Rate"]) {
      const { root, visited } = await openPriorityTable(page, index);
      const picker = (name) =>
        root.all.find((el) => el.tag === "label" && el.textContent === name).children[0];
      const choose = (name, value) => {
        const control = picker(name);
        control.value = value;
        control.onchange();
      };
      assert.equal(root.all.filter((el) => el.tag === "select").length, 1);
      const tournaments = () => picker("Tournament").children.map((el) => el.textContent);
      const rows = () => root.all.filter((el) => el.className === "tournament-entry");
      const title = (row) => row.all.find((el) => el.tag === "button").textContent;
      const titles = () => rows().map(title).sort();
      assert.deepEqual(tournaments(), ["Overall", "Child"]);
      assert.deepEqual(titles(), ["Child", "D"]);
      choose("Tournament", "xado::Child");
      assert.deepEqual(titles(), ["C", "Group"]);
      const shared = rows().find((row) => title(row) === "Group");
      if (page === "Data") {
        assert.equal(root.all.filter((el) => el.tag === "th")[1].textContent, "Priority");
        assert.equal(shared.children.at(-1).textContent, "-1.3863");
      }
      shared.onclick();
      assert.deepEqual(visited, ["#tree/3"]);
      choose("Tournament", "xado");
      assert.deepEqual(titles(), ["Child", "D"]);
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Data shows sampling probabilities and CSV export without starting a Contract", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = withPriorities();
    data.notes[0].recurring = true;
    const preset = { label: "Normal", entropy: 2, available: [], unavailable: [], bounds: [] };
    data.info.settings = {
      rules: [],
      presets: [
        preset,
        { ...preset, label: "Missing", bounds: [{ op: "<=", nid: 99 }] },
      ],
      homes: [],
      historical: [],
    };
    const index = indexLibrary(data);
    const root = new Element("section");
    const labels = () => root.all.map((el) => el.textContent);
    priorityTablePage(root, index, {});
    assert.ok(labels().includes("Priority table") && labels().includes("Export all as CSV"));
    assert.ok(labels().includes("Overall") && !labels().includes("xado"));
    assert.ok(labels().includes("ln P · Normal") && !labels().includes("ln P · Missing"));
    assert.ok(labels().includes("Edit Contract presets"));
    assert.equal(root.all.filter((el) => el.tag === "tr").length, 3);
    assert.equal(root.all.filter((el) => el.className === "recurring-mark").length, 1);
    assert.equal(labels().filter((s) => s === "-0.6931").length, 2);
    assert.ok(!labels().includes("Choose a preset"));
    contractView(root, {})(index);
    assert.ok(labels().includes("Choose a preset"));
    assert.ok(!labels().includes("Priority table"));
    priorityTablePage(root, indexLibrary(withPriorities()), {});
    assert.ok(labels().includes("ln P · Strong priority"));
    assert.ok(labels().includes("ln P · Weak priority"));
  } finally {
    globalThis.document = previous;
  }
});

function requirementFixture() {
  const data = withPriorities();
  data.info.settings = {
    rules: ["Workshop", "Tools", "Quiet", "Outdoors"].map((name) => ({
      name,
      description: "",
      tags: [name],
      folders: [],
      outside: false,
      detector: "manual",
      implies: name === "Workshop" ? ["Tools", "Quiet"] : [],
    })),
    presets: [{
      label: "Work",
      entropy: 2,
      available: ["Workshop"],
      unavailable: ["Quiet"],
      bounds: [],
    }],
    homes: [],
    historical: [],
  };
  data.notes[0].tags = ["Quiet"];
  return indexLibrary(data);
}

Deno.test("Contract previews each full preset, updates after filtering and handles empty or broken presets", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const data = requirementFixture().data;
    data.info.contractOptions = 2;
    data.info.scoreEntropy = .8;
    data.notes[1].tags = ["Outdoors"];
    const [work] = data.info.settings.presets;
    data.info.settings.presets.push(
      { ...work, label: "Baseline", entropy: .8, unavailable: [] },
      { ...work, label: "Empty", unavailable: ["Quiet", "Outdoors"] },
      { ...work, label: "Broken", bounds: [{ op: "<=", nid: 99 }] },
    );
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const table = () => root.all.find((el) => el.className === "preset-table");
    const row = (name) => table().all.find((el) => el.tag === "tr" && el.all.includes(find(name)));
    const preview = (name) => row(name).all.find((el) => el.className === "card-score");
    contractView(root, {})(indexLibrary(data));
    assert.deepEqual(table().all.filter((el) => el.tag === "th").map((el) => el.textContent), [
      "Preset",
      "Eligible",
      "Beta",
      "Bits",
      "E[score]",
    ]);
    assert.deepEqual(row("Empty").children.slice(1, 4).map((el) => el.textContent), [
      "0",
      "0.000",
      "0.000",
    ]);
    assert.equal(preview("Baseline").textContent, "1");
    assert.equal(preview("Empty").textContent, "—");
    assert.equal(preview("Broken"), undefined);
    assert.equal(row("Broken").children[1].colSpan, 4);
    assert.ok(find("Broken").disabled);
    assert.equal(row("Work").children[1].textContent, "1");
    const restricted = Number(preview("Work").title);
    assert.ok(restricted > 0 && restricted < 1);
    await root.all.find((el) => el["aria-label"] === "Edit session requirements").onclick();
    const quiet = dialog.all.find((el) => el["aria-label"] === "Quiet");
    quiet.children.find((el) => el.textContent === "Satisfied").onclick();
    await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const full = Number(preview("Work").title);
    assert.ok(full > restricted && full < 1);
    assert.equal(row("Work").children[1].textContent, "2");
    assert.ok(Number(preview("Empty").title) > 1);
    const workButton = find("Work");
    workButton.click = () => workButton.onclick();
    row("Work").onclick({ target: preview("Work") });
    const choices = root.all.find((el) => el.className === "choices");
    const scores = choices.all.filter((el) => el.className === "card-score").map((el) =>
      Number(el.title)
    );
    assert.ok(Math.min(...scores) < full && Math.max(...scores) > full);
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Contract shows only satisfied and unsatisfied lists, with implications and session changes", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const check = (yes, no) => {
      const summary = root.all.find((el) => el.className === "requirement-summary");
      const groups = summary.children.slice(0, 2).map((g) => g.children.map((c) => c.textContent));
      assert.deepEqual(groups, [["Satisfied requirements", yes], ["Unsatisfied requirements", no]]);
      assert.ok(!root.all.some((el) => el.tag === "select"));
      assert.ok(!find("Outdoors") && !find("Unknown"));
      assert.ok(!find("Reset session") && !find("Clear filters") && !find("Change preset"));
    };
    let index = requirementFixture();
    index.data.info.contractOptions = 2;
    const render = contractView(root, {
      save: (_, change) => {
        index = change();
        render(index);
        return index;
      },
    });
    render(index);
    check("None", "None");
    await find("Work").onclick();
    check("Workshop, Tools", "Quiet");
    assert.ok(find("Choose") && !find("Choose B"));
    const toggle = async () => {
      await root.all.find((el) => el["aria-label"] === "Edit session requirements").onclick();
      const row = dialog.all.find((el) => el["aria-label"] === "Quiet");
      row.children.find((el) => el.textContent === "Satisfied").onclick();
      await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    };
    await toggle();
    check("Workshop, Tools, Quiet", "None");
    assert.ok(find("Choose B"));
    await find("Choose B").onclick();
    await find("New contract").onclick();
    assert.ok(find("Work") && find("Choose") && !find("Choose a preset"));
    check("Workshop, Tools, Quiet", "None");
    await toggle();
    check("Workshop, Tools", "Quiet");
    assert.ok(!find("Choose B"));
    await toggle();
    contractView(root, {})(index);
    check("None", "None");
    assert.ok(find("Choose a preset"));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Contract settings save a positive option count independently of the presets", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const root = new Element("section");
    let index = requirementFixture();
    const before = structuredClone(index.data.info.settings);
    const show = () =>
      settingsPage(root, index, { save: (_, apply) => index = apply() }, "#presets");
    show();
    const headings = root.all.filter((el) => el.tag === "h1" || el.tag === "h2");
    assert.deepEqual(headings.map((el) => el.textContent), [
      "Contract",
      "Number of options",
      "Presets",
    ]);
    const input = () => root.all.find((el) => el.name === "contractOptions");
    assert.equal(input().value, "1");
    assert.equal(input().min, "1");
    assert.equal(input().step, "1");
    const set = async (value) => {
      input().value = value;
      input().oninput();
      await root.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    };
    for (const value of ["", "0", "-2", "2.5", "Infinity", "9007199254740992"]) {
      await set(value);
      assert.equal(index.data.info.contractOptions, undefined);
      assert.match(root.all.find((el) => el.role === "alert").textContent, /whole number/);
    }
    await set("3");
    show();
    assert.equal(input().value, "3");
    assert.equal(index.data.info.contractOptions, 3);
    await set("1");
    assert.equal(index.data.info.contractOptions, 1);
    assert.deepEqual(index.data.info.settings, before);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("preset status labels keep saved requirement names and Unknown as the unset choice", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const root = new Element("section");
    let index = requirementFixture();
    settingsPage(root, index, { save: (_, apply) => index = apply() }, "#presets");
    assert.ok(
      root.all.some((el) => el.textContent === "Satisfied · Workshop · Unsatisfied · Quiet"),
    );
    await root.all.find((el) => el.textContent === "Edit").onclick();
    const choices = dialog.all.filter((el) => el.tag === "select");
    assert.deepEqual(choices[0].children.map((el) => el.textContent), [
      "Unknown",
      "Satisfied",
      "Unsatisfied",
    ]);
    assert.deepEqual(choices.map((el) => el.value), ["yes", "", "no", ""]);
    choices[0].value = "";
    choices[1].value = "yes";
    await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    assert.deepEqual(index.data.info.settings.presets[0].available, ["Tools"]);
    assert.deepEqual(index.data.info.settings.presets[0].unavailable, ["Quiet"]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("preset editor saves Mint ranges, reopens them and shows both limits in Contract", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    let index = editCard(requirementFixture(), 2, { mint: 15 });
    const show = () =>
      settingsPage(root, index, { save: (_, apply) => index = apply() }, "#presets");
    const find = (title) => root.all.find((el) => el.textContent === title);
    const rows = () => dialog.all.filter((el) => el.className === "bound");
    const controls = (row) => row.all.filter((el) => el.tag === "select");
    show();
    await find("Edit").onclick();
    for (const [operator, minutes] of [[">=", "5"], ["<=", "15"]]) {
      await dialog.all.find((el) => el.textContent === "Add limit").onclick();
      const row = rows().at(-1);
      const [kind, op, reference] = controls(row);
      assert.ok(kind.children.some((el) => el.value === "Mint"));
      reference.value = "1";
      kind.value = "Mint";
      kind.onchange();
      assert.ok(!row.all.includes(reference));
      const duration = controls(row)[2];
      assert.deepEqual(duration.children.map((el) => el.value), [
        "",
        "0",
        "1",
        "5",
        "15",
        "30",
        "60",
        "120",
      ]);
      op.value = operator;
      duration.value = minutes;
      kind.value = "Priority";
      kind.onchange();
      assert.equal(controls(row)[2].value, "1");
      kind.value = "Mint";
      kind.onchange();
    }
    await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    assert.deepEqual(index.data.info.settings.presets[0].bounds, [
      { op: ">=", minutes: 5 },
      { op: "<=", minutes: 15 },
    ]);
    show();
    assert.ok(find("Mint ≥ 5 min") && find("Mint ≤ 15 min"));
    await find("Edit").onclick();
    assert.deepEqual(rows().map((row) => controls(row).map((el) => el.value)), [
      ["Mint", ">=", "5"],
      ["Mint", "<=", "15"],
    ]);
    contractView(root, {})(index);
    await find("Work").onclick();
    assert.ok(find("Mint ≥ 5 min") && find("Mint ≤ 15 min"));
    assert.ok(find("Choose"));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("tables follow the last Contract's filters and preset only for the same library", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  const scroll = globalThis.scrollTo;
  globalThis.scrollTo = () => {};
  try {
    const data = withPriorities();
    data.notes[0].title = "A";
    data.notes[0].tags = ["tools"];
    data.notes[1].title = "B";
    const preset = { label: "All", entropy: 2, available: [], unavailable: [], bounds: [] };
    data.info.settings = {
      rules: [{
        name: "Tools",
        description: "",
        tags: ["tools"],
        folders: [],
        outside: false,
        detector: "manual",
        implies: [],
      }],
      presets: [preset, { ...preset, label: "No tools", unavailable: ["Tools"] }],
      homes: [],
      historical: [],
    };
    const index = indexLibrary(data);
    const root = new Element("section");
    const click = (name) => root.all.find((el) => el.textContent === name).onclick();
    const titles = () =>
      root.all.filter((el) => el.tag === "tr").slice(1).map((row) =>
        row.children[0].children[0].textContent
      );
    contractView(root, {})(index);
    await click("No tools");
    priorityTablePage(root, index, {});
    assert.deepEqual(titles(), ["B", "A"]);
    await click("Reset table view");
    assert.deepEqual(titles(), ["A", "B"]);

    contractView(root, {})(index);
    await click("Edit");
    dialog.all.find((el) => el.textContent === "Unsatisfied").onclick();
    await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    priorityTablePage(root, index, {});
    assert.deepEqual(titles(), ["B"]);
    priorityTablePage(root, indexLibrary(data), {});
    assert.deepEqual(titles(), ["A", "B"]);
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

async function startRate(data) {
  const root = new Element("section");
  const find = (text) => root.all.find((el) => el.textContent === text);
  const saved = [];
  const render = competitionsView(root, {
    save: async (_, apply) => {
      const next = await apply();
      saved.push(next);
      return next;
    },
  });
  render(indexLibrary(data));
  for (let i = 0; i < 500 && !find("Start highest"); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const top = root.all.find((el) => el.className === "uncertainty-row");
  await find("Start highest").onclick();
  return { root, find, saved, render, initialTotal: top.children[1].textContent };
}

Deno.test("Appearance defaults to Light, saves immediately and recovers from a failed save", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag), querySelector: () => null };
  try {
    let index = indexLibrary(fixture());
    const root = new Element("section");
    const modes = () => root.all.filter((el) => el.type === "radio");
    const selected = () => modes().filter((el) => el.checked).map((el) => el.value);
    const render = (save) => settingsPage(root, index, { save }, "#appearance");
    const save = (_, apply) => {
      index = apply();
      render(save);
      return index;
    };
    const choose = async (value) => {
      for (const el of modes()) el.checked = el.value === value;
      await modes().find((el) => el.checked).onchange();
    };
    render(save);
    assert.equal(root.children[0].textContent, "Appearance");
    assert.deepEqual(selected(), ["light"]);
    await choose("dark");
    assert.deepEqual(selected(), ["dark"]);
    assert.equal(index.data.info.theme, "dark");
    render(() => {
      throw new Error("Cannot save");
    });
    await choose("light");
    assert.deepEqual(selected(), ["dark"]);
    assert.ok(modes().every((el) => !el.disabled));
    assert.equal(root.all.find((el) => el.role === "alert").textContent, "Cannot save");
    render(save);
    await choose("light");
    assert.deepEqual(selected(), ["light"]);
    assert.equal(index.data.info.theme, "light");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Parameters opens Rate in its own folder and keeps Score on the parent page", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const root = new Element("section"), index = indexLibrary(fixture());
    const names = () => root.all.filter((el) => el.tag === "input").map((el) => el.name);
    let route;
    settingsPage(root, index, { go: (to) => route = to }, "#parameters");
    assert.deepEqual(names(), ["scoreEntropy"]);
    await root.all.find((el) => el.tag === "button" && el.textContent === "Rate").onclick();
    assert.equal(route, "#parameters/rate");
    settingsPage(root, index, {}, route);
    assert.deepEqual(names(), [
      "ratingsPerRound",
      "ratingPower",
      "variancePerCard",
      "comparisonHalfLifeDays",
    ]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Parameters saves a positive round length without changing other settings", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    const root = new Element("section");
    let next = indexLibrary(data);
    const show = () =>
      settingsPage(root, next, { save: (_, apply) => next = apply() }, "#parameters/rate");
    show();
    const input = () => root.all.find((el) => el.tag === "input");
    assert.equal(input().value, "5");
    const set = async (value) => {
      input().value = value;
      input().oninput();
      await root.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    };
    for (const value of ["", "0", "-3", "1.5", "Infinity"]) {
      await set(value);
      assert.equal(next.data.info.ratingsPerRound, undefined);
      assert.match(root.all.find((el) => el.role === "alert").textContent, /whole number/);
    }
    await set("1");
    assert.equal(next.data.info.ratingsPerRound, 1);
    assert.equal(next.data.info.settings, undefined);
    show();
    assert.equal(input().value, "1");
    assert.ok(root.all.some((el) => el.textContent === "Saved"));
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Rate defaults to p=2 and accepts fractional powers from 1", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    let index = indexLibrary(fixture());
    const root = new Element("section");
    const show = () =>
      settingsPage(root, index, { save: (_, apply) => index = apply() }, "#parameters/rate");
    const input = () => root.all.find((el) => el.name === "ratingPower");
    const set = async (value) => {
      input().value = value;
      input().oninput();
      const form = root.all.find((el) => el.tag === "form" && el.all.includes(input()));
      await form.onsubmit({ preventDefault() {} });
    };
    show();
    assert.equal(input().value, "2");
    assert.equal(input().min, "1");
    assert.equal(input().step, "any");
    for (const value of ["", "0.9", "Infinity"]) {
      await set(value);
      assert.equal(index.data.info.ratingPower, undefined);
      assert.ok(root.all.some((el) => el.role === "alert" && /power p/.test(el.textContent)));
    }
    for (const value of ["1", "1.5", "3"]) {
      await set(value);
      show();
      assert.equal(input().value, value);
      assert.equal(index.data.info.ratingPower, Number(value));
      assert.equal(index.data.info.model, undefined);
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Home compares total variance with the sum of the Cards column and reuses Rate fits", async () => {
  const previous = globalThis.document, worker = globalThis.Worker;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  const calls = [];
  const scores = [[12, 16.04], [20.46, 0], [25.04, 0], [4, 5, 6, 4]];
  globalThis.Worker = class {
    terminate() {}
    postMessage(request) {
      calls.push(request);
      const summaries = scores.map((variances, i) => ({
        tournament: i ? "xado::Group" + i : "xado",
        entries: variances.map((v) => ({
          recurring: false,
          cov: [[v]],
        })),
      }));
      queueMicrotask(() => this.onmessage({ data: { result: { summaries } } }));
    }
  };
  try {
    const data = fixture();
    const sample = data.notes[1];
    data.notes = scores.flat().map((_, i) => ({ ...sample, id: i + 1 }));
    data.info.count = data.notes.length;
    data.states = scores.flat().map((variance, i) => ({
      id: i + 1,
      state: {
        baseline_mean: 0,
        freshness_independent: true,
        covariance_by_parameter: { baseline: { baseline: variance } },
      },
    }));
    let index = indexLibrary(data);
    const tile = new Element("button"), badge = new Element("span");
    const update = rateBadge(tile, badge);
    const root = new Element("section");
    update(index);
    assert.equal(calls.length, 0);
    await competitionsView(root, {})(index);
    assert.ok(!badge.textContent);
    assert.equal(badge.hidden, false);
    assert.match(tile["aria-label"], /Total variance is above/);
    assert.equal(root.all.filter((el) => el.className === "uncertainty-row").length, 4);
    assert.ok(root.all.some((el) => el.textContent === "Cards"));
    assert.ok(root.all.some((el) => el.textContent === "Total variance"));
    assert.ok(root.all.some((el) => el.textContent === "92.5"));
    assert.ok(root.all.some((el) => el.textContent === "Badge clears at 10.0 or below"));
    const recorded = await withTotalVariance(index, { at: Date.now() }, {
      summaries: [10, 12, 14].map((v) => ({
        entries: Array(2).fill({ recurring: false, cov: [[v / 2]] }),
      })),
    });
    assert.ok(Math.abs(recorded.totalVariance.before - 92.54) < 1e-10);
    assert.equal(recorded.totalVariance.after, 36);
    assert.ok(!root.all.some((el) => el.tag === "sup"));
    const show = () =>
      settingsPage(root, index, { save: (_, apply) => index = apply() }, "#parameters/rate");
    const amount = () => root.all.find((el) => el.name === "variancePerCard");
    const save = async (value, input = amount()) => {
      input.value = value;
      input.oninput();
      const form = root.all.find((el) => el.tag === "form" && el.all.includes(input));
      await form.onsubmit({ preventDefault() {} });
    };
    const firstScore = () =>
      root.all.find((el) => el.className === "uncertainty-row").children[1].textContent;
    const rows = root.all.filter((el) => el.className === "uncertainty-row");
    const header = root.all.find((el) => el.className === "uncertainty-row uncertainty-head");
    assert.deepEqual(
      header.children.map((el) => el.textContent),
      ["Tournament", "Total variance", "Variance per card", "Cards"],
    );
    assert.deepEqual(rows.map((row) => row.children[3].textContent), ["2", "2", "2", "4"]);
    assert.deepEqual(rows.map((row) => row.children[1].textContent), [
      "28.0",
      "25.0",
      "20.5",
      "19.0",
    ]);
    // Use 20.46 / 2, since dividing the rounded 20.5 would give 10.3.
    assert.deepEqual(rows.map((row) => row.children[2].textContent), [
      "14.0",
      "12.5",
      "10.2",
      "4.8",
    ]);
    assert.match(rows[2]["aria-label"], /total variance 20\.5, variance per card 10\.2, 2 cards/);
    const changePower = async (power) => {
      show();
      await save(power, root.all.find((el) => el.name === "ratingPower"));
      await competitionsView(root, {})(index);
      await update(index);
    };
    await changePower("1");
    assert.equal(firstScore(), "28.0");
    assert.equal(badge.hidden, false);
    await changePower("2");
    assert.equal(firstScore(), "28.0");
    assert.equal(badge.hidden, false);
    show();
    assert.equal(amount().value, "1");
    for (const value of ["", "-1", "Infinity"]) {
      await save(value);
      assert.equal(index.data.info.variancePerCard, undefined);
      assert.ok(
        root.all.some((el) => el.role === "alert" && /Variance per card/.test(el.textContent)),
      );
    }
    // The displayed 92.5 is really 92.54 over 10 entries. At 10 per card,
    // three tournaments exceed their own allowance but the combined total is below it.
    for (const [value, visible] of [["9.25", true], ["9.254", false], ["10", false], ["0", true]]) {
      await save(value);
      show();
      assert.equal(amount().value, value);
      await update(index);
      assert.equal(badge.hidden, !visible);
      assert.ok(!badge.textContent);
    }
    await save("9.254");
    await competitionsView(root, {})(index);
    assert.ok(root.all.some((el) => el.textContent === "Badge clears at 92.54 or below"));
    assert.equal(calls.length, 1);
    assert.equal(index.data.info.model, undefined);
    const pending = update(index);
    await update(null);
    await pending;
    assert.ok(badge.hidden);
    assert.equal(tile["aria-label"], "Rate");
  } finally {
    globalThis.document = previous;
    globalThis.Worker = worker;
  }
});

Deno.test("Home marks missing parameters without fitting, even below the variance threshold", () => {
  const worker = globalThis.Worker;
  let attempts = 0;
  globalThis.Worker = class {
    constructor() {
      attempts++;
      throw new Error("Unexpected worker");
    }
  };
  try {
    const data = fixture();
    data.info.variancePerCard = 100000;
    const tile = new Element("button"), badge = new Element("span");
    const update = rateBadge(tile, badge);
    update(indexLibrary(data));
    assert.equal(badge.hidden, false);
    assert.match(tile.title, /fit missing Priority/);
    addPending(data, data.notes[0].id);
    addPending(data, data.notes[1].id);
    update(indexLibrary(data));
    assert.ok(badge.hidden);
    assert.equal(attempts, 0);
  } finally {
    globalThis.Worker = worker;
  }
});

Deno.test("Rate measures both totals at answer time and never saves a partial sum", async () => {
  const worker = globalThis.Worker;
  const at = Date.now() - 3 * 86400000;
  const cov = labels.map((_, i) => labels.map((_, j) => i === 1 && j === 1 ? 10 : 0));
  const recurring = { recurring: true, cov, lastTouch: at };
  const fixed = { recurring: false, cov: [[3]] };
  const summaries = (a, b) => [{ tournament: "xado", entries: [a, b] }];
  const result = { summaries: summaries(fixed, fixed) };
  const entry = { at };
  let fails = true;
  globalThis.Worker = class {
    terminate() {}
    postMessage() {
      const data = fails
        ? { error: "Unavailable" }
        : { result: { summaries: summaries(recurring, fixed) } };
      queueMicrotask(() => this.onmessage({ data }));
    }
  };
  try {
    const data = fixture();
    const index = indexLibrary(data);
    await assert.rejects(withTotalVariance(index, entry, result), /Unavailable/);
    await assert.rejects(tournamentRankings(index), /Unavailable/);
    fails = false;
    const logged = await withTotalVariance(index, entry, result);
    assert.deepEqual(logged.totalVariance, {
      before: 13,
      after: 6,
    });
    assert.equal(entry.totalVariance, undefined);
  } finally {
    globalThis.Worker = worker;
  }
});

Deno.test("Comparison half-life starts at 50 days, validates changes and defers fitting to Rate", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.info.ratingsPerRound = 7;
    data.info.scoreEntropy = 2.5;
    const base = indexLibrary(data);
    const pair = { first: { nid: 1, days: null }, second: { nid: 2, days: null } };
    const comparisons = [answer(base, pair, "first", Date.now() - 50 * 86400000)];
    const initial = indexLibrary({ ...data, comparisons });
    let index = initial;
    const root = new Element("section");
    const show = () =>
      settingsPage(root, index, {
        save: async (_, apply) => index = await apply(),
      }, "#parameters/rate");
    const amount = () => root.all.find((el) => el.name === "comparisonHalfLifeDays");
    const form = () => root.all.find((el) => el.tag === "form" && el.all.includes(amount()));
    const submit = () => form().onsubmit({ preventDefault() {} });
    const set = (value) => {
      amount().value = value;
      amount().oninput();
      return submit();
    };
    show();
    assert.equal(amount().value, "50");
    assert.ok(form().all.some((el) => el.textContent === "Save" && el.disabled));
    const saved = index;
    show();
    for (const value of ["", "0", "-1", "Infinity", "invalid"]) {
      await set(value);
      assert.equal(index, saved);
      assert.ok(root.all.some((el) => el.role === "alert" && /half-life/.test(el.textContent)));
    }
    await set("12.5");
    show();
    assert.equal(amount().value, "12.5");
    assert.equal(index.data.states, saved.data.states);
    assert.ok(index.data.info.priorityPending);
    assert.equal(index.data.info.ratingsPerRound, 7);
    assert.equal(index.data.info.scoreEntropy, 2.5);
    assert.equal(index.data.comparisons, initial.data.comparisons);
    assert.equal(initial.data.info.comparisonHalfLifeDays, undefined);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Baseline entropy defaults to four bits and accepts nonnegative decimals independently of presets", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    data.info.ratingsPerRound = 7;
    const weak = { label: "Weak priority", entropy: 2, available: [], unavailable: [], bounds: [] };
    data.info.settings = { rules: [], presets: [weak], homes: [], historical: [] };
    const root = new Element("section");
    let index = indexLibrary(data);
    const show = () =>
      settingsPage(root, index, { save: (_, change) => index = change() }, "#parameters");
    const input = () => root.all.find((el) => el.name === "scoreEntropy");
    const save = async (value) => {
      input().value = value;
      input().oninput();
      const form = root.all.find((el) => el.tag === "form" && el.all.includes(input()));
      await form.onsubmit({ preventDefault() {} });
    };
    show();
    assert.equal(input().value, "4");
    for (const invalid of ["", "-1", "Infinity", "invalid"]) {
      await save(invalid);
      assert.equal(index.data.info.scoreEntropy, undefined);
      assert.ok(root.all.some((el) => el.role === "alert" && /entropy/.test(el.textContent)));
    }
    for (const value of ["0", "2.75"]) {
      await save(value);
      show();
      assert.equal(index.data.info.scoreEntropy, Number(value));
      assert.equal(input().value, value);
      assert.equal(index.data.info.ratingsPerRound, 7);
      assert.equal(index.data.info.settings.presets[0].entropy, 2);
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Rate puts touch age above the folder title used in tables and saved answers", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.folders[1].parameters.branch = "one";
    data.notes[1].schedules[0].folderId = 1;
    const base = indexLibrary(data);
    const title = "Read a book";
    const index = editFolder(base, base.folders.get(2), {
      name: "Child",
      parentId: 1,
      itemTitle: title,
      recurring: true,
      tags: [],
      notes: "",
      url: "",
    });
    const { root, find, saved } = await startRate(index.data);
    const card = root.all.find((el) =>
      el["aria-keyshortcuts"] && el.all.some((c) => c.textContent === title)
    );
    assert.deepEqual(card.children.map((el) => el.className), ["sub", "age", "rate-copy"]);
    assert.match(card.children[0].textContent, /Folder · Child/);
    assert.equal(card.children[2].children[0].textContent, title);
    assert.ok(!find("Assume the touch ages shown."));
    const css = await Deno.readTextFile("dist/style.css");
    assert.doesNotMatch(css, /\.rate-choice \.age\s*\{[^}]*\border\s*:/);
    await find("Draw").onclick();
    const { first, second } = saved[0].data.comparisons[0];
    assert.ok([first.title, second.title].includes(title));
    const tables = new Element("section");
    priorityTablePage(tables, saved[0], {});
    assert.ok(tables.all.some((el) => el.textContent === title));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("an open Rate session follows a renamed recursive folder by ID", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.folders[1].parameters.branch = "recursive";
    const initial = indexLibrary(data);
    const index = ensureFolder(initial, initial.folders.get(2));
    const { render, find, saved } = await startRate(index.data);
    assert.ok(find("Child") && find("Draw"));
    render(editFolder(index, index.folders.get(2), {
      name: "Work",
      parentId: 1,
      tags: [],
      notes: "",
      url: "",
      recurring: false,
    }));
    for (let i = 0; i < 500 && !find("Draw"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(find("Work") && !find("Child"));
    await find("Draw").onclick();
    assert.equal(saved[0].data.comparisons.length, 1);
    assert.equal(saved[0].fits.get(1).state.tournament, "xado::Work");
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate chart starts today, changes period and inspects before and after each rating", () => {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  try {
    const now = new Date(2026, 2, 31, 12).getTime(), hour = 3600000;
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    const month = new Date(2026, 1, 28, 12).getTime();
    const rating = (at, before, after) => ({
      at,
      totalVariance: { before, after },
    });
    const log = [
      rating(now - hour, 1345.25, 1346),
      rating(now + 1, 5, 6),
      { at: now - 2 * hour },
      rating(month - 1, 9000, 9001),
      rating(month, 2500, 2400),
      rating(midnight, 1370, 1350),
      rating(now - 7 * 24 * hour, 1800, 1750),
      rating(now - 48 * hour, 1400, 1390),
    ];
    const chart = varianceChart();
    const render = chart;
    const totals = { variance: 1347, cards: 865, threshold: 865 };
    const root = render(log, totals, now);
    const find = (text) => root.all.find((el) => el.textContent === text);
    const plot = () => root.all.find((el) => el.role === "slider");
    assert.equal(find("Today")["aria-pressed"], "true");
    assert.ok(find("-23.0 · 2 ratings") && find("1370.0 → 1347.0"));
    const graph = plot().all.find((el) => el.tag === "svg");
    graph.getBoundingClientRect = () => ({ left: 20, width: 300 });
    plot().onpointermove({ clientX: 20 });
    assert.ok(find("1370.0 → 1350.0"));
    plot().onkeydown({ key: "ArrowRight", preventDefault() {} });
    assert.match(plot()["aria-valuetext"], /1345.3 → 1346.0/);
    for (
      const [range, summary] of [
        ["2d", "-53.0 · 3 ratings"],
        ["7d", "-453.0 · 4 ratings"],
        ["1m", "-1153.0 · 5 ratings"],
      ]
    ) {
      find(range).onclick();
      assert.equal(find(range)["aria-pressed"], "true");
      assert.ok(find("Badge clears at 865.0 or below"));
      assert.ok(find(summary));
    }
    const refreshed = render(log, { variance: 1348, cards: 864, threshold: 864 }, now);
    assert.ok(refreshed.all.some((el) => el.textContent === "-1152.0 · 5 ratings"));
    assert.ok(refreshed.all.some((el) => el.textContent === "Badge clears at 864.0 or below"));
    const empty = render([{ at: now }], { ...totals, variance: 100 }, now);
    assert.ok(empty.all.some((el) => el.textContent === "Badge clears at 865.0 or below"));
    assert.ok(
      empty.all.some((el) => el.textContent === "No variance recorded for this period yet."),
    );
    assert.ok(!empty.all.some((el) => el.role === "slider"));
    const single = render([rating(now, 0, 0)], { variance: 0, cards: 0, threshold: 0 }, now);
    const path = single.all.find((el) => el.tag === "path");
    assert.ok(path && !/NaN|Infinity/.test(path.d));
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Rate shows the tournament total and change after each saved answer, including the last", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
  };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.info.ratingsPerRound = 2;
    for (const id of [3, 4]) data.notes.push({ ...data.notes[1], id });
    data.info.count = data.notes.length;
    const { root, find, saved, initialTotal } = await startRate(data);
    const metric = () => root.all.find((el) => el.className === "rate-variance");
    const total = () => metric().children[1].textContent;
    let before = Number(initialTotal);
    assert.equal(total(), before.toFixed(1));
    await find("Skip").onclick();
    assert.equal(saved.length, 0);
    assert.equal(total(), before.toFixed(1));
    assert.equal(metric().children.length, 2);
    for (const key of ["A", "Space"]) {
      await root.all.find((el) => el["aria-keyshortcuts"] === key).onclick();
      const { rows } = await tournamentRankings(saved.at(-1));
      assert.equal(rows.length, 1);
      assert.equal(total(), rows[0].score.toFixed(1));
      const { totalVariance } = saved.at(-1).data.comparisons.at(-1);
      assert.equal(totalVariance.before.toFixed(1), before.toFixed(1));
      assert.equal(totalVariance.after, rows[0].score);
      const change = rows[0].score - before;
      const sign = change > 0 ? "+" : "";
      assert.equal(metric().children[2].textContent, "(" + sign + change.toFixed(1) + ")");
      before = rows[0].score;
    }
    assert.ok(find("Round complete."));
    await find("Continue").onclick();
    assert.equal(metric().children.length, 2);
    await find("End session").onclick();
    assert.equal(metric(), undefined);
    assert.ok(find("All tournaments"));
    assert.ok(root.all.some((el) => el.textContent?.endsWith(" · 2 ratings")));
    assert.ok(root.all.some((el) => el.role === "slider"));
    await find("Refit tournaments").onclick();
    assert.equal(saved.at(-1).data.info.model.count, 2);
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate pauses after the configured number of answers and ignores skips", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    for (const size of [5, 2, 1]) {
      const data = fixture();
      if (size !== 5) data.info.ratingsPerRound = size;
      for (const id of [3, 4, 5]) data.notes.push({ ...data.notes[1], id });
      data.info.count = data.notes.length;
      const { root, find, saved } = await startRate(data);
      assert.equal(find("Rate").tag, "h1");
      assert.equal(root.className, "rate-active");
      await find("Skip").onclick();
      for (let i = 1; i <= size; i++) {
        await find("Draw").onclick();
        assert.equal(find("Rate").tag, "h1");
        assert.equal(saved.length, i);
        assert.equal(!!find("Continue"), i === size);
        assert.equal(root.className === "rate-active", i < size);
      }
      await find("Continue").onclick();
      assert.equal(root.className, "rate-active");
      assert.ok(find("Draw"));
      assert.ok(!find("Round complete."));
      if (size === 2) {
        await find("Draw").onclick();
        assert.ok(!find("Continue"));
        await find("Draw").onclick();
        assert.ok(find("Continue"));
      }
    }
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate refreshes cached rankings and card rounds at lockout expiry", async () => {
  const previous = globalThis.document, clock = Date.now, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  let now = clock();
  Date.now = () => now;
  try {
    const data = withPriorities();
    for (const { state } of data.states) {
      state.covariance_by_parameter = { baseline: { baseline: 10 } };
    }
    data.info.lockouts = [{ kind: "note", id: 2, until: now + 1 }];
    const index = indexLibrary(data);
    const page = (nid) => {
      const root = new Element("section");
      const render = competitionsView(root, {}, nid);
      return {
        update: (next = index) => render(next),
        find: (text) => root.all.find((el) => el.textContent?.startsWith(text)),
      };
    };
    const all = page(), first = page(1), second = page(2);
    const badge = new Element("span");
    const updateBadge = rateBadge(new Element("button"), badge);
    const refresh = async (text) => {
      await Promise.all([first, second, all].map((p) => p.update()));
      for (let i = 0; i < 250 && !all.find(text); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(all.find(text));
    };
    await refresh("No tournament");
    await updateBadge(index);
    assert.ok(badge.hidden);
    assert.ok(first.find("No eligible opponents"));
    assert.ok(second.find("Locked out. Available in Rate from"));
    now++;
    await updateBadge(index);
    assert.equal(badge.hidden, false);
    await refresh("Start highest");
    assert.ok(first.find("Draw"));
    assert.ok(second.find("Draw"));
    const changed = indexLibrary({
      ...data,
      info: { ...data.info, lockouts: [{ kind: "folder", id: 2, until: now + 60000 }] },
    });
    await updateBadge(changed);
    assert.ok(badge.hidden);
    second.update(changed);
    assert.ok(!second.find("Draw") && second.find("Locked out."));
  } finally {
    Date.now = clock;
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate shows direct and inherited tags once for both cards and competing folders", async () => {
  const { document, scrollTo } = globalThis;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    const nested = fixtureFolder(3, 2, "xado::Child::Group");
    nested.parameters.branch = "one";
    data.folders.push(nested);
    data.folders[1].metadata = {
      ...structuredClone(data.notes[1]),
      id: 20,
      tags: ["Parent", "Shared"],
    };
    data.notes[1].schedules[0].folderId = 3;
    nested.metadata = { ...structuredClone(data.notes[1]), id: 21, tags: ["Folder"] };
    data.notes[0].tags = ["Card", "Shared"];
    const root = new Element("section");
    await competitionsView(root, {}, 1)(indexLibrary(data));
    const groups = root.all.filter((el) => el.className === "rate-tags");
    assert.equal(groups.length, 2);
    const tags = groups.map((group) => {
      assert.equal(
        group.all.find((el) => el.className === "tag-source").textContent,
        "Inherited from Child",
      );
      return group.all.filter((el) => el.className === "tag").map((el) => el.textContent).sort();
    });
    assert.deepEqual(tags.sort(), [["Card", "Parent", "Shared"], ["Folder", "Parent", "Shared"]]);
  } finally {
    Object.assign(globalThis, { document, scrollTo });
  }
});

Deno.test("Rate worker reports bounded progress and separate timings for fitting and pair search", async () => {
  const data = fixture();
  for (let id = 3; id <= 18; id++) data.notes.push({ ...structuredClone(data.notes[1]), id });
  data.info.count = data.notes.length;
  const input = problem(indexLibrary(data));
  for (const requiredNid of [undefined, 1]) {
    const events = { factor: [], project: [], pairs: [] }, steps = [];
    const result = await fit(
      { input, tournament: "xado", exclude: [], ask: true, requiredNid },
      undefined,
      (stage, timing) => steps.push([stage, timing]),
      (stage, done, total) => events[stage].push([done, total]),
    );
    assert.ok(result.question);
    assert.deepEqual(steps.map(([stage]) => stage), ["Priority fit", "pair search", "apply fit"]);
    assert.match(steps[1][1].join(" "), /optimise .*factor .*project/);
    for (const reports of Object.values(events)) {
      assert.ok(reports.length >= 2 && reports.length <= 41);
      const total = reports[0][1];
      assert.deepEqual(reports[0], [0, total]);
      assert.deepEqual(reports.at(-1), [total, total]);
      assert.ok(reports.every(([done, n], i) => n === total && (!i || done > reports[i - 1][0])));
    }
    assert.equal(events.pairs[0][1], requiredNid ? 17 : 18 * 17 / 2);
  }
});

Deno.test("Rate from a card keeps it in every comparison across refits, skips and round breaks", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.folders[1].parameters.branch = "recursive";
    for (let id = 3; id <= 11; id++) data.notes.push({ ...structuredClone(data.notes[1]), id });
    data.info.count = data.notes.length;
    for (const note of data.notes) {
      note.title = "Card " + note.id;
      note.fields.Maction = "Do " + note.id;
      note.fields.Notes = "Notes " + note.id;
      if (note.id >= 10) note.schedules[0].folderId = 1;
    }
    addPending(data, data.notes[8].id);
    const base = indexLibrary(data);
    let index = ensureFolder(base, base.folders.get(2));
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    let route;
    const page = cardActions(index, { go: (r) => route = r }, index.notes.get(4));
    await page.all.find((el) => el.textContent === "Rate").onclick();
    assert.equal(route, "#competitions/4");
    assert.equal(ratePage(route).nid, 4);
    assert.equal(ratePage("#competitions/0"), undefined);
    const render = competitionsView(root, {
      go: (r) => route = r,
      save: async (old, apply) => {
        assert.equal(old, index);
        index = await apply();
        render(index);
        return index;
      },
    }, ratePage(route).nid);
    await render(index);
    const originalPair = root.all.filter((el) => el.className === "rate-title").map((el) =>
      el.textContent
    );
    index = editCard(index, 4, { notes: "Edited during Rate" });
    render(index);
    assert.ok(find("Edited during Rate"));
    assert.deepEqual(
      root.all.filter((el) => el.className === "rate-title").map((el) => el.textContent),
      originalPair,
    );
    const seen = new Set();
    const checkPair = () => {
      const copies = root.all.filter((el) => el.className === "rate-copy");
      assert.equal(copies.length, 2);
      const pair = copies.map((copy) => {
        const [title, maction, notes] = copy.children;
        const id = Number(title.textContent.split(" ")[1]);
        assert.equal(maction.textContent, "Do " + id);
        assert.equal(notes.textContent, id === 4 ? "Edited during Rate" : "Notes " + id);
        return id;
      });
      assert.ok(pair.includes(4));
      const peer = pair.find((id) => id !== 4);
      assert.ok(peer >= 1 && peer <= 8 && !seen.has(peer));
      seen.add(peer);
    };
    checkPair();
    await find("Skip").onclick();
    for (let count = 1; count <= 5; count++) {
      checkPair();
      await find("Draw").onclick();
      assert.equal(index.data.info.model.count, count);
      const event = index.data.comparisons.at(-1);
      assert.ok(event.first.nid === 4 || event.second.nid === 4);
      assert.equal(index.fits.get(4).state.tournament, "xado::Child");
      assert.equal(index.fits.get(10).state.tournament, "xado");
      const { rows } = await tournamentRankings(index);
      const child = rows.find((row) => row.tournament === "xado::Child");
      assert.equal(rows.length, 2);
      assert.equal(event.totalVariance.after, rows.reduce((sum, row) => sum + row.score, 0));
      const metric = root.all.find((el) => el.className === "rate-variance");
      assert.equal(metric.children[1].textContent, child.score.toFixed(1));
    }
    assert.ok(find("Round complete."));
    index = indexLibrary(structuredClone(index.data));
    render(index);
    assert.ok(find("Round complete.") && !find("Draw"));
    await find("Continue").onclick();
    checkPair();
    await find("Draw").onclick();
    assert.ok(find("No new pairs available in this session.") && !find("Draw"));
    await find("End session").onclick();
    assert.equal(route, "#card/4");
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("card Rate follows the card into a new tournament after an edit", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.folders[1].parameters.branch = "recursive";
    data.notes[1].title = "Former opponent";
    const base = indexLibrary(data);
    let index = ensureFolder(base, base.folders.get(2));
    const edit = { folder: 1, notes: "", url: "", recurring: false, tags: [] };
    index = editCard(index, undefined, { ...edit, title: "New opponent" });
    const root = new Element("section");
    const find = (title) => root.all.find((el) => el.textContent === title);
    const render = competitionsView(root, { save: async (_, apply) => index = await apply() }, 1);
    await render(index);
    assert.ok(find("Former opponent") && !find("New opponent"));
    index = editCard(index, 1, { ...edit, title: "Moved card" });
    render(index);
    for (let i = 0; i < 500 && !find("Draw"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    // At the root, the recursive folder itself and the new card are both opponents.
    const opponent = () => {
      assert.ok(find("Overall") && find("Moved card") && !find("Former opponent"));
      return root.all.find((el) => el.className === "rate-title" && el.textContent !== "Moved card")
        .textContent;
    };
    const first = opponent();
    await find("Skip").onclick();
    assert.deepEqual([first, opponent()].sort(), ["Child", "New opponent"]);
    await find("Draw").onclick();
    const event = index.data.comparisons.at(-1);
    assert.ok(event.first.nid === 1 || event.second.nid === 1);
    assert.equal(index.fits.get(1).state.tournament, "xado");
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate can stop, leave or retry a stalled pair search without losing or duplicating a rating", async () => {
  const { document, scrollTo, Worker, setTimeout, clearTimeout } = globalThis;
  const log = [];
  setFitLog((line, issue) => log.push({ line, issue }));
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  const timers = new Map(), jobs = [];
  globalThis.setTimeout = (fn, ms) => {
    timers.set(fn, ms);
    return fn;
  };
  globalThis.clearTimeout = (fn) => timers.delete(fn);
  class SilentWorker {
    postMessage() {
      jobs.push(this);
    }
    phase(phase) {
      this.onmessage({ data: { phase } });
    }
    terminate() {
      this.stopped = true;
    }
  }
  globalThis.Worker = SilentWorker;
  function expire(ms) {
    assert.deepEqual([...timers.values()], [ms]);
    timers.keys().next().value();
  }
  try {
    const data = fixture();
    data.notes[0].title = "Private title";
    let index = indexLibrary(data);
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    let route;
    const actions = { go: (r) => route = r, save: async (_, apply) => index = await apply() };
    const render = competitionsView(root, actions, 1);
    const first = render(index);
    await find("Stop").onclick();
    await first;
    assert.ok(jobs[0].stopped && route === "#card/1" && !find("Retry"));
    assert.equal(timers.size, 0);

    const second = render(index);
    render.dispose();
    await second;
    assert.ok(jobs[1].stopped);
    assert.equal(timers.size, 0);

    const view = competitionsView(root, actions, 1);
    const silent = view(index);
    expire(10000);
    await silent;
    assert.ok(jobs[2].stopped && find("Retry"));
    assert.match(log.at(-1).line, /timed out while starting the worker/);
    assert.equal(log.at(-1).issue, true);

    const choosing = find("Retry").onclick();
    jobs[3].phase("fitting");
    jobs[3].phase("choosing");
    const meter = () => root.all.find((el) => el.tag === "progress");
    jobs[3].onmessage({ data: { progress: { stage: "pairs", done: 1, total: 2 } } });
    assert.ok(find("Searching for the next pair…"));
    assert.equal(meter().value, 1);
    assert.equal(meter().max, 2);
    expire(60000);
    await choosing;
    assert.ok(!meter());
    assert.ok(jobs[3].stopped && find("Timed out while choosing a pair. Try again."));
    assert.match(log.at(-1).line, /timed out while choosing a pair/);
    assert.equal(timers.size, 0);

    globalThis.Worker = Worker;
    await find("Retry").onclick();
    assert.equal(timers.size, 0);
    globalThis.Worker = SilentWorker;
    const stalledSave = find("Draw").onclick();
    jobs[4].phase("fitting");
    assert.ok(find("Refitting Priority…") && meter());
    jobs[4].onmessage({ data: { progress: { stage: "factor", done: 5, total: 20 } } });
    assert.ok(find("Estimating Priority uncertainty…"));
    assert.equal(meter().max, 20);
    assert.equal(meter().value, 5);
    expire(60000);
    await stalledSave;
    assert.ok(!meter());
    assert.ok(jobs[4].stopped && find("Timed out while fitting the model. Try again."));
    assert.ok(find("Draw"));
    assert.equal(index.data.comparisons.length, 0);

    Object.assign(globalThis, { Worker, setTimeout, clearTimeout });
    const save = find("Draw").onclick();
    view.dispose();
    await save;
    assert.equal(index.data.comparisons.length, 1);
    assert.ok(!JSON.stringify(log).includes("Private title"));
  } finally {
    setFitLog(undefined);
    Object.assign(globalThis, { document, scrollTo, Worker, setTimeout, clearTimeout });
  }
});

Deno.test("card Rate explains shared Priority, follows eligibility and respects a custom round size", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.info.ratingsPerRound = 1;
    data.folders[1].parameters.branch = "one";
    const base = indexLibrary(data);
    let i = ensureFolder(base, base.folders.get(2));
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const render = competitionsView(root, { save: (_, apply) => apply() }, 1);
    render(i);
    assert.ok(find("Priority is shared by Child."));
    i = updateParameters(i, 2, { ...i.folders.get(2).parameters, branch: false });
    await render(i);
    assert.ok(!root.all.some((el) => el.className === "rate-maction"));
    await find("Draw").onclick();
    assert.ok(find("Round complete."));
    await find("Continue").onclick();
    assert.ok(!find("Draw"));
    i = awaiting(i, 2);
    render(i);
    assert.ok(find("No eligible opponents."));
    i = claimTouch(i, i.pendingClaims.get(2)[0].id, { bounty: 1 });
    await render(i);
    assert.ok(find("Draw"));
    render(awaiting(i, 1));
    assert.ok(
      !find("Draw") && root.all.some((el) => el.textContent?.startsWith("Live cards sit out")),
    );
    const missing = competitionsView(root, {}, 9999);
    missing(i);
    assert.ok(find("This card no longer exists.") && !find("Draw"));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate Lockout replaces the pair without a vote and excludes inactive entries from variance and counts", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    for (let id = 3; id <= 5; id++) data.notes.push({ ...structuredClone(data.notes[1]), id });
    data.info.count = 5;
    for (const note of data.notes) note.title = "Item " + note.id;
    addPending(data, data.notes[3].id);
    data.info.lockouts = [{ kind: "note", id: 5, until: Date.now() + 60000 }];
    const { root, find, saved, render } = await startRate(data);
    const titles = () =>
      root.all.filter((el) => el.className === "rate-title").map((el) => el.textContent);
    const [first, second] = titles();
    assert.ok(titles().every((title) => ["Item 1", "Item 2", "Item 3"].includes(title)));
    const lock = root.all.find((el) => el["aria-label"] === "Lockout · A · " + first);
    await lock.onclick();
    assert.equal(selectionIn(dialog), "Lock this card");
    selectTimingMode(dialog, "duration").value = "1h";
    await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    assert.ok(!dialog.open);
    assert.equal(saved.length, 1);
    const locked = saved[0];
    assert.equal(locked.data.comparisons.length, 0);
    assert.equal(locked.data.info.lockouts.at(-1).id, Number(first.slice(-1)));
    render(locked);
    for (let i = 0; i < 250 && !find("Draw"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(find("0 answered"));
    assert.ok(titles().includes(second) && !titles().includes(first));
    assert.equal(titles().length, 2);
    const { total, rows } = await tournamentRankings(locked);
    assert.equal(total.cards, 2);
    assert.equal(total.threshold, 2);
    assert.equal(rows[0].cards, 2);
    const pairOnly = await tournamentRankings(indexLibrary(fixture()));
    assert.equal(total.variance, pairOnly.total.variance);
    const metric = root.all.find((el) => el.className === "rate-variance");
    assert.equal(metric.children[1].textContent, total.variance.toFixed(1));
    await find("Draw").onclick();
    const [entry] = saved[1].data.comparisons;
    assert.equal(entry.totalVariance.before, total.variance);
    assert.equal(entry.totalVariance.after, (await tournamentRankings(saved[1])).total.variance);
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate locks a competing folder by folder ID and never creates a metadata card lock", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.folders[1].parameters.branch = "one";
    data.notes[1].schedules[0].folderId = 1;
    const base = indexLibrary(data);
    const index = ensureFolder(base, base.folders.get(2));
    const { root, saved } = await startRate(index.data);
    const box = root.all.find((el) =>
      el.className === "rate-item" && el.all.some((n) => n.textContent?.includes("Folder · Child"))
    );
    await box.all.find((el) => el.textContent === "Lockout").onclick();
    assert.equal(selectionIn(dialog), "Child");
    assert.deepEqual(folderChoices(openFolders(dialog)), [["2", "Child"]]);
    selectTimingMode(dialog, "duration").value = "1h";
    await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    const [entry] = saved[0].data.info.lockouts;
    assert.equal(entry.kind, "folder");
    assert.equal(entry.id, 2);
    assert.equal(saved[0].data.comparisons.length, 0);
    assert.deepEqual((await tournamentRankings(saved[0])).total, {
      variance: 0,
      cards: 0,
      threshold: 0,
    });
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate accepts the whole card or the central Draw button and keeps Edit independent", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    for (const outcome of ["first", "second", "draw"]) {
      const { root, find, saved } = await startRate(fixture());
      assert.ok(!find("Choose A") && !find("Choose B"));
      const matchup = root.all.find((el) => el.className === "rate-matchup");
      const [left, draw, right] = matchup.all.find((el) =>
        el.className === "choices rate-choices"
      ).children;
      assert.equal(draw, find("Draw"));
      for (const box of [left, right]) {
        const [card, tools] = box.children;
        const [edit, lockout] = tools.children;
        assert.equal(lockout.textContent, "Lockout");
        assert.equal(card.tag, "button");
        assert.ok(card.all.some((el) => el.textContent === "Same"));
        assert.equal(edit.textContent, "Edit");
        await edit.onclick();
        assert.ok(dialog.open);
        dialog.close();
        assert.equal(saved.length, 0);
      }
      const vote = { first: left.children[0], second: right.children[0], draw }[outcome];
      await Promise.all([vote.onclick(), vote.onclick()]);
      assert.equal(saved.length, 1);
      assert.deepEqual(saved[0].data.comparisons.map((entry) => entry.outcome), [outcome]);
      assert.ok(find("Last answer saved · model refitted"));
    }
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Rate shortcuts submit the visible choice once and leave dialogs and other controls alone", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    querySelector: (selector) => selector === "dialog[open]" && dialog.open ? dialog : null,
  };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.notes.push({ ...data.notes[1], id: 3 });
    data.info.count = 3;
    data.info.ratingsPerRound = 3;
    const { root, find, saved } = await startRate(data);
    let pending;
    root.querySelector = (selector) =>
      root.all.find((el) =>
        el.tag === "button" && el["aria-keyshortcuts"] &&
        selector === `button[aria-keyshortcuts="${el["aria-keyshortcuts"]}"]`
      );
    const press = (key, options = {}) => {
      let prevented = false;
      rateShortcut(root, { key, preventDefault: () => prevented = true, ...options });
      return prevented;
    };
    dialog.open = true;
    assert.ok(!press("a") && !press(" "));
    dialog.open = false;
    document.activeElement = { closest: (selector) => selector.includes("textarea") };
    assert.ok(!press("b"));
    document.activeElement = { closest: (selector) => selector.includes("summary") };
    assert.ok(!press(" "));
    document.activeElement = null;
    for (const flag of ["metaKey", "ctrlKey", "altKey", "isComposing", "defaultPrevented"]) {
      assert.ok(!press("a", { [flag]: true }));
    }
    assert.ok(!press("x"));
    for (const [key, outcome] of [["a", "first"], ["b", "second"], [" ", "draw"]]) {
      const [left, draw, right] = root.all.find((el) =>
        el.className === "choices rate-choices"
      ).children;
      for (const vote of [left.children[0], draw, right.children[0]]) {
        vote.click = () => pending = vote.onclick();
      }
      pending = undefined;
      press(key, { repeat: true });
      assert.equal(pending, undefined);
      assert.ok(press(key));
      assert.ok(!press("b")); // The worker is still saving the answer.
      await pending;
      assert.equal(saved.at(-1).data.comparisons.at(-1).outcome, outcome);
    }
    assert.equal(saved.length, 3);
    assert.ok(find("Round complete."));
    assert.ok(!press("a") && !press(" "));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Contract lists recent touches in a table, newest first, before and after a draw", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const data = withPriorities();
    const now = Date.now();
    const add = (nid, hoursAgo, title) => {
      const at = now - hoursAgo * 3600000;
      data.touches.push({ id: nid + "/" + at, nid, at, title, source: "Xado" });
      return new Date(at).toISOString();
    };
    const render = contractView(root, {});
    render(indexLibrary(data));
    assert.ok(root.all.some((el) => el.textContent === "No recent touches."));
    data.notes[1].schedules[0].folderId = 1;
    const earlier = add(1, 47, "First");
    const latest = add(2, 1, "Latest");
    const repeated = add(1, 2, "Again");
    add(1, 49, "Too old");
    add(2, -1, "In the future");
    add(99, 2, "Removed");
    render(indexLibrary(data));
    const check = () => {
      assert.ok(root.all.some((el) => el.textContent === "Touched in the last 48 hours · 3"));
      const table = root.all.find((el) => el.className === "recent-touches");
      const [head, body] = table.children;
      assert.deepEqual(head.all.filter((c) => c.tag === "th").map((c) => c.textContent), [
        "Title",
        "Folder",
        "Touched",
      ]);
      assert.deepEqual(
        body.children.map(({ children: [title, folder, time] }) => [
          title.textContent,
          folder.textContent,
          time.children[0].dateTime,
        ]),
        [
          ["Latest", "No folder", latest],
          ["Again", "Child", repeated],
          ["First", "Child", earlier],
        ],
      );
    };
    check();
    await root.all.find((el) => el.textContent === "Strong priority").onclick();
    check();
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Contract offers one card by default and can choose any of many distinct options", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const boxes = () => root.all.find((el) => el.className === "choices").children;
    for (const count of [1, 3, 27]) {
      const data = fixture();
      while (data.notes.length < count) {
        data.notes.push({ ...data.notes[1], id: data.notes.length + 1 });
      }
      data.info.count = data.notes.length;
      if (count > 1) data.info.contractOptions = count;
      for (const note of data.notes) note.title = "Task " + note.id;
      let saved;
      contractView(root, { save: (_, apply) => saved = apply() })(
        indexLibrary(withPriorities(data)),
      );
      await find("Weak priority").onclick();
      assert.equal(boxes().length, count);
      assert.ok(find("No discrete requirements"));
      assert.ok(!root.all.some((el) => el.textContent?.startsWith("Excuses")));
      const titles = boxes().map((box) => box.all.find((el) => el.tag === "h2").textContent);
      assert.equal(new Set(titles).size, count);
      const choose = count === 1 ? "Choose" : count === 3 ? "Choose C" : "Choose AA";
      assert.ok(boxes().at(-1).all.includes(find(choose)));
      await find(choose).onclick();
      assert.equal(saved.data.touches.at(-1).title, titles.at(-1));
      await find("New contract").onclick();
      assert.equal(boxes().length, data.notes.length - 1);
      assert.ok(!boxes().some((box) => box.all.some((el) => el.textContent === titles.at(-1))));
    }
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("New contract draws fresh choices with the same preset after a touch", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const click = (text) => find(text).onclick();
    const drew = () => root.all.some((el) => el.textContent?.startsWith("Draw β"));
    const data = withPriorities();
    data.info.contractOptions = 2;
    data.notes[0].recurring = true;
    const index = indexLibrary(data);
    const render = contractView(root, { save: (_, change) => change() });
    render(index);
    assert.ok(!find("Reset session") && !find("Change preset"));
    await click("Strong priority");
    assert.ok(drew() && find("Choose A") && find("Choose B"));
    assert.equal(root.all.filter((el) => el.className === "recurring-mark").length, 1);
    assert.ok(!find("Resample") && !find("Excuses for both"));
    assert.ok(!find("Reset session") && !find("Change preset") && !find("Weak priority"));
    render(index);
    assert.ok(!drew() && find("Choose A") && find("Choose B"));
    await click("Choose A");
    await click("New contract");
    assert.ok(drew() && find("Choose") && !find("Choose B"));
    assert.ok(find("Strong priority") && !find("Choose a preset") && !find("Weak priority"));
    assert.ok(!root.all.some((el) => el.textContent?.startsWith("Live cards")));
    assert.ok(find("Touched in the last 48 hours · 1"));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("tapping one requirement marks it unsatisfied through New contract until leaving Contract", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const { data } = requirementFixture();
    data.info.contractOptions = 2;
    data.notes[0].tags = ["Tools", "Outdoors"];
    data.notes[0].title = "Needs tools";
    data.notes[1].tags = ["Outdoors"];
    data.notes[1].title = "Walk";
    let index = indexLibrary(data);
    let saves = 0;
    contractView(root, {
      save: (_, change) => {
        saves++;
        return index = change();
      },
    })(index);
    await find("Work").onclick();
    const boxes = root.all.find((el) => el.className === "choices").children;
    const task = boxes.find((box) => box.all.includes(find("Needs tools")));
    const names = task.all.filter((el) => el.className === "contract-requirement");
    assert.deepEqual(names.map((el) => el.textContent), ["Tools", "Outdoors"]);
    assert.equal(names[0].tag, "button");
    await names[0].onclick();
    assert.equal(saves, 0);
    assert.ok(find("Tools, Quiet") && find("Walk") && !find("Needs tools"));
    await find("Choose").onclick();
    await find("New contract").onclick();
    assert.ok(find("Work") && find("Tools, Quiet") && find("Walk"));
    assert.ok(!find("Choose") && !find("Choose B") && !find("Needs tools"));
    assert.ok(root.all.some((el) => el.textContent?.startsWith("No eligible cards.")));
    contractView(root, {})(index);
    assert.ok(find("Choose a preset") && !find("Tools, Quiet"));
    await find("Work").onclick();
    assert.ok(find("Choose") && !find("Choose B") && find("Needs tools"));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Go to item opens the touched card even when both Contract titles match", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    for (const choice of ["Choose A", "Choose B"]) {
      const root = new Element("section");
      const find = (text) => root.all.find((el) => el.textContent === text);
      const data = fixture();
      data.info.contractOptions = 2;
      data.info.scoreEntropy = .72;
      data.notes.push({ ...data.notes[1], id: 3, tags: ["hidden"] });
      data.info.count = data.notes.length;
      data.info.settings = {
        rules: [{
          name: "Visible",
          description: "",
          tags: ["hidden"],
          folders: [],
          outside: false,
          detector: "manual",
          implies: [],
        }],
        presets: [{
          label: "Strong priority",
          entropy: 1.3,
          available: [],
          unavailable: ["Visible"],
          bounds: [],
        }],
        historical: [],
        homes: [],
      };
      const index = indexLibrary(withPriorities(data));
      const routes = [];
      let saved;
      const render = contractView(root, {
        save: (_, change) => saved = change(),
        go: (route) => routes.push(route),
      });
      render(index);
      await find("Strong priority").onclick();
      assert.ok(!find("Go to item"));
      const boxes = root.all.find((el) => el.className === "choices").children;
      const scores = boxes.map((box) => box.all.find((el) => el.className === "card-score"));
      assert.ok(scores.every((el) => el.textContent.startsWith("Score ")));
      const selected = scores[choice === "Choose A" ? 0 : 1];
      const value = Number(selected.title);
      const rounded = Number(value.toPrecision(4));
      assert.ok(scores.some((el) => Number(el.title) > 1));
      assert.ok(scores.some((el) => Number(el.title) < 1));
      await find(choice).onclick();
      assert.ok(find("Touch saved"));
      const touched = saved.data.touches.at(-1);
      assert.equal(touched.score, value);
      assert.equal(touched.score, itemScore(index, index.notes.get(touched.nid), touched.at));
      assert.notEqual(value, rounded);
      assert.equal(find("Score at touch " + rounded).title, String(value));
      assert.deepEqual(saved.pendingClaims.get(touched.nid), [touched]);
      await find("Go to item").onclick();
      assert.deepEqual(routes, ["#card/" + touched.nid]);
      assert.equal(saved.touches.size, index.touches.size + 1);
      await find("New contract").onclick();
      assert.ok(find("Choose") && !find("Choose B") && !find("Go to item"));
      assert.ok(find("Score at touch " + rounded));
    }
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Touch with note records the selected Contract item’s own Score", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    for (const [k, letter] of ["A", "B"].entries()) {
      const data = withPriorities();
      data.info.contractOptions = 2;
      data.notes[1].title = "Second";
      const index = indexLibrary(data);
      let saved;
      const root = new Element("section");
      const find = (text) => root.all.find((el) => el.textContent === text);
      contractView(root, { save: (_, apply) => saved = apply() })(index);
      await find("Strong priority").onclick();
      const box = root.all.find((el) => el.className === "choices").children[k];
      const score = box.all.find((el) => el.className === "card-score");
      const title = box.all.find((el) => el.tag === "h2").textContent;
      const action = box.all.find((el) => el.textContent === "Touch with note");
      assert.equal(action["aria-label"], "Touch with note · " + letter + " · " + title);
      await action.onclick();
      assert.equal(saved, undefined);
      assert.ok(dialog.open && dialog.all.some((el) => el.textContent === "Choose " + letter));
      const text = "Progress on " + letter;
      dialog.all.find((el) => el.tag === "textarea").value = text;
      await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
      assert.ok(!dialog.open && find("Touch saved") && find("Go to item"));
      assert.equal(saved.touches.size, index.touches.size + 1);
      const event = saved.data.touches.at(-1);
      assert.equal(event.note, text);
      assert.equal(event.title, title);
      assert.equal(event.score, Number(score.title));
      await find("New contract").onclick();
      assert.ok(find("Choose") && !find("Choose B"));
    }
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Contract recomputes a recurring item's score when confirming a delayed touch", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo, clock = Date.now;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const data = withPriorities();
    data.info.contractOptions = 2;
    data.info.scoreEntropy = .7;
    data.notes[0].recurring = true;
    data.notes[0].title = "First";
    data.states[0].state.baseline_mean = .5;
    const index = indexLibrary(data);
    let now = data.notes[0].touches[0] + 1;
    Date.now = () => now;
    let saved;
    const root = new Element("section");
    const find = (el, text) => el.all.find((e) => e.textContent === text);
    contractView(root, { save: (_, apply) => saved = apply() })(index);
    await find(root, "Strong priority").onclick();
    const boxes = root.all.find((el) => el.className === "choices").children;
    const first = boxes.find((box) => find(box, "First"));
    const preview = Number(first.all.find((el) => el.className === "card-score").title);
    assert.equal(preview, itemScore(index, index.notes.get(1), now));
    assert.ok(preview < 1);
    await find(first, "Touch with note").onclick();
    now += 86400000;
    const expected = itemScore(index, index.notes.get(1), now);
    assert.ok(expected > 1);
    await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    assert.equal(saved.data.touches.at(-1).score, expected);
    assert.equal(root.all.find((el) => el.className === "card-score").title, String(expected));
  } finally {
    Date.now = clock;
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("comparison lists show both question ages before expansion and confirm deletion by ID", async () => {
  const previous = globalThis.document, confirm = globalThis.confirm;
  const elements = new Map();
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element("div"));
      return elements.get(id);
    },
  };
  try {
    const data = fixture();
    const base = indexLibrary(data);
    const at = Date.now();
    const record = (a, b, t) =>
      answer(
        base,
        {
          first: { nid: 1, days: a },
          second: { nid: 2, days: b },
        },
        "draw",
        t,
      );
    const older = { ...record(null, 0, at - 1), archived: true };
    const current = record(.5, 3, at);
    for (const page of ["#comparisons", "#comparisons/2"]) {
      let index = indexLibrary({ ...data, comparisons: [older, current] });
      const actions = {
        save: async (old, apply) => {
          assert.equal(old, index);
          index = await apply();
        },
      };
      renderActivity(index, page, "", true, actions);
      const [recent, archived] = elements.get("rows").children;
      const ages = (row) =>
        row.children[0].all.filter((el) => el.className === "touch-age")
          .map((el) => el.textContent);
      assert.deepEqual(ages(recent), ["12 hours since touch", "3 days since touch"]);
      assert.deepEqual(ages(archived), ["Constant", "Just touched"]);
      for (const remaining of [[older], []]) {
        const row = elements.get("rows").children[0];
        assert.equal(row.children.length, 1);
        row.open = true;
        row.ontoggle();
        const remove = row.all.find((el) => el.textContent === "Delete comparison");
        const before = index;
        globalThis.confirm = () => false;
        await remove.onclick();
        assert.equal(index, before);
        globalThis.confirm = (question) => {
          assert.match(question, /Delete the comparison/);
          return true;
        };
        await remove.onclick();
        assert.equal(index.data.info.model, undefined);
        assert.ok(index.data.info.priorityPending);
        assert.deepEqual(index.data.comparisons, remaining);
        assert.equal(index.data.touches, data.touches);
        renderActivity(index, page, "", true, actions);
        assert.equal(elements.get("rows").children.length, remaining.length);
      }
    }
  } finally {
    globalThis.document = previous;
    globalThis.confirm = confirm;
  }
});

Deno.test("expanding a card touch lets you correct its local time or confirm deletion", async () => {
  const previous = globalThis.document, confirm = globalThis.confirm;
  const elements = new Map(), dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  elements.set("edit-dialog", dialog);
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element("div"));
      return elements.get(id);
    },
  };
  try {
    const data = fixture();
    const at = new Date(2025, 6, 3, 10, 30, 42, 456).getTime();
    data.touches.push({
      at,
      id: "1/" + at,
      nid: 1,
      title: "Visit",
      score: 2,
      note: "Full note",
      source: "Xado",
    });
    data.notes[0].touches.unshift(at);
    let index = indexLibrary(data);
    const original = index;
    const actions = { save: (_, change) => index = change() };
    const expand = (page) => {
      renderActivity(index, page, "", true, actions);
      const row = elements.get("rows").children[0];
      row.open = true;
      row.ontoggle();
      return row;
    };
    const click = (name) =>
      expand("#touches/1").all.find((el) => el.textContent === name).onclick();
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    assert.ok(!expand("#touches").all.some((el) => el.textContent === "Delete touch"));
    await click("Edit touch");
    assert.equal(localTimeFields(dialog).value, "2025-07-03T10:30");
    await submit();
    assert.equal(index, original);
    await click("Edit touch");
    for (const invalid of ["", "2025-02-30T08:30", "2099-01-03T10:00"]) {
      localTimeFields(dialog).value = invalid;
      await submit();
      assert.ok(dialog.open);
      assert.equal(index, original);
    }
    localTimeFields(dialog).value = "2025-01-02T14:40";
    await submit();
    assert.ok(!dialog.open);
    const moved = new Date(2025, 0, 2, 14, 40).getTime();
    assert.equal(index.notes.get(1).touches[0], moved);
    assert.equal(index.touches.get("1/" + moved).note, "Full note");
    assert.equal(index.touches.get("1/" + moved).score, 2);
    assert.ok(!index.touches.has("1/" + at));
    const beforeDelete = index;
    let prompt;
    globalThis.confirm = (text) => {
      prompt = text;
      return false;
    };
    await click("Delete touch");
    assert.match(prompt, /Visit.*points/s);
    assert.match(prompt, /14:40:00/);
    assert.equal(index, beforeDelete);
    globalThis.confirm = () => true;
    await click("Delete touch");
    assert.deepEqual(index.notes.get(1).touches, [86400000]);
    assert.deepEqual(index.data.touches, [data.touches[0]]);
  } finally {
    globalThis.document = previous;
    globalThis.confirm = confirm;
  }
});

Deno.test("Touch history shows Scores above and below one and leaves unscored events blank", () => {
  const previous = globalThis.document;
  const elements = new Map();
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element("div"));
      return elements.get(id);
    },
  };
  try {
    const data = fixture();
    const text = "Read <b>chapter one</b>\nCheck the diagram\nFinish tomorrow";
    data.touches.push({
      id: "1/90000000",
      nid: 1,
      title: "Now",
      note: text,
      at: 90000000,
      source: "Xado",
      score: 2.5,
    });
    data.touches.push({
      id: "1/88000000",
      nid: 1,
      title: "Earlier",
      at: 88000000,
      source: "Xado",
      score: .25,
    });
    for (const page of ["#touches", "#touches/1"]) {
      renderActivity(indexLibrary(data), page, "", true);
      const [recent, earlier, old] = elements.get("rows").children;
      const preview = recent.children[0].all.find((el) => el.className === "touch-note");
      assert.equal(preview.textContent, text);
      assert.ok(!earlier.all.some((el) => el.className === "touch-note"));
      assert.ok(!old.all.some((el) => el.className === "touch-note"));
      assert.ok(recent.all.some((el) => el.textContent === "Score 2.5"));
      assert.ok(earlier.all.some((el) => el.textContent === "Score 0.25"));
      assert.ok(!old.all.some((el) => el.className === "card-score"));
      recent.open = true;
      recent.ontoggle();
      assert.ok(!recent.all.some((el) => el.textContent === "Delete comparison"));
      assert.ok(recent.all.some((el) => el.textContent === "Score at touch"));
      assert.ok(recent.all.some((el) => el.tag === "dd" && el.children[0] === "2.5"));
      assert.equal(preview.textContent, text);
      renderActivity(indexLibrary(data), page, "tomorrow", true);
      assert.equal(elements.get("rows").children.length, 1);
      assert.ok(elements.get("rows").all.some((el) => el.textContent === text));
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("either Contract choice creates a pending touch and its Live row", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const data = withPriorities();
    data.info.contractOptions = 2;
    for (const note of data.notes) {
      note.title = "Task " + note.id;
      note.fields.Url = "https://example.org/" + note.id;
    }
    const index = indexLibrary(data);
    const before = structuredClone(index.data);
    const routes = [];
    const saves = [];
    const actions = {
      save: (from, change) => {
        assert.equal(from, index);
        const next = change();
        saves.push(next);
        return next;
      },
      go: (path) => routes.push(path),
    };
    for (const [side, letter] of ["A", "B"].entries()) {
      contractView(root, actions)(index);
      assert.ok(!root.all.some((el) => el.textContent?.startsWith("Live cards")));
      await find("Strong priority").onclick();
      const box = root.all.find((el) => el.className === "choices").children[side];
      const title = box.all.find((el) => el.tag === "h2").textContent;
      const note = index.data.notes.find((note) => note.title === title);
      assert.ok(!find("Choose " + letter + " (no touch)"));
      assert.ok(!find("Set live"));
      await box.all.find((el) => el.textContent === "Choose " + letter).onclick();
      assert.ok(find("Touch saved"));
      assert.ok(find(title));
      assert.equal(find(note.fields.Url).href, note.fields.Url);
      await find("Go to item").onclick();
      assert.equal(routes.pop(), "#card/" + note.id);
      assert.equal(saves.at(-1).data.touches.length, before.touches.length + 1);
      assert.equal(saves.at(-1).pendingClaims.get(note.id).length, 1);
      assert.deepEqual(index.data, before);
      await find("New contract").onclick();
      assert.ok(!find("Choose a preset"));
      assert.ok(!root.all.some((el) => el.textContent?.startsWith("Live cards")));
      const count = new Element("span"), live = new Element("div");
      renderLiveCards(count, live, saves.at(-1), actions);
      assert.equal(count.textContent, "1");
      const table = live.all.find((el) => el.tag === "table");
      assert.deepEqual(table.all.filter((el) => el.tag === "th").map((el) => el.textContent), [
        "Title",
        "Folder",
        "Touched",
        "Score",
        "Actions",
      ]);
      const [card, folder, touched, score] = table.all.find((el) =>
        el.tag === "tbody"
      ).children[0].children;
      const saved = saves.at(-1).data.touches.at(-1);
      assert.equal(touched.children[0].tag, "time");
      assert.equal(Date.parse(touched.children[0].dateTime), saved.at);
      assert.equal(score.children[0].title, String(saved.score));
      assert.equal(score.children[0].textContent, String(Number(saved.score.toPrecision(4))));
      assert.ok(!card.all.some((el) => el.tag === "time" || el.className === "card-score"));
      const link = card.children[0];
      assert.equal(link.textContent, title);
      assert.equal(folder.textContent, "Child");
      assert.ok(link.all.some((el) => el.className === "live-mark"));
      await link.onclick();
      assert.equal(routes.pop(), "#card/" + note.id);
      assert.ok(!root.all.some((el) => el.textContent?.startsWith("Live cards")));
      const choices = root.all.find((el) => el.className === "choices");
      assert.equal(choices.children.length, 1);
      assert.ok(!choices.all.some((el) => el.textContent === title));
      assert.equal(saves.length, side + 1);
    }
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("Home includes pending claims inside a collapsed Locked section", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  globalThis.scrollTo = () => {};
  try {
    const root = new Element("section");
    const data = fixture();
    for (const note of data.notes) addPending(data, note.id);
    data.notes[0].title = "Available";
    data.info.lockouts = [{ kind: "note", id: 2, until: Date.now() + 60000 }];
    const count = new Element("span"), list = new Element("div");
    const index = indexLibrary(data);
    renderLiveCards(count, list, index, {});
    assert.equal(count.textContent, "2");
    assert.equal(list.all.find((c) => c.className === "match").textContent, "Available");
    const locked = list.all.find((c) => c.tag === "details");
    assert.equal(locked.open, false);
    assert.ok(locked.all.some((c) => c.textContent === "Claim"));
    assert.deepEqual(locked.all.filter((c) => c.tag === "th").map((c) => c.textContent), [
      "Title",
      "Folder",
      "Touched",
      "Score",
      "Actions",
    ]);
    assert.equal(
      Date.parse(locked.all.find((c) => c.tag === "time").dateTime),
      index.pendingClaims.get(2)[0].at,
    );
    assert.equal(locked.all.find((c) => c.className === "card-score").textContent, "1");
    contractView(root, {})(index);
    const find = (text) => root.all.find((el) => el.textContent === text);
    await find("Strong priority").onclick();
    assert.ok(!find("Set live") && !find("Choose") && !find("Choose A"));
    assert.ok(root.all.some((el) => el.textContent?.startsWith("No eligible cards.")));
    renderLiveCards(count, list, null, {});
    assert.equal(count.textContent, "0");
    assert.ok(!list.all.some((el) => el.tag === "table"));
    data.info.lockouts.push({ kind: "note", id: 1, until: Date.now() + 60000 });
    renderLiveCards(count, list, indexLibrary(data), {});
    assert.equal(count.textContent, "2");
    assert.ok(list.all.some((el) => el.textContent === "Locked · 2"));
    await list.all.find((el) => el.textContent === "Claim").onclick();
    assert.ok(list.all.some((el) => el.tag === "form"));
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("card view buttons share a separate row and open the current card’s details", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const index = indexLibrary(fixture());
    const note = index.notes.get(2);
    const routes = [];
    const actions = { go: (route) => routes.push(route) };
    const main = cardActions(index, actions, note);
    const views = cardViews(index, actions, note);
    views.refresh();
    assert.deepEqual(main.children.map((b) => b.textContent), [
      "Edit card",
      "Touch now",
      "Claim",
      "Lockout",
      "Rate",
      "Delete card",
    ]);
    assert.deepEqual(views.buttons.children.map((b) => b.textContent), [
      "View touches",
      "View comparisons",
    ]);
    const [touches, comparisons] = views.buttons.children;
    await touches.onclick();
    await comparisons.onclick();
    assert.deepEqual(routes, ["#touches/2", "#comparisons/2"]);
    assert.ok(views.lockouts.hidden);
    assert.equal(views.lockouts.children.length, 0);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Home locks a Live card until a 24-hour time and brings it back at expiry", async () => {
  const previous = globalThis.document, clock = Date.now;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  let now = new Date(2026, 6, 1, 22).getTime();
  Date.now = () => now;
  try {
    const data = fixture();
    data.notes[0].title = "First";
    data.notes[1].title = "Second";
    for (const note of data.notes) addPending(data, note.id);
    let index = indexLibrary(data);
    const count = new Element("span"), list = new Element("div");
    const render = () =>
      renderLiveCards(count, list, index, {
        save: (from, apply) => {
          assert.equal(from, index);
          index = apply();
          render();
        },
      });
    render();
    const open = () => list.all.find((el) => el["aria-label"] === "Lockout · Second").onclick();
    await open();
    assert.equal(selectionIn(dialog), "Lock this card");
    await dialog.all.find((el) => el.textContent === "Cancel").onclick();
    assert.equal(index.data.info.lockouts, undefined);
    await open();
    selectTimingMode(dialog, "until");
    const controls = localTimeFields(dialog);
    for (const [part, size] of [[controls.hour, 24], [controls.minute, 60]]) {
      assert.equal(part.value, "00");
      assert.ok(part.required);
      assert.deepEqual(
        part.children.slice(1).map((o) => o.textContent),
        Array.from({ length: size }, (_, i) => String(i).padStart(2, "0")),
      );
    }
    controls.value = "2026-07-01T23:59";
    await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    const until = new Date(2026, 6, 1, 23, 59).getTime();
    assert.deepEqual(index.data.info.lockouts, [{ kind: "note", id: 2, setAt: now, until }]);
    assert.ok(!dialog.open);
    assert.equal(count.textContent, "2");
    assert.ok(
      list.all.find((el) => el.tag === "details").all.some((el) => el.textContent === "Second"),
    );
    assert.deepEqual(index.data.touches, data.touches);
    assert.ok(index.pendingClaims.has(2));
    now = until;
    render();
    assert.equal(count.textContent, "2");
    assert.ok(list.all.some((el) => el.textContent === "Second"));
  } finally {
    Date.now = clock;
    globalThis.document = previous;
  }
});

Deno.test("card details and Live cards respect direct and inherited locks through expiry", () => {
  const previous = globalThis.document, clock = Date.now;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  const start = clock();
  let now = start;
  Date.now = () => now;
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Inside"),
      fixtureFolder(4, 1, "xado::Other"),
    );
    const [first, second] = data.notes;
    addPending(data, first.id);
    addPending(data, second.id);
    first.title = "Filtered";
    second.title = "Outside";
    Object.assign(first.schedules[0], { folderId: 4, originalFolderId: 3 });
    second.schedules[0].folderId = 4;
    data.info.lockouts = [
      { kind: "note", id: 1, until: start + 3000 },
      { kind: "folder", id: 3, until: start + 1000 },
      { kind: "folder", id: 2, until: start + 4000 },
      { kind: "folder", id: 1, until: start + 500 },
      { kind: "folder", id: 4, until: start + 2000 },
      { kind: "note", id: 2, until: start },
    ];
    const index = indexLibrary(data);
    const views = cardViews(index, {}, first);
    const details = views.lockouts, count = new Element("span"), live = new Element("div");
    const check = (elapsed, sources, titles) => {
      now = start + elapsed;
      views.refresh();
      assert.equal(details.hidden, !sources.length);
      assert.equal(
        details.all.some((el) => el.textContent === "Active lockouts"),
        !!sources.length,
      );
      assert.equal(details.all.filter((c) => c.textContent === "Edit").length, sources.length);
      assert.equal(details.all.filter((c) => c.textContent === "Delete").length, sources.length);
      assert.deepEqual(
        details.all.filter((c) => c.tag === "li").map((row) => [
          row.children[0].textContent,
          Date.parse(row.children[1].dateTime) - start,
        ]),
        sources,
      );
      renderLiveCards(count, live, index, {});
      assert.equal(count.textContent, "2");
      const available = live.all.find((el) => el["aria-label"] === "Live cards");
      assert.deepEqual(
        (available?.all ?? []).filter((c) => c.className === "match").map((b) => b.textContent)
          .sort(),
        titles,
      );
    };
    const parent = ["Folder · Child", 4000], card = ["This card", 3000];
    check(0, [parent, card, ["Folder · Child/Inside", 1000], ["All cards", 500]], []);
    check(1000, [parent, card], []);
    check(2000, [parent, card], ["Outside"]);
    check(3000, [parent], ["Outside"]);
    check(4000, [], ["Filtered", "Outside"]);
    const rows = live.all.find((el) => el.tag === "tbody").children;
    const folders = rows.map((
      { children: [title, folder] },
    ) => [
      title.children[0].textContent,
      folder.textContent + folder.children.filter((c) => typeof c === "string").join(""),
    ]);
    assert.deepEqual(folders.sort(), [["Filtered", "Child/Inside"], ["Outside", "Other"]]);
    assert.ok(index.data.notes.every((n) => index.pendingClaims.has(n.id)));
  } finally {
    Date.now = clock;
    globalThis.document = previous;
  }
});

function localTimeFields(dialog) {
  const box = dialog.all.find((el) => el.className === "local-time");
  const date = box.all.find((el) => el.type === "date");
  const [hour, minute] = box.all.filter((el) => el.tag === "select");
  return {
    date,
    hour,
    minute,
    get value() {
      return date.value + "T" + hour.value + ":" + minute.value;
    },
    set value(local) {
      date.value = local.slice(0, 10);
      hour.value = local.slice(11, 13);
      minute.value = local.slice(14, 16);
    },
  };
}

function selectTimingMode(dialog, mode) {
  const options = dialog.all.filter((el) => el.type === "radio");
  const past = options[0].name === "touch-timing";
  assert.deepEqual(
    options.map((el) => el.value),
    past ? ["now", "duration", "at"] : ["duration", "until"],
  );
  for (const option of options) option.checked = option.value === mode;
  options.find((el) => el.checked).onchange();
  return dialog.all.find((el) => el.tag === "input" && el.type !== "radio");
}

function setNoBounty(root, checked = true) {
  const option = root.all.find((el) => el.type === "checkbox");
  option.checked = checked;
  option.onchange();
}

Deno.test("Claim accepts time ago or an exact local time and warns about scoring at confirmation", async () => {
  const previous = globalThis.document, clock = Date.now;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  let now = new Date(2026, 0, 3, 10, 0, 30).getTime();
  Date.now = () => now;
  try {
    let index = indexLibrary(fixture());
    const actions = { save: (_, apply) => index = apply() };
    const open = () =>
      cardActions(index, actions, index.notes.get(1)).all
        .find((el) => el.textContent === "Claim").onclick();
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    await open();
    assert.ok(dialog.all.some((el) => el.textContent === "Time ago"));
    assert.ok(dialog.all.some((el) => el.textContent === "Date & time"));
    const warning = () =>
      dialog.all.some((el) => !el.hidden && el.textContent?.includes("score at claim time"));
    assert.ok(dialog.all.some((el) => el.value === "now" && el.checked));
    assert.ok(!warning());
    const draft = selectTimingMode(dialog, "duration");
    assert.ok(warning());
    selectTimingMode(dialog, "now");
    assert.ok(!warning());
    selectTimingMode(dialog, "duration");
    draft.value = "bad";
    dialog.all.find((el) => el.tag === "textarea").value = "Earlier visit";
    const date = selectTimingMode(dialog, "at");
    assert.ok(warning());
    setNoBounty(dialog);
    assert.ok(!warning());
    assert.equal(date.type, "date");
    assert.equal(date.max, "2026-01-03");
    assert.equal(localTimeFields(dialog).hour.value, "");
    assert.equal(localTimeFields(dialog).minute.value, "");
    assert.ok(date.required);
    for (
      const invalid of [
        "",
        "2025-02-30T10:00",
        "2026-01-03T10:01",
        "2025-07-01T24:00",
        "2025-07-01T12:60",
      ]
    ) {
      localTimeFields(dialog).value = invalid;
      await submit();
      assert.ok(dialog.open);
      assert.ok(dialog.all.some((el) => el.role === "status" && /Choose/.test(el.textContent)));
      assert.equal(index.touches.size, 1);
    }
    localTimeFields(dialog).value = "2025-07-01T00:00";
    assert.equal(selectTimingMode(dialog, "duration").value, "bad");
    selectTimingMode(dialog, "at");
    assert.equal(localTimeFields(dialog).value, "2025-07-01T00:00");
    await submit();
    assert.ok(!dialog.open);
    const at = new Date(2025, 6, 1, 0, 0).getTime();
    const event = index.touches.get("1/" + at);
    assert.equal(event.claimNote, "Earlier visit");
    assert.ok(!("score" in event));
    assert.ok(!("bounty" in event));
    await open();
    setNoBounty(dialog);
    selectTimingMode(dialog, "at");
    localTimeFields(dialog).value = "2025-07-01T00:00";
    await submit();
    assert.ok(dialog.open);
    assert.equal(index.touches.size, 2);
    selectTimingMode(dialog, "duration").value = "2h";
    now += 60_000;
    await submit();
    assert.deepEqual(index.notes.get(1).touches, [now - 7200000, at, 86400000]);
    assert.ok(!("score" in index.data.touches.at(-1)));
  } finally {
    Date.now = clock;
    globalThis.document = previous;
  }
});

Deno.test("a folder lockout accepts a future local time or a duration from save", async () => {
  const previous = globalThis.document, clock = Date.now;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  let now = new Date(2026, 0, 3, 10, 0, 30).getTime();
  Date.now = () => now;
  try {
    let index = indexLibrary(fixture());
    const touches = index.data.touches;
    const actions = { save: (_, apply) => index = apply() };
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const page = cardActions(index, actions, index.notes.get(1));
    await page.all.find((el) => el.textContent === "Lockout").onclick();
    chooseFolder(dialog, 2);
    assert.ok(dialog.all.some((el) => el.value === "duration" && el.checked));
    assert.ok(!dialog.all.some((el) => el.type === "date"));
    const duration = dialog.all.find((el) => el.tag === "input" && el.type !== "radio");
    assert.equal(duration.value, "1h");
    duration.value = "bad";
    const end = selectTimingMode(dialog, "until");
    assert.equal(end.type, "date");
    assert.equal(end.min, "2026-01-03");
    assert.ok(end.required);
    end.value = "2026-01-04";
    assert.equal(localTimeFields(dialog).value, "2026-01-04T00:00");
    for (const invalid of ["", "2026-02-30T08:30", "2026-01-03T10:00", "2026-01-02T14:00"]) {
      localTimeFields(dialog).value = invalid;
      await submit();
      assert.ok(dialog.open);
      assert.ok(dialog.all.some((el) => el.role === "status" && /Choose/.test(el.textContent)));
      assert.equal(index.data.info.lockouts, undefined);
    }
    localTimeFields(dialog).value = "2026-07-12T08:45";
    assert.equal(selectTimingMode(dialog, "duration").value, "bad");
    selectTimingMode(dialog, "until");
    assert.equal(localTimeFields(dialog).value, "2026-07-12T08:45");
    const setAt = now;
    await submit();
    assert.ok(!dialog.open);
    assert.deepEqual(index.data.info.lockouts, [
      { kind: "folder", id: 2, setAt, until: new Date(2026, 6, 12, 8, 45).getTime() },
    ]);

    const views = cardViews(index, actions, index.notes.get(1));
    views.refresh();
    await views.lockouts.all.find((el) => el.textContent === "Edit").onclick();
    assert.ok(dialog.all.some((el) => el.value === "until" && el.checked));
    const period = selectTimingMode(dialog, "duration");
    assert.ok(!dialog.all.some((el) => el.type === "date"));
    period.value = "30M";
    now += 60_000;
    await submit();
    assert.deepEqual(index.data.info.lockouts, [{
      kind: "folder",
      id: 2,
      setAt,
      until: now + 1800000,
    }]);
    assert.deepEqual(index.data.touches, touches);
  } finally {
    globalThis.document = previous;
    Date.now = clock;
  }
});

Deno.test("card lockouts edit local expiry and delete only the confirmed card or folder scope", async () => {
  const previous = globalThis.document, confirm = globalThis.confirm, clock = Date.now;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  const start = new Date(2026, 0, 3, 10, 0).getTime();
  Date.now = () => start;
  try {
    const data = fixture();
    const direct = { kind: "note", id: 1, until: start + 3600000 };
    const parent = { kind: "folder", id: 2, until: new Date(2026, 6, 3, 9, 15, 23, 100).getTime() };
    const all = { kind: "folder", id: 1, until: start + 7200000 };
    data.info.lockouts = [direct, parent, all];
    let index = indexLibrary(data);
    const actions = { save: (_, apply) => index = apply() };
    const view = (id = 1) => {
      const views = cardViews(index, actions, index.notes.get(id));
      views.refresh();
      return views.lockouts;
    };
    const click = (action, name) =>
      view().all.find((el) => el["aria-label"] === action + " lockout · " + name).onclick();
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    await click("Edit", "Folder · Child");
    assert.equal(localTimeFields(dialog).value, "2026-07-03T09:15");
    assert.ok(dialog.all.some((el) => el.textContent?.includes("every card in this folder")));
    await submit();
    assert.equal(index.data.info.lockouts[1].until, parent.until);
    await click("Edit", "Folder · Child");
    for (const invalid of ["", "invalid", "2026-01-03T09:00"]) {
      localTimeFields(dialog).value = invalid;
      await submit();
      assert.ok(dialog.open);
      assert.ok(dialog.all.some((el) => el.role === "status" && /Choose/.test(el.textContent)));
      assert.deepEqual(index.data.info.lockouts, [direct, parent, all]);
    }
    localTimeFields(dialog).value = "2026-01-04T13:40";
    await submit();
    assert.ok(!dialog.open);
    const updated = { ...parent, until: new Date(2026, 0, 4, 13, 40).getTime() };
    assert.deepEqual(index.data.info.lockouts, [direct, updated, all]);
    assert.equal(
      view(2).all.find((el) => el.tag === "time").dateTime,
      new Date(updated.until).toISOString(),
    );
    await click("Edit", "This card");
    localTimeFields(dialog).value = "2026-01-05T11:00";
    await submit();
    const changed = { ...direct, until: new Date(2026, 0, 5, 11).getTime() };
    assert.deepEqual(index.data.info.lockouts, [changed, updated, all]);
    let warning = "";
    globalThis.confirm = (question) => {
      warning = question;
      return false;
    };
    await click("Delete", "Folder · Child");
    assert.match(warning, /Child.*every card in this folder/s);
    assert.deepEqual(index.data.info.lockouts, [changed, updated, all]);
    globalThis.confirm = () => true;
    await click("Delete", "Folder · Child");
    assert.deepEqual(index.data.info.lockouts, [changed, all]);
    await click("Delete", "This card");
    assert.deepEqual(index.data.info.lockouts, [all]);
    await click("Delete", "All cards");
    assert.ok(view().hidden && view(2).hidden);
    assert.deepEqual(index.data.touches, data.touches);
    assert.deepEqual(index.data.comparisons, data.comparisons);
  } finally {
    globalThis.document = previous;
    globalThis.confirm = confirm;
    Date.now = clock;
  }
});

Deno.test("Home Add saves to a top-level inbox and keeps the destination optional", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::inbox"));
    let index = indexLibrary(data);
    const changes = [];
    const actions = {
      save: (from, apply, needsRefit) => {
        assert.equal(from, index);
        changes.push({ next: apply(), needsRefit });
      },
    };
    const find = (tag) => dialog.all.find((el) => el.tag === tag);
    const hasLive = () =>
      dialog.all.some((el) => el.className === "switch" && el.children[0].textContent === "Live");
    const submit = () => find("form").onsubmit({ preventDefault() {} });
    edit(index, actions);
    assert.ok(find("input").autofocus && find("input").required);
    assert.ok(!hasLive());
    assert.ok(dialog.all.some((el) => el.tag === "summary" && el.textContent === "More details"));
    const mint = () => dialog.all.find((el) => el.className === "mint-controls").children;
    assert.ok(!find("details").all.includes(mint()[1]));
    assert.equal(mint()[1].value, "0");
    assert.ok(mint()[0].disabled);
    await mint()[2].onclick();
    assert.equal(mint()[1].value, "1");
    assert.equal(changes.length, 0);
    assert.equal(selectionIn(dialog), "inbox");
    await dialog.all.find((el) => el.textContent === "Cancel").onclick();
    assert.equal(changes.length, 0);
    assert.equal(index.folders.size, 3);

    edit(index, actions);
    find("input").value = "Another destination";
    assert.equal(mint()[1].value, "0");
    await mint()[2].onclick();
    await mint()[2].onclick();
    chooseFolder(dialog, 2);
    await submit();
    assert.equal(changes[0].next.folders.size, 3);
    assert.equal(changes[0].next.data.notes.at(-1).schedules[0].folderId, 2);
    assert.equal(changes[0].next.data.notes.at(-1).mint, 5);

    index = changes[0].next;
    edit(index, actions);
    find("input").value = "Capture";
    await submit();
    assert.equal(changes.length, 2);
    assert.deepEqual(changes[1].needsRefit, true);
    index = changes[1].next;
    const inbox = index.tree.root.children.find((child) => child.name === "inbox");
    assert.equal(inbox.cards.length, 1);
    assert.equal(inbox.cards[0].title, "Capture");
    assert.equal(inbox.cards[0].fields.Maction, "");
    assert.ok(!("live" in inbox.cards[0]));
    assert.equal(inbox.cards[0].mint, 0);

    edit(index, actions);
    assert.equal(selectionIn(dialog), "inbox");
    find("input").value = "Second capture";
    dialog.all.find((el) => el.textContent === "Maction").children[0].value = "First step";
    dialog.all.find((el) => el.textContent === "Notes").children[0].value = "Details";
    await submit();
    index = changes[2].next;
    assert.equal(index.folders.size, 4);
    assert.equal(index.tree.byId.get(inbox.id).cards.length, 2);
    assert.equal(index.data.notes.at(-1).fields.Maction, "First step");
    assert.equal(index.data.notes.at(-1).body, "Details");
    edit(index, actions, index.folders.get(2));
    assert.equal(selectionIn(dialog), "Child");
    edit(index, actions, index.folders.get(inbox.id), inbox.cards[0]);
    assert.ok(!hasLive());
    await submit();
    assert.equal(changes[3].next.pendingClaims.has(inbox.cards[0].id), false);
    assert.deepEqual(changes[3].needsRefit, false);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("direct card edits keep unrelated values and mark Priority stale only after a move", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    getElementById: () => dialog,
    getSelection: () => null,
  };
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Inside"),
      fixtureFolder(4, 1, "xado::Other"),
      fixtureFolder(5, 4, "xado::Other::Inside"),
    );
    const original = data.notes[0];
    original.schedules[0].folderId = 3;
    original.fields.URL = "https://example.com/";
    original.fields.Domain = "  example.com  ";
    original.fields.Maction = "First step";
    original.fields.Custom = "Preserve";
    addPending(data, original.id);
    original.recurring = true;
    let index = indexLibrary(data);
    const note = () => index.notes.get(1);
    const saves = [];
    const actions = {
      save: (from, apply, needsRefit = false) => {
        assert.equal(from, index);
        index = apply();
        saves.push(needsRefit);
      },
    };
    const open = (name) => editCardField(index, actions, note(), name);
    const save = () => dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    const input = () => dialog.all.find((el) => el.autofocus);
    const change = async (name, text) => {
      open(name);
      input().value = text;
      await save();
      assert.equal(dialog.open, false);
    };
    const rows = detailFields(note(), false, open);
    const row = (name) => rows.find((line) => line.children[0].children[0]?.textContent === name);
    assert.equal(row("Custom"), undefined);
    row("URL").children[1].onclick({ target: { closest: () => true } });
    assert.ok(!dialog.open);
    row("URL").children[0].children[0].onclick();
    assert.equal(input().value, "https://example.com/");
    await save();
    row("Notes").children[1].onclick({ target: { closest: () => null } });
    assert.equal(input().value, "<br>");
    input().value = "Unsaved";
    await dialog.all.find((el) => el.textContent === "Cancel").onclick();
    for (
      const [name, value, reason] of [["Title", "   ", /title/], [
        "Tags",
        "live",
        /Live is automatic/,
      ]]
    ) {
      open(name);
      input().value = value;
      await save();
      assert.ok(dialog.open);
      assert.match(dialog.all.find((el) => el.role === "status").textContent, reason);
      await dialog.all.find((el) => el.textContent === "Cancel").onclick();
    }
    assert.equal(saves.length, 0);
    await change("Title", "  New title ");
    assert.equal(note().title, "New title");
    assert.deepEqual(note().fields, { ...original.fields, Title: "New title" });
    await change("Notes", "Line one\nLine two");
    assert.equal(note().body, "Line one\nLine two");
    await change("Notes", "");
    assert.equal(note().body, "");
    await change("Maction", "Next");
    await change("Tags", " one two one ");
    await change("URL", " https://example.org/ ");
    await change("Domain", " example.org ");
    assert.deepEqual(note().fields, {
      Title: "New title",
      Notes: "",
      Maction: "Next",
      URL: "https://example.org/",
      Domain: "example.org",
      Custom: "Preserve",
    });
    assert.ok(saves.every((needsRefit) => !needsRefit));
    open("Folder");
    assert.equal(selectionIn(dialog), "Child/Inside");
    chooseFolder(dialog, 5, "Other");
    assert.equal(selectionIn(dialog), "Other/Inside");
    assert.equal(note().schedules[0].folderId, 3);
    await save();
    assert.deepEqual(saves.at(-1), true);
    assert.equal(note().schedules[0].folderId, 5);
    assert.ok(index.pendingClaims.has(note().id) && note().recurring);
    assert.deepEqual(note().tags, ["one", "two"]);
    assert.deepEqual(note().touches, original.touches);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Requirements shows one compact row per rule and keeps matching folders out of Cards", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = requirementFixture().data;
    const [workshop, tools, quiet, outdoors] = data.info.settings.rules;
    workshop.folders = ["Child"];
    workshop.description = "A long description that can be read in full by opening this row.";
    tools.detector = "laptop";
    quiet.detector = "hours";
    outdoors.detector = "location";
    data.folders[1].metadata = { ...structuredClone(data.notes[1]), id: 8 };
    const root = new Element("section"), visits = [];
    settingsPage(root, indexLibrary(data), { go: (route) => visits.push(route) }, "#requirements");
    const table = root.all.find((el) => el.tag === "table");
    assert.deepEqual(table.all.filter((el) => el.tag === "th").map((el) => el.textContent), [
      "Name",
      "Description",
      "Cards",
      "Method",
    ]);
    const body = table.children[1];
    const rows = body.children.filter((row) => !row.hidden);
    assert.deepEqual(
      rows.map(({ children: [name, description, cards, method] }) => [
        name.children[0].textContent,
        description.textContent,
        cards.textContent,
        method.textContent,
      ]),
      [
        ["Workshop", workshop.description, "2", "Manual"],
        ["Tools", "", "0", "Laptop"],
        ["Quiet", "", "1", "Schedule"],
        ["Outdoors", "", "0", "Location"],
      ],
    );
    assert.ok(!table.all.some((el) => el.className === "match"));
    const toggle = rows[0].children[0].children[0];
    assert.equal(toggle["aria-expanded"], "false");
    rows[0].onclick();
    assert.equal(toggle["aria-expanded"], "true");
    const detail = body.children[1];
    assert.ok(!detail.hidden);
    const texts = detail.all.map((el) => el.textContent);
    assert.ok(texts.includes(workshop.description));
    assert.ok(texts.includes("Set manually · Also satisfies Tools, Quiet"));
    assert.ok(texts.includes("2 cards · 1 folder"));
    const matches = detail.all.find((el) => el.tag === "details");
    matches.open = true;
    matches.ontoggle();
    for (const link of matches.children.slice(1)) await link.onclick();
    assert.deepEqual(visits, ["#card/1", "#card/2", "#tree/2"]);
    await detail.all.find((el) => el.textContent === "Edit").onclick();
    assert.equal(dialog.all.find((el) => el.textContent === "Name").children[0].value, "Workshop");
    rows[0].onclick();
    assert.ok(detail.hidden);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("adding a folder from the tree keeps typed requirement paths and skips duplicates", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = requirementFixture().data;
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    let index = indexLibrary(data);
    const root = new Element("section");
    settingsPage(root, index, { save: (_, apply) => index = apply() }, "#requirements");
    await root.all.find((el) => el.textContent === "New requirement").onclick();
    dialog.all.find((el) => el.textContent === "Name").children[0].value = "Location";
    const paths = dialog.all.find((el) => el.tag === "textarea");
    paths.value = "Child/Inside\n/";
    chooseFolder(dialog, 3, "Child");
    chooseFolder(dialog, 2);
    assert.equal(paths.value, "Child/Inside\n/\nChild");
    await createInPicker(dialog, "Child", "Discarded");
    await createInPicker(dialog, "Child", "New");
    assert.equal(paths.value, "Child/Inside\n/\nChild\nChild/Discarded\nChild/New");
    paths.value = paths.value.replace("Child/Discarded\n", "");
    await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    assert.equal(index.data.folders.length, 4);
    assert.equal(index.data.folders.at(-1).name, "xado::Child::New");
    assert.deepEqual(index.data.info.settings.rules.at(-1).folders, [
      "xado::Child::Inside",
      "xado",
      "xado::Child",
      "xado::Child::New",
    ]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Maction sits above Notes on existing cards and can be edited and cleared independently", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    let index = indexLibrary(fixture());
    const note = () => index.notes.get(1);
    const labels = (rows) => rows.map((row) => row.children[0].textContent);
    const actions = { save: (_, apply) => index = apply() };
    const open = () => edit(index, actions, index.folders.get(2), note());
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const field = (name) => dialog.all.find((el) => el.textContent === name).children[0];
    const value = "Open the file\nCheck the totals";
    assert.deepEqual(labels(detailFields(note(), false)), ["Maction", "Notes", "URL", "Domain"]);
    assert.deepEqual(labels(detailFields(note(), true)), ["Notes"]);
    open();
    assert.deepEqual(
      dialog.all.filter((el) => el.tag === "label").slice(1, 3).map((el) => el.textContent),
      ["Maction", "Notes"],
    );
    assert.equal(field("Maction").value, "");
    field("Maction").value = value;
    await submit();
    assert.equal(note().fields.Maction, value);
    assert.equal(note().fields.Notes, "<br>");
    const rows = detailFields(note(), false);
    assert.deepEqual(labels(rows).slice(0, 2), ["Maction", "Notes"]);
    assert.equal(rows[0].children[1].children[0], value);
    open();
    assert.equal(field("Maction").value, value);
    field("Maction").value = "";
    await submit();
    assert.equal(note().fields.Maction, "");
    assert.equal(note().fields.Notes, "<br>");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("card URLs open separately and invalid or non-web values stay plain text", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const url = "https://example.org/page?one=1&two=2#part";
    const link = webLink("  " + url.replace("&", "&amp;") + " ");
    assert.equal(link.tag, "a");
    assert.equal(link.textContent, url);
    assert.equal(link.href, url);
    assert.equal(link.target, "_blank");
    assert.equal(link.rel, "noopener noreferrer");
    assert.equal(webLink("http://example.org/").href, "http://example.org/");
    for (const value of ["", "no link", "https://", "javascript:alert(1)", "data:text/html,test"]) {
      assert.equal(webLink(value), value);
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("card page and editor confirm deletion, warn about presets and keep history", async () => {
  const previous = globalThis.document, confirm = globalThis.confirm;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.info.settings = {
      rules: [],
      historical: [],
      homes: [],
      presets: [{
        label: "Daily",
        entropy: 2,
        available: [],
        unavailable: [],
        bounds: [{ op: "<=", nid: 1 }],
      }],
    };
    const index = indexLibrary(data);
    const note = index.notes.get(1);
    const saved = [];
    const actions = { save: (_, apply, needsRefit) => saved.push({ index: apply(), needsRefit }) };
    const page = cardActions(index, actions, note);
    for (const root of [page, dialog]) {
      if (root === dialog) await page.children.find((b) => b.textContent === "Edit card").onclick();
      const remove = root.all.find((b) => b.textContent === "Delete card");
      if (root === dialog) remove.form = { closest: () => dialog };
      const before = saved.length;
      let prompt;
      globalThis.confirm = (text) => {
        prompt = text;
        return false;
      };
      await remove.onclick();
      assert.match(prompt, /Delete “Same”/);
      assert.match(prompt, /touches and comparisons will remain/);
      assert.match(prompt, /Daily/);
      assert.equal(saved.length, before);
      assert.equal(!!dialog.open, root === dialog);
      globalThis.confirm = () => true;
      await remove.onclick();
      assert.equal(saved.length, before + 1);
      assert.ok(!dialog.open);
      const next = saved.at(-1);
      assert.deepEqual(next.needsRefit, true);
      assert.deepEqual([...next.index.notes.keys()], [2]);
      assert.deepEqual(next.index.data.touches, data.touches);
    }
  } finally {
    globalThis.document = previous;
    globalThis.confirm = confirm;
  }
});

Deno.test("Live cards show touch times newest first and claim only the selected row", async () => {
  const previous = globalThis.document;
  const elements = new Map();
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element("div"));
      return elements.get(id);
    },
  };
  try {
    const data = fixture();
    const at = Date.parse("2026-12-19T13:00:00+01:00");
    const item = (nid, time, title) => ({
      nid,
      title,
      at: time,
      id: nid + "/" + time,
      score: 4,
      source: "Xado",
      bounty: null,
    });
    const first = { ...item(1, at, "First"), note: "Original plan" };
    const last = item(99, at + 2, "Deleted");
    data.touches.push(last, first, item(1, at + 1, "Second"));
    let index = indexLibrary(data), fail = true;
    const root = new Element("section");
    const find = (text) => root.all.find((el) => el.textContent === text);
    const field = (tag) => root.all.find((el) => el.tag === tag && el.type !== "checkbox");
    const submit = () => field("form").onsubmit({ preventDefault() {} });
    const count = new Element("span");
    const render = liveCardsView(count, root, {
      save: (from, apply) => {
        assert.equal(from, index);
        if (fail) throw new Error("Try later");
        index = apply();
        render(index);
      },
    });
    render(index);
    assert.equal(count.textContent, "3");
    assert.ok(find("Original plan") && !field("form"));
    const titles = () =>
      field("tbody").children.map((row) => row.children[0].children[0].textContent);
    assert.deepEqual(titles(), ["Deleted", "Same", "Same"]);
    assert.ok(!find("Claim all"));
    assert.deepEqual(
      field("tbody").children.map((row) => Date.parse(row.children[2].children[0].dateTime)),
      [at + 2, at + 1, at],
    );
    const selectRow = (row) =>
      field("tbody").children[row].all.find((el) => el.textContent === "Claim").onclick();
    await selectRow(1);
    assert.ok(find("Second") && !find("Original plan"));
    assert.ok(!find("Later") && !field("table"));
    assert.equal(field("textarea").value, "");
    await find("0%").onclick();
    await submit();
    assert.ok(find("Try later") && find("Second"));
    assert.equal(field("input").value, "0");
    fail = false;
    await submit();
    assert.deepEqual(titles(), ["Deleted", "Same"]);
    assert.equal(index.data.touches.at(-1).bounty, 0);
    assert.equal(count.textContent, "2");
    assert.ok(index.pendingClaims.has(1));
    await selectRow(0);
    assert.ok(find("Deleted") && !find("First"));
    field("textarea").value = "Draft before returning to list";
    await find("Back to list").onclick();
    assert.deepEqual(titles(), ["Deleted", "Same"]);
    await selectRow(0);
    assert.equal(field("textarea").value, "Draft before returning to list");
    await find("100%").onclick();
    await submit();
    assert.deepEqual(titles(), ["Same"]);
    assert.ok(!field("form"));
    await selectRow(0);
    assert.ok(find("First") && !find("Deleted") && !find("Later"));
    assert.equal(field("input").value, "");
    field("input").value = "0.375";
    field("input").oninput();
    field("textarea").value = "Some progress";
    assert.ok(find("Points · 1.5000"));
    render(index);
    assert.equal(field("textarea").value, "Some progress");
    await submit();
    assert.ok(find("No touches waiting to be claimed.") && !field("form"));
    assert.equal(index.touches.size, data.touches.length);
    assert.equal(index.touches.get(last.id).bounty, 1);
    assert.equal(index.touches.get(first.id).note, "Original plan");
    assert.equal(index.touches.get(first.id).claimNote, "Some progress");
    renderActivity(index, "#touches/1", "progress", true);
    const [row] = elements.get("rows").children;
    assert.ok(row.all.some((el) => el.textContent === "Score 1.5"));
    assert.ok(row.all.some((el) => el.textContent === "Claim · Some progress"));
    row.open = true;
    row.ontoggle();
    for (const name of ["Claim time", "Bounty", "Score at touch", "Points earned"]) {
      assert.ok(row.all.some((el) => el.textContent === name));
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("A single claim survives a sync reorder and closes when settled on another device", async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const start = Date.parse("2026-12-19T13:00:00+01:00");
    const event = (offset) => ({
      nid: 1,
      title: "Touch " + offset,
      at: start + offset,
      id: "1/" + (start + offset),
      source: "Xado",
      score: 2,
      bounty: null,
    });
    const root = new Element("section");
    const find = (label) => root.all.find((el) => el.textContent === label);
    let index = indexLibrary({ ...fixture(), touches: [event(1), event(2), event(3)] });
    const count = new Element("span");
    const render = liveCardsView(count, root, {
      save: (from, apply) => {
        assert.equal(from, index);
        index = apply();
        render(index);
      },
    });
    render(index);
    await find("Claim").onclick();
    assert.ok(find("Touch 3"));
    await find("25%").onclick();
    index = indexLibrary({
      ...index.data,
      touches: [
        event(1),
        { ...event(2), bounty: .5, claimedAt: start + 5 },
        event(3),
        event(4),
      ],
    });
    render(index);
    assert.ok(find("Touch 3") && find("Points · 0.5000"));
    const submit = () => root.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    await submit();
    assert.equal(count.textContent, "2");
    assert.ok(!find("Back to list"));
    await find("Claim").onclick();
    assert.ok(find("Touch 4"));
    index = claimTouch(index, event(4).id, { bounty: 1 });
    render(index);
    assert.ok(!find("Back to list") && find("Claim"));
    await find("Claim").onclick();
    assert.ok(find("Touch 1"));
    setNoBounty(root);
    await submit();
    assert.equal(count.textContent, "0");
    assert.ok(!find("Claim") && !index.pendingClaims.has(1));
    assert.deepEqual(index.data.touches.map((t) => t.bounty), [undefined, .5, .25, 1]);
    assert.ok(!("score" in index.data.touches[0]));
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Tree offers Touch now and Claim only to active branch folders", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    let index = indexLibrary(fixture());
    const actions = { save: (_, apply) => index = apply() };
    const buttons = (id) => touchButtons(index, actions, index.folders.get(id));
    assert.deepEqual(buttons(1), []);
    assert.deepEqual(buttons(2), []);
    for (const branch of ["one", "recursive"]) {
      const data = fixture();
      data.folders[1].parameters.branch = branch;
      index = indexLibrary(data);
      index = indexLibrary(withPriorities(ensureFolder(index, index.folders.get(2)).data));
      assert.deepEqual(buttons(2).map((el) => el.textContent), ["Touch now", "Claim"]);
      await buttons(2)[0].onclick();
      const pending = index.data.touches.at(-1);
      assert.equal(pending.bounty, null);
      assert.deepEqual(buttons(2).map((el) => el.textContent), ["Claim"]);
      await buttons(2)[0].onclick();
      assert.ok(!dialog.all.some((el) => el.textContent === "Time ago"));
      await dialog.all.find((el) => el.textContent === "50%").onclick();
      await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
      assert.ok(!dialog.open);
      const saved = index.data.touches.at(-1);
      assert.equal(saved.bounty, .5);
      assert.equal(saved.nid, pending.nid);
      assert.equal(saved.at, pending.at);
      assert.deepEqual(index.folders.get(2).metadata.touches, [pending.at]);
      assert.deepEqual(buttons(2).map((el) => el.textContent), ["Touch now", "Claim"]);
      await buttons(2)[1].onclick();
      selectTimingMode(dialog, "duration").value = "2h";
      await dialog.all.find((el) => el.textContent === "50%").onclick();
      await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
      assert.equal(index.folders.get(2).metadata.touches.length, 2);
      assert.deepEqual(index.data.notes, data.notes);
    }
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Claim on a card records one new touch and claim together, or cancels both", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = withPriorities();
    data.notes[0].fields.Notes = "Permanent card notes";
    let index = indexLibrary(data);
    const open = async (label) => {
      const actions = cardActions(
        index,
        { save: (_, apply) => index = apply() },
        index.notes.get(1),
      );
      await actions.children.find((el) => el.textContent === label).onclick();
      return dialog.all.find((el) => el.tag === "textarea");
    };
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const cancelled = await open("Claim");
    assert.ok(dialog.open);
    cancelled.value = "Discard this";
    await dialog.all.find((el) => el.textContent === "Cancel").onclick();
    assert.ok(!dialog.open && !index.pendingClaims.has(1));
    assert.equal(index.data.touches.length, 1);

    const text = await open("Claim");
    assert.equal(text.value, "");
    text.value = "  First line\nSecond line  ";
    await submit();
    assert.ok(dialog.open && !index.pendingClaims.has(1));
    assert.equal(index.data.touches.length, 1);
    await dialog.all.find((el) => el.textContent === "75%").onclick();
    assert.ok(dialog.all.some((el) => el.textContent === "Points · 0.7500"));
    await submit();
    assert.ok(!dialog.open);
    assert.equal(index.data.touches.length, 2);
    const event = index.data.touches.at(-1);
    assert.equal(event.note, undefined);
    assert.equal(event.claimNote, "First line\nSecond line");
    assert.equal(event.claimedAt, event.at);
    assert.equal(event.bounty, .75);
    assert.equal(event.score, 1);
    assert.equal(index.pendingClaims.has(1), false);
    assert.equal(index.notes.get(1).fields.Notes, "Permanent card notes");
    assert.equal(index.notes.get(1).touches[0], event.at);

    const past = await open("Claim");
    past.value = "Earlier visit";
    selectTimingMode(dialog, "duration").value = "2h";
    setNoBounty(dialog);
    await submit();
    const backdated = index.data.touches.at(-1);
    assert.equal(backdated.claimNote, "Earlier visit");
    assert.ok(!("score" in backdated));
    assert.ok(backdated.at < event.at);
    assert.equal(index.touches.get(event.id).claimNote, event.claimNote);
    assert.equal(index.data.touches.length, 3);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("card details separate a past touch from locking the card or its folder", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    let index = indexLibrary(fixture());
    const buttons = () =>
      cardActions(index, { save: (_, change) => index = change() }, index.notes.get(1)).children;
    const open = (label) => buttons().find((b) => b.textContent === label).onclick();
    const field = (tag) => dialog.all.find((el) => el.tag === tag && el.type !== "radio");
    const submit = () => field("form").onsubmit({ preventDefault() {} });
    assert.ok(!buttons().some((b) => b.textContent === "Backdate or lock"));
    await open("Claim");
    assert.equal(field("select"), undefined);
    selectTimingMode(dialog, "duration").value = "30M";
    setNoBounty(dialog);
    const start = Date.now();
    await submit();
    const at = index.notes.get(1).touches[0];
    assert.ok(at >= start - 1800000 && at <= Date.now() - 1800000);
    assert.ok(!("score" in index.touches.get("1/" + at)));
    assert.ok(!("note" in index.touches.get("1/" + at)));
    assert.equal(index.data.info.lockouts, undefined);
    const touches = index.data.touches;
    for (const [kind, id] of [["note", 1], ["folder", 2]]) {
      await open("Lockout");
      assert.equal(selectionIn(dialog), "Lock this card");
      assert.deepEqual(folderChoices(openFolders(dialog)), [["note", "Lock this card"], [
        "2",
        "Child",
      ]]);
      if (kind === "folder") chooseFolder(dialog, 2);
      field("input").value = "2h";
      await submit();
      const entry = index.data.info.lockouts.at(-1);
      assert.equal(entry.kind, kind);
      assert.equal(entry.id, id);
      assert.ok(entry.until >= start + 7200000 && entry.until <= Date.now() + 7200000);
      assert.deepEqual(index.data.touches, touches);
    }
    await open("Touch now");
    assert.equal(index.data.touches.at(-1).score, 1);
    assert.equal(index.data.touches.at(-1).bounty, null);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Contract lists lockouts newest first and counts overlapping cards once", async () => {
  const previous = globalThis.document, clock = Date.now;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  const now = new Date(2026, 11, 30, 12).getTime();
  Date.now = () => now;
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    data.notes[0].title = "First";
    data.notes[0].schedules[0].folderId = 3;
    addPending(data, data.notes[1].id);
    data.notes.push({
      ...data.notes[1],
      id: 3,
      schedules: [{ ...data.notes[1].schedules[0], folderId: 1 }],
    });
    data.info.count++;
    const parent = { kind: "folder", id: 2, setAt: now - 1000, until: now + 60000 };
    const nested = { kind: "folder", id: 3, setAt: now - 5000, until: now + 90000 };
    const direct = { kind: "note", id: 1, until: now + 120000 };
    data.info.lockouts = [parent, direct, nested, { kind: "note", id: 3, until: now }];
    let index = indexLibrary(withPriorities(data));
    const root = new Element("section");
    const render = contractView(root, {
      save: (_, change) => {
        index = change();
        render(index);
      },
    });
    const section = () =>
      root.all.find((el) =>
        el.tag === "details" && el.children[0].textContent?.startsWith("Temporary lockouts")
      );
    render(index);
    assert.equal(section().children[0].textContent, "Temporary lockouts · 3 (2 cards)");
    section().open = true;
    const table = section().all.find((el) => el.tag === "table");
    assert.deepEqual(table.all.filter((el) => el.tag === "th").map((el) => el.textContent), [
      "Item",
      "Cards",
      "Set",
      "Release",
      "Action",
    ]);
    const rows = table.children[1].children;
    const time = (cell) =>
      cell.children[0] ? Date.parse(cell.children[0].dateTime) : cell.textContent;
    assert.deepEqual(
      rows.map(({ children: [item, cards, set, release] }) => [
        item.children.at(-1).textContent,
        cards.textContent,
        time(set),
        time(release),
      ]),
      [
        ["Child", "2", parent.setAt, parent.until],
        ["Child/Inside", "1", nested.setAt, nested.until],
        ["First", "1", "Unknown", direct.until],
      ],
    );
    await rows[0].all.find((el) => el.textContent === "Unlock").onclick();
    assert.ok(section().open);
    assert.equal(section().children[0].textContent, "Temporary lockouts · 2 (1 card)");
    assert.deepEqual(index.data.info.lockouts, [direct, nested]);
    Date.now = () => direct.until;
    render(index);
    assert.equal(section(), undefined);
  } finally {
    Date.now = clock;
    globalThis.document = previous;
  }
});

Deno.test("Contract immediately replaces only the locked choice and keeps the lock on reopening", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const data = fixture();
    data.info.contractOptions = 2;
    data.notes.push({ ...data.notes[1], id: 3 });
    data.info.count = data.notes.length;
    for (const note of data.notes) note.title = "Task " + note.id;
    let index = indexLibrary(withPriorities(data));
    const root = new Element("section");
    const render = contractView(root, {
      save: (_, change) => {
        index = change();
        render(index);
        return index;
      },
    });
    const click = (parent, label) => parent.all.find((el) => el.textContent === label).onclick();
    const boxes = () => root.all.find((el) => el.className === "choices").children;
    const titles = () => boxes().map((box) => box.all.find((el) => el.tag === "h2").textContent);
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    render(index);
    await click(root, "Strong priority");
    const [a, b] = titles();
    for (const box of boxes()) {
      assert.ok(!box.all.some((el) => el.textContent === "Backdate or lock"));
      for (const label of ["Claim", "Lockout"]) {
        assert.ok(box.all.some((el) => el.tag === "button" && el.textContent === label));
      }
    }
    await click(boxes()[0], "Claim");
    setNoBounty(dialog);
    assert.ok(!dialog.all.some((el) => el.tag === "select"));
    selectTimingMode(dialog, "at");
    localTimeFields(dialog).value = "2025-07-03T12:15";
    dialog.all.find((el) => el.tag === "textarea").value = "Backdated in Contract";
    await submit();
    assert.equal(index.data.touches.at(-1).title, a);
    assert.equal(index.data.touches.at(-1).at, new Date(2025, 6, 3, 12, 15).getTime());
    assert.equal(index.data.touches.at(-1).claimNote, "Backdated in Contract");
    assert.ok(!("score" in index.data.touches.at(-1)));
    assert.equal(index.data.info.lockouts, undefined);
    assert.deepEqual(titles(), [a, b]);
    const beforeLock = index.data.touches;
    await click(boxes()[1], "Lockout");
    assert.equal(selectionIn(dialog), "Lock this card");
    const year = new Date().getFullYear() + 1;
    selectTimingMode(dialog, "until");
    localTimeFields(dialog).value = year + "-01-10T09:30";
    await submit();
    assert.equal(index.notes.get(index.data.info.lockouts[0].id).title, b);
    assert.equal(index.data.info.lockouts[0].until, new Date(year, 0, 10, 9, 30).getTime());
    assert.deepEqual(index.data.touches, beforeLock);
    const replacement = data.notes.find((n) => n.title !== a && n.title !== b).title;
    assert.deepEqual(titles(), [a, replacement]);
    contractView(root, {})(index);
    assert.ok(root.all.some((el) => el.textContent === "Temporary lockouts · 1 (1 card)"));
    await click(root, "Strong priority");
    assert.deepEqual(titles().sort(), [a, replacement].sort());
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("picker creates nested destinations atomically, previews inheritance and discards unused folders", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders[1].metadata = {
      ...structuredClone(data.notes[1]),
      id: 20,
      tags: ["Tools"],
      mint: 15,
    };
    Object.assign(data.folders[1].parameters, { allRecurring: true, oneMint: true });
    let index = indexLibrary(data), saves = 0;
    const actions = {
      save(from, apply) {
        assert.equal(from, index);
        saves++;
        return index = apply();
      },
    };
    const submit = () => dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    edit(index, actions);
    await createInPicker(dialog, "", "Cancelled");
    await dialog.all.find((el) => el.textContent === "Cancel").onclick();
    assert.equal(saves, 0);
    assert.equal(index.folders.size, 2);

    edit(index, actions);
    const title = dialog.all.find((el) => el.textContent === "Title").children[0];
    title.value = "First task";
    const invalid = await createInPicker(dialog, "", "child");
    assert.ok(!invalid.hidden && invalid.all.find((el) => el.role === "alert").textContent);
    await invalid.all.find((el) => el.textContent === "Cancel").onclick();
    await createInPicker(dialog, "", "Unused");
    await createInPicker(dialog, "Child", "Projects");
    await createInPicker(dialog, "Child/Projects", "Plans");
    assert.equal(selectionIn(dialog), "Child/Projects/Plans");
    assert.ok(dialog.all.some((el) => el.textContent === "Tools"));
    assert.ok(dialog.all.some((el) => el.textContent === "Inherited from Child · All recurring"));
    assert.equal(saves, 0);
    await submit();
    assert.equal(saves, 1);
    assert.equal(index.folders.size, 4);
    const added = index.data.notes.find((n) => n.title === "First task");
    assert.equal(
      index.folders.get(added.schedules[0].folderId).name,
      "xado::Child::Projects::Plans",
    );

    moveCardsDialog(index, actions, new Set([1, 2]));
    await createInPicker(dialog, "", "Together");
    await submit();
    assert.equal(saves, 2);
    assert.equal(index.tree.root.children.find((f) => f.name === "Together").cards.length, 2);

    edit(index, actions, index.folders.get(2), undefined, true);
    assert.ok(!openFolders(dialog).all.some((el) => el["aria-label"] === "New folder in Child"));
    await createInPicker(dialog, "", "Parent");
    await submit();
    assert.equal(saves, 3);
    assert.equal(
      index.folders.get(added.schedules[0].folderId).name,
      "xado::Parent::Child::Projects::Plans",
    );
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("a mixed selection requires a destination and saves one change with a deferred refit", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.notes[0].schedules[0].folderId = 1;
    const base = indexLibrary(data);
    const writes = [];
    const picked = new Set([1, 2]);
    moveCardsDialog(base, {
      save(from, apply, needsRefit) {
        assert.equal(from, base);
        writes.push({ next: apply(), needsRefit });
      },
    }, picked);
    picked.clear();
    const save = () => dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    await save();
    assert.ok(dialog.open);
    assert.equal(writes.length, 0);
    chooseFolder(dialog, 1);
    assert.equal(selectionIn(dialog), "No folder");
    await save();
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].needsRefit, true);
    assert.equal(writes[0].next.tree.root.cards.length, 2);
    assert.equal(writes[0].next.notes.get(1), base.notes.get(1));
    assert.ok(!dialog.open);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("card destinations and lock scopes omit the root and keep nested folder IDs", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    data.folders.push(fixtureFolder(4, 1, "xado::Other"));
    data.notes[1].schedules[0].folderId = 3;
    const index = indexLibrary(data);
    const folder = index.folders.get(3);
    edit(index, {}, folder, index.notes.get(2));
    assert.equal(selectionIn(dialog), "Child/Inside");
    const picker = openFolders(dialog);
    assert.deepEqual(folderChoices(picker), [["1", "No folder"], ["2", "Child"], ["3", "Inside"], [
      "4",
      "Other",
    ]]);
    assert.equal(picker.querySelector('[aria-pressed="true"]').value, "3");
    const collapse = picker.all.find((el) => el["aria-label"] === "Collapse Child");
    collapse.onclick();
    assert.equal(collapse["aria-expanded"], "false");
    assert.equal(selectionIn(dialog), "Child/Inside");
    assert.ok(picker.open);
    const actions = cardActions(index, {}, index.notes.get(2));
    await actions.children.find((b) => b.textContent === "Lockout").onclick();
    const scope = openFolders(dialog);
    assert.ok(!scope.all.some((el) => el.className === "folder-add"));
    assert.deepEqual(folderChoices(scope), [["note", "Lock this card"], ["2", "Child"]]);
    scope.all.find((el) => el["aria-label"] === "Expand Child").onclick();
    assert.deepEqual(folderChoices(scope), [["note", "Lock this card"], ["2", "Child"], [
      "3",
      "Inside",
    ]]);
    assert.equal(selectionIn(dialog), "Lock this card");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("flat folders expose both rules and card and folder editors follow the selected parent", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Inside"),
      fixtureFolder(4, 3, "xado::Child::Inside::Group"),
    );
    data.folders[3].parameters.branch = "recursive";
    data.notes[0].schedules[0].folderId = 3;
    let index = indexLibrary(data);
    const save = (id, settings) => index = updateParameters(index, id, settings);
    for (const id of ["all-recurring", "share-decay"]) {
      const { controls } = folderParameters(index, index.folders.get(3), save, folderRecurring);
      const toggle = controls.all.find((el) => el.id === id);
      assert.ok(!toggle.disabled && !toggle.checked);
      toggle.checked = true;
      toggle.onchange();
    }
    const actions = { save: (_, apply) => index = apply() };
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const recurring = () => dialog.all.find((el) => el.id === "edit-recurring");
    const move = (id) => id === 3 ? chooseFolder(dialog, id, "Child") : chooseFolder(dialog, id);
    const inherited = () => {
      assert.ok(recurring().checked && recurring().disabled);
      const hint = dialog.all.find((el) => el.id === recurring()["aria-describedby"]);
      assert.equal(hint.textContent, "Inherited from Child/Inside · All recurring");
    };
    for (const folder of [false, true]) {
      if (folder) edit(index, actions, index.folders.get(4), undefined, true);
      else edit(index, actions, index.folders.get(3), index.notes.get(1));
      inherited();
      move(2);
      assert.ok(!recurring().checked && !recurring().disabled);
      recurring().checked = true;
      move(3);
      inherited();
      move(2);
      assert.ok(recurring().checked && !recurring().disabled);
      move(3);
      await submit();
    }
    assert.equal(index.folders.get(4).metadata.recurring, false);
    assert.equal(index.notes.get(1).recurring, false);
    edit(index, actions, index.folders.get(3));
    inherited();
    dialog.all.find((el) => el.textContent === "Title").children[0].value = "New";
    await submit();
    assert.equal(index.data.notes.at(-1).title, "New");
    assert.equal(index.data.notes.at(-1).recurring, false);
    edit(index, actions, index.folders.get(3), index.notes.get(1));
    move(2);
    await submit();
    assert.equal(index.notes.get(1).schedules[0].folderId, 2);
    assert.equal(index.notes.get(1).recurring, false);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Editing Recurring only invalidates the fit for an item that controls its own Priority", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    let index = indexLibrary(fixture());
    const refits = [];
    const actions = {
      save: (_, apply, needsRefit) => {
        index = apply();
        refits.push(needsRefit);
      },
    };
    const change = async (branch, allRecurring, enabled) => {
      const settings = index.folders.get(2).parameters;
      index = updateParameters(index, 2, { ...settings, branch, allRecurring });
      index = setRecurring(index, index.folders.get(2), false);
      edit(index, actions, index.folders.get(2), index.notes.get(1));
      const input = dialog.all.find((el) => el.id === "edit-recurring");
      assert.equal(input.disabled, allRecurring);
      if (allRecurring) {
        assert.ok(input.checked);
        assert.ok(
          dialog.all.some((el) => el.textContent === "Inherited from Child · All recurring"),
        );
      } else input.checked = enabled;
      await dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
      assert.equal(index.notes.get(1).recurring, enabled);
      assert.equal(index.folders.get(2).metadata.recurring, false);
    };
    await change("one", false, true);
    await change("recursive", true, true);
    await change("recursive", false, false);
    assert.deepEqual(refits, [false, false, true]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("New folder and Edit folder offer Title regardless of the previous label", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    let index = indexLibrary(data);
    const actions = { save: (_, apply) => index = apply() };
    const field = (name) => dialog.all.find((el) => el.textContent === name).children[0];
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const open = (id) => edit(index, actions, index.folders.get(id), undefined, true);
    const older = ensureFolder(index, index.folders.get(3));
    for (
      const initial of [undefined, "", "Inside", "Child::Inside", "xado::Child::Inside", "Walk"]
    ) {
      const copy = structuredClone(older.data);
      const folder = copy.folders[2];
      if (initial === undefined) delete folder.metadata;
      else {
        delete folder.metadata.titleMode;
        folder.metadata.title = folder.metadata.fields.Title = initial;
      }
      index = indexLibrary(copy);
      open(3);
      assert.equal(field("Folder name").value, "Inside");
      assert.equal(field("Title").required, false);
      assert.equal(field("Title").value, initial === "Walk" ? initial : "");
      if (initial?.includes("::")) assert.equal(field("Title").placeholder, "Child/Inside");
      field("Title").value = "Take a walk";
      await submit();
      open(3);
      assert.equal(field("Title").value, "Take a walk");
      assert.equal(index.folders.get(3).name, "xado::Child::Inside");
      field("Title").value = "";
      await submit();
      assert.equal(index.folders.get(3).metadata.title, "Inside");
    }
    newFolder(index, actions, index.folders.get(2));
    assert.equal(selectionIn(dialog), "Child");
    chooseFolder(dialog, 3, "Child");
    field("Folder name").value = "Books";
    field("Title").value = "Read a book";
    await submit();
    open(index.data.folders.at(-1).id);
    assert.equal(selectionIn(dialog), "Child/Inside");
    assert.equal(field("Folder name").value, "Books");
    assert.equal(field("Title").value, "Read a book");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("inherited tags appear in Requirements and can be tapped on Contract choices", async () => {
  const previous = globalThis.document, scroll = globalThis.scrollTo;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  globalThis.scrollTo = () => {};
  try {
    const data = requirementFixture().data;
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    data.folders[1].parameters.branch = "recursive";
    data.notes[0].schedules[0].folderId = 1;
    data.notes[0].tags = [];
    data.notes[0].title = "Outside";
    data.notes[1].schedules[0].folderId = 3;
    data.notes[1].title = "Inside";
    data.info.contractOptions = 2;
    let index = indexLibrary(data);
    const actions = { save: (_, apply) => index = apply() };
    const tags = () =>
      dialog.all.find((el) => el.textContent === "Tags · separate with spaces").children[0];
    edit(index, actions, index.folders.get(2), undefined, true);
    tags().value = "Tools";
    await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });

    const root = new Element("section");
    settingsPage(root, index, actions, "#requirements");
    const rows = root.all.filter((el) => el.className === "rule-row");
    assert.equal(rows[1].children[2].textContent, "1");
    assert.ok(root.all.some((el) => el.textContent === "1 card · 2 folders"));
    index = indexLibrary(withPriorities(index.data));
    contractView(root, actions)(index);
    await root.all.find((el) => el.textContent === "Work").onclick();
    const options = () => root.all.find((el) => el.className === "choices");
    const links = options().all.filter((el) => el.className === "contract-requirement");
    assert.deepEqual(links.map((el) => el.textContent), ["Tools"]);
    await links[0].onclick();
    assert.deepEqual(options().all.filter((el) => el.tag === "h2").map((el) => el.textContent), [
      "Outside",
    ]);

    const inherited = () =>
      dialog.all.filter((el) => el.className === "tag").map((el) => el.textContent);
    editCardField(index, actions, index.notes.get(2), "Tags");
    assert.equal(tags().value, "");
    assert.deepEqual(inherited(), ["Tools"]);
    assert.ok(dialog.all.some((el) => el.textContent === "Inherited from Child"));
    edit(index, actions, index.folders.get(3), index.notes.get(2));
    tags().value = "own";
    assert.deepEqual(inherited(), ["Tools"]);
    chooseFolder(dialog, 1);
    assert.deepEqual(inherited(), []);
    assert.equal(tags().value, "own");
    newFolder(index, actions, index.folders.get(3));
    assert.deepEqual(inherited(), ["Tools"]);
    dialog.all.find((el) => el.textContent === "Folder name").children[0].value = "New";
    tags().value = "Outdoors";
    await dialog.all.find((el) => el.onsubmit).onsubmit({ preventDefault() {} });
    const folder = index.data.folders.at(-1);
    assert.deepEqual(folder.metadata.tags, ["Outdoors"]);
    assert.deepEqual([...index.tree.byId.get(folder.id).tagSources.keys()], ["Tools", "Outdoors"]);
  } finally {
    globalThis.document = previous;
    globalThis.scrollTo = scroll;
  }
});

Deno.test("the folder editor renames the Tree entry and the card picker, independently of item details", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    let index = indexLibrary(fixture());
    const actions = { save: (_, apply) => index = apply() };
    const field = (name) => dialog.all.find((el) => el.textContent === name).children[0];
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const open = () => edit(index, actions, index.folders.get(2), undefined, true);
    open();
    assert.equal(field("Folder name").value, "Child");
    field("Folder name").value = "Projects";
    field("Notes").value = "Some details";
    field("Tags · separate with spaces").value = "one two";
    await submit();
    assert.equal(index.tree.root.children[0].name, "Projects");
    assert.equal(index.folders.get(2).name, "xado::Projects");
    assert.equal(index.folders.get(2).metadata.title, "Projects");
    open();
    assert.equal(field("Folder name").value, "Projects");
    assert.equal(field("Notes").value, "Some details");
    field("Notes").value = "";
    await submit();
    assert.equal(index.tree.root.children[0].name, "Projects");
    assert.equal(index.folders.get(2).metadata.fields.Notes, "");
    assert.deepEqual(index.folders.get(2).metadata.tags, ["one", "two"]);
    edit(index, actions, index.folders.get(2), index.notes.get(1));
    assert.equal(selectionIn(dialog), "Projects");
    field("Title").value = "Revised card";
    field("Maction").value = "Next step";
    field("Notes").value = "Revised notes";
    field("URL").value = "https://example.org/revised";
    field("Domain").value = "example.org";
    field("Tags · separate with spaces").value = "one one two";
    chooseFolder(dialog, 1);
    for (const toggle of dialog.all.filter((el) => el.role === "switch")) toggle.checked = true;
    await submit();
    const note = index.notes.get(1);
    assert.equal(note.title, "Revised card");
    assert.equal(note.fields.Title, note.title);
    assert.equal(note.body, "Revised notes");
    assert.equal(note.fields.Notes, note.body);
    assert.equal(note.fields.Maction, "Next step");
    assert.equal(note.fields.Url, "https://example.org/revised");
    assert.equal(note.fields.Domain, "example.org");
    assert.deepEqual(note.tags, ["one", "two"]);
    assert.ok(note.recurring && !index.pendingClaims.has(note.id));
    assert.equal(index.tree.root.cards[0], note);
    assert.equal(index.tree.byId.get(2).total, 1);
    assert.equal(index.data.touches[0].title, "Same");
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Edit folder offers valid parents, remembers the parent and invalidates Priority only when needed", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(
      fixtureFolder(3, 2, "xado::Child::Inside"),
      fixtureFolder(4, 3, "xado::Child::Inside::Deep"),
      fixtureFolder(5, 1, "xado::Office"),
      fixtureFolder(6, 5, "xado::Office::Team"),
      fixtureFolder(7, null, "External"),
    );
    const base = indexLibrary(data);
    let index = ensureFolder(base, base.folders.get(2));
    const refits = [];
    const actions = {
      save(_, apply, needsRefit) {
        index = apply();
        refits.push(needsRefit);
      },
    };
    const field = (name) => dialog.all.find((el) => el.textContent === name).children[0];
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const open = () => {
      edit(index, actions, index.folders.get(2), undefined, true);
      return openFolders(dialog);
    };
    const parent = open();
    assert.equal(selectionIn(dialog), "Top level");
    assert.deepEqual(folderChoices(parent), [["1", "Top level"], ["5", "Office"]]);
    parent.all.find((el) => el["aria-label"] === "Expand Office").onclick();
    assert.deepEqual(folderChoices(parent), [["1", "Top level"], ["5", "Office"], ["6", "Team"]]);
    chooseFolder(dialog, 6, "Office");
    field("Folder name").value = "Projects";
    await submit();
    assert.equal(index.folders.get(4).name, "xado::Office::Team::Projects::Inside::Deep");
    open();
    assert.equal(selectionIn(dialog), "Office/Team");
    field("Notes").value = "Keep the new parent";
    await submit();
    assert.equal(index.folders.get(2).parentId, 6);
    open();
    chooseFolder(dialog, 1);
    await submit();
    assert.equal(index.folders.get(4).name, "xado::Projects::Inside::Deep");
    assert.equal(index.folders.get(2).metadata.body, "Keep the new parent");
    assert.deepEqual(refits, [true, false, true]);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Edit folder hides Recurring with Branch off and retains the saved choice", async () => {
  const previous = globalThis.document;
  const dialog = new Element("dialog");
  dialog.showModal = () => {};
  dialog.close = () => {};
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    let index = indexLibrary(fixture());
    const actions = { save: (_, apply) => index = apply() };
    const recurring = () => dialog.all.find((el) => el.role === "switch");
    const submit = () =>
      dialog.all.find((el) => el.tag === "form").onsubmit({ preventDefault() {} });
    const open = (branch) => {
      index = updateParameters(index, 2, { ...index.folders.get(2).parameters, branch });
      edit(index, actions, index.folders.get(2), undefined, true);
    };
    open("one");
    recurring().checked = true;
    await submit();
    open(false);
    assert.equal(recurring(), undefined);
    dialog.all.find((el) => el.tag === "textarea").value = "Changed notes";
    await submit();
    assert.equal(index.folders.get(2).metadata.body, "Changed notes");
    assert.equal(index.folders.get(2).metadata.recurring, true);
    edit(index, actions, index.folders.get(2), index.notes.get(1));
    assert.ok(recurring());
    open("recursive");
    assert.equal(recurring().checked, true);
  } finally {
    globalThis.document = previous;
  }
});

Deno.test("Edit folder confirms the full branch count and cancellation makes no changes", async () => {
  const previous = globalThis.document, confirm = globalThis.confirm;
  const dialog = new Element("dialog");
  dialog.showModal = () => dialog.open = true;
  dialog.close = () => dialog.open = false;
  globalThis.document = { createElement: (tag) => new Element(tag), getElementById: () => dialog };
  try {
    const data = fixture();
    data.folders.push(fixtureFolder(3, 2, "xado::Child::Inside"));
    data.notes[1].schedules[0].folderId = 3;
    const index = indexLibrary(data);
    const changes = [];
    const actions = { save: (_, apply, needsRefit) => changes.push({ next: apply(), needsRefit }) };
    const remove = () => dialog.all.find((el) => el.textContent === "Delete folder");
    edit(index, actions, index.folders.get(1), undefined, true);
    assert.ok(!dialog.open);
    assert.equal(remove(), undefined);
    dialog.close();
    edit(index, actions, index.folders.get(2), undefined, true);
    const fields = dialog.all.find((el) => el.tag === "fieldset");
    remove().closest = () => fields;
    let prompt;
    globalThis.confirm = (text) => {
      prompt = text;
      return false;
    };
    await remove().onclick();
    assert.match(prompt, /Delete “Child”/);
    assert.match(prompt, /2 cards and 1 subfolder/);
    assert.equal(changes.length, 0);
    assert.ok(dialog.open);
    globalThis.confirm = () => true;
    await remove().onclick();
    assert.ok(!dialog.open);
    assert.equal(changes.length, 1);
    assert.deepEqual(changes[0].needsRefit, true);
    assert.deepEqual([...changes[0].next.folders.keys()], [1]);
  } finally {
    globalThis.document = previous;
    globalThis.confirm = confirm;
  }
});

Deno.test("each settings page shows only its own editor and never offers a file picker", () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag) };
  try {
    const data = fixture();
    const root = new Element("section");
    settingsPage(root, indexLibrary(data), {}, "#requirements");
    assert.ok(!root.all.some((el) => el.tag === "input" || el.tag === "button"));
    settingsPage(root, indexLibrary(data), {}, "#presets");
    assert.ok(root.all.some((el) => el.name === "contractOptions"));
    assert.ok(!root.all.some((el) => el.textContent === "New preset"));
    data.info.settings = {
      rules: [{
        name: "Rule A",
        description: "",
        tags: ["sample"],
        folders: [],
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
