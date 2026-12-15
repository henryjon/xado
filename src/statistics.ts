import type { Actions } from "./actions.ts";
import { touchHistory } from "./activity.ts";
import type { Touch } from "./history.ts";
import type { Index } from "./storage.ts";
import { node } from "./ui.ts";

const hour = 3600000;
const windowMs = 48 * hour;
type Point = { at: number; score: number };

// Least squares on calendar-day indices. Centre x to fit a free intercept
// and scale the totals so even very large saved Scores can be summed safely.
function dailyTrend(days: Point[]) {
  const middle = (days.length - 1) / 2;
  const scale = Math.max(...days.map((day) => day.score)) || 1;
  let sum = 0, xy = 0, xx = 0;
  days.forEach(({ score }, i) => {
    const x = i - middle, y = score / scale;
    sum += y;
    xy += x * y;
    xx += x * x;
  });
  const mean = sum / days.length, slope = xy / xx;
  // Avoid a spurious negative axis tick when a fitted endpoint is zero.
  const units = (v: number) =>
    Math.abs(v) < Number.EPSILON * days.length ? 0 : Math.min(Number.MAX_VALUE, v * scale);
  return {
    intercept: units(mean - slope * middle),
    slope: units(slope),
    last: units(mean + slope * middle),
  };
}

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
  return { days, trend: dailyTrend(days), recent, start };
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
  const maximum = daily ? Math.max(...days.map((day) => day.score)) : recent.at(-1)?.score ?? 0;
  const fit = daily && maximum ? data.trend : undefined;
  const peak = Math.max(maximum, fit?.intercept ?? 0, fit?.last ?? 0);
  const unit = 10 ** Math.floor(Math.log10(peak / 4)) || 1;
  const step = ([1, 2, 2.5, 5, 10].find((n) => 4 * n * unit >= peak) ?? 10) * unit;
  const ceiling = Math.min(Number.MAX_VALUE, 4 * step);
  const minimum = fit ? Math.min(0, fit.intercept, fit.last) : 0;
  const below = Math.ceil(-minimum / ceiling * 4);
  const zero = 160 * (4 / (4 + below));
  const panel = node("section", undefined, "paper score-chart " + (daily ? "daily" : "intraday"));
  const heading = node("div", undefined, "chart-heading");
  const name = node("div"), sum = node("div");
  const label = node("span"), value = node("strong");
  name.append(node("h2", title), node("span", period));
  if (daily) sum.append(value, label);
  else sum.append(node("strong", valueLabel(maximum)), node("span", "Total Score"));
  heading.append(name, sum);

  const plot = node("div", undefined, "chart-plot");
  const scale = node("div", undefined, "chart-scale");
  const axis = node("div", undefined, "chart-axis");
  const graph = svg("svg", {
    viewBox: "0 0 600 160",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  const y = (score: number) => zero * (1 - score / ceiling);
  for (let i = 4; i >= -below; i--) {
    const tick = ceiling * (i / 4);
    scale.append(node("span", valueLabel(tick)));
    graph.append(svg("line", { x1: 0, x2: 600, y1: y(tick), y2: y(tick) }));
  }
  const bars: SVGRectElement[] = [];
  const x = (at: number) => (at - start) / windowMs * 600;
  const dayX = (i: number) => i * 20 + 10;
  if (daily) {
    days.forEach((day, i) => {
      const top = y(day.score);
      const bar = svg("rect", { x: dayX(i) - 7, y: top, width: 14, height: zero - top, rx: 2 });
      graph.append(bar);
      bars.push(bar);
    });
    if (fit) {
      graph.append(svg("line", {
        class: "chart-trend",
        x1: dayX(0),
        y1: y(fit.intercept),
        x2: dayX(days.length - 1),
        y2: y(fit.last),
      }));
    }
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
    const position = daily ? dayX(selected) : x(at);
    cursor.setAttribute("x1", String(position));
    cursor.setAttribute("x2", String(position));
    bars.forEach((bar, i) => bar.setAttribute("opacity", i === selected ? "1" : ".62"));
    label.textContent = daily
      ? (selected === end ? "Today" : dayLabel.format(at))
      : timeLabel.format(at);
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
  panel.append(heading, plot);
  if (fit) {
    const legend = node("div", undefined, "trend-legend");
    const sign = fit.slope < 0 ? " − " : " + ";
    const equation = valueLabel(fit.intercept) + sign + valueLabel(Math.abs(fit.slope)) + " × day";
    legend.append(
      node("strong", "Best fit = " + equation),
      node("span", "Day 0 = " + dayLabel.format(days[0].at)),
    );
    panel.append(legend);
  }
  if (!daily) {
    const readout = node("div", undefined, "chart-readout");
    readout.append(label, value);
    panel.append(readout);
  }
  if (!maximum) panel.append(node("p", "No scored touches in this period.", "sub"));
  return panel;
}

export function statisticsView(root: HTMLElement, actions: Actions) {
  const charts = node("div");
  const history = touchHistory(actions);
  root.replaceChildren(node("h1", "Statistics"), charts, history.panel);
  return (index: Index, now = Date.now()) => {
    const data = scoreHistory(index.data.touches, now);
    charts.replaceChildren(chart(data, true), chart(data, false));
    history.update(index);
  };
}
