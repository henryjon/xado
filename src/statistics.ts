import type { Touch } from "./history.ts";
import type { Index } from "./storage.ts";
import { node } from "./ui.ts";

const hour = 3600000;
const windowMs = 48 * hour;
type Point = { at: number; score: number };

export function scoreHistory(touches: Touch[], now: number) {
  // Calendar days follow local midnights, including short and long days at DST.
  const today = new Date(now);
  const days = Array.from({ length: 30 }, (_, i) => ({
    at: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + i).getTime(),
    score: 0,
  }));
  const daily = new Map(days.map((day) => [day.at, day]));
  const start = now - windowMs;
  const recent: Point[] = [];
  for (const { at, score } of touches) {
    if (score === undefined || at < days[0].at || at > now) continue;
    const day = daily.get(new Date(at).setHours(0, 0, 0, 0))!;
    day.score = Math.min(Number.MAX_VALUE, day.score + score);
    if (at >= start) recent.push({ at, score });
  }
  recent.sort((a, b) => a.at - b.at);
  let total = 0;
  for (const point of recent) {
    total = Math.min(Number.MAX_VALUE, total + point.score);
    point.score = total;
  }
  return { days, recent, start };
}

const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const timeLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const valueLabel = (n: number) => String(Math.min(Number.MAX_VALUE, Number(n.toPrecision(5))));

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number>,
) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
  return el;
}

function chart(data: ReturnType<typeof scoreHistory>, daily: boolean) {
  const { days, recent, start } = data;
  const title = daily ? "Daily Score" : "Cumulative Score";
  const period = daily ? "Last 30 days" : "Last 48 hours";
  const total = daily ? days.reduce((sum, day) => sum + day.score, 0) : recent.at(-1)?.score ?? 0;
  const peak = daily ? Math.max(...days.map((day) => day.score)) : total;
  const unit = 10 ** Math.floor(Math.log10(peak / 4)) || 1;
  const step = ([1, 2, 2.5, 5, 10].find((n) => 4 * n * unit >= peak) ?? 10) * unit;
  const ceiling = Math.min(Number.MAX_VALUE, 4 * step);
  const panel = node("section", undefined, "paper score-chart " + (daily ? "daily" : "intraday"));
  const heading = node("div", undefined, "chart-heading");
  const name = node("div"), sum = node("div");
  name.append(node("h2", title), node("span", period));
  sum.append(node("strong", valueLabel(total)), node("span", "Total Score"));
  heading.append(name, sum);

  const plot = node("div", undefined, "chart-plot");
  const scale = node("div", undefined, "chart-scale");
  const axis = node("div", undefined, "chart-axis");
  const graph = svg("svg", {
    viewBox: "0 0 600 160",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  const y = (score: number) => 160 * (1 - score / ceiling);
  for (let i = 4; i >= 0; i--) {
    scale.append(node("span", valueLabel(ceiling * (i / 4))));
    graph.append(svg("line", { x1: 0, x2: 600, y1: 160 - i * 40, y2: 160 - i * 40 }));
  }
  const bars: SVGRectElement[] = [];
  const x = (at: number) => (at - start) / windowMs * 600;
  if (daily) {
    days.forEach((day, i) => {
      const top = y(day.score);
      const bar = svg("rect", { x: 20 * i + 3, y: top, width: 14, height: 160 - top, rx: 2 });
      graph.append(bar);
      bars.push(bar);
    });
    for (const i of [0, 10, 20, 29]) {
      axis.append(node("span", i === 29 ? "Today" : dayLabel.format(days[i].at)));
    }
  } else {
    // Each touch creates an instantaneous step. Flat intervals represent time without a touch.
    let path = "M0 160";
    for (const point of recent) path += " H" + x(point.at) + " V" + y(point.score);
    path += " H600";
    graph.append(
      svg("path", { d: path + " V160 H0 Z", fill: "currentColor", opacity: .10 }),
      svg("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2.5 }),
    );
    for (const label of ["−48h", "−36h", "−24h", "−12h", "Now"]) axis.append(node("span", label));
  }

  const cursor = svg("line", { y1: 0, y2: 160, class: "chart-cursor" });
  graph.append(cursor);
  const readout = node("div", undefined, "chart-readout");
  const label = node("span"), value = node("strong");
  readout.append(label, value);
  const end = daily ? days.length - 1 : windowMs / 60000;
  plot.tabIndex = 0;
  plot.setAttribute("role", "slider");
  plot.setAttribute("aria-label", title + ", " + period);
  plot.setAttribute("aria-valuemin", "0");
  plot.setAttribute("aria-valuemax", String(end));
  let selected = end;
  function show(index: number) {
    selected = Math.max(0, Math.min(end, index));
    const at = daily ? days[selected].at : start + selected * 60000;
    const score = daily ? days[selected].score : recent.findLast((p) => p.at <= at)?.score ?? 0;
    const position = daily ? selected * 20 + 10 : x(at);
    cursor.setAttribute("x1", String(position));
    cursor.setAttribute("x2", String(position));
    bars.forEach((bar, i) => bar.setAttribute("opacity", i === selected ? "1" : ".62"));
    label.textContent = daily ? dayLabel.format(at) : timeLabel.format(at);
    value.textContent = valueLabel(score);
    plot.setAttribute("aria-valuenow", String(selected));
    plot.setAttribute("aria-valuetext", label.textContent + ", Score " + value.textContent);
  }
  function inspect(event: PointerEvent) {
    const bounds = graph.getBoundingClientRect();
    if (!bounds.width) return;
    const fraction = (event.clientX - bounds.left) / bounds.width;
    show(daily ? Math.floor(fraction * days.length) : Math.round(fraction * end));
  }
  plot.onpointerdown = inspect;
  plot.onpointermove = inspect;
  plot.onkeydown = (event) => {
    const delta = daily ? 1 : 60;
    if (event.key === "Home") show(0);
    else if (event.key === "End") show(end);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") show(selected + delta);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") show(selected - delta);
    else return;
    event.preventDefault();
  };
  show(end);
  plot.append(scale, graph, axis);
  panel.append(heading, plot, readout);
  if (!total) panel.append(node("p", "No scored touches in this period.", "sub"));
  return panel;
}

export function statisticsPage(root: HTMLElement, index: Index, now = Date.now()) {
  const data = scoreHistory(index.data.touches, now);
  root.replaceChildren(node("h1", "Statistics"), chart(data, true), chart(data, false));
}
