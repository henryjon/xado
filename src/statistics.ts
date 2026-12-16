import type { Actions } from "./actions.ts";
import { eventTitle, touchHistory } from "./activity.ts";
import type { Touch } from "./history.ts";
import type { Index } from "./storage.ts";
import { homeScoreFormat, node } from "./ui.ts";

const hour = 3600000;
const windowMs = 48 * hour;
type Point = { at: number; score: number };
type ScoredTouch = { touch: Touch; score: number };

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

// Home needs only today's total. Statistics collects the recent touches
// for the cumulative chart during the same pass over the log.
function dailyTotals(touches: Touch[], now: number, count: number, recent?: ScoredTouch[]) {
  // Calendar days follow local midnights, including short and long days at DST.
  const today = new Date(now);
  const first = today.getDate() - count + 1;
  const days = Array.from({ length: count }, (_, i) => ({
    at: new Date(today.getFullYear(), today.getMonth(), first + i).getTime(),
    score: 0,
  }));
  const daily = new Map(days.map((day) => [day.at, day]));
  const start = now - windowMs;
  for (const touch of touches) {
    const { at, score } = touch;
    if (score === undefined || at < days[0].at || at > now) continue;
    const day = daily.get(new Date(at).setHours(0, 0, 0, 0))!;
    day.score = Math.min(Number.MAX_VALUE, day.score + score);
    if (at >= start) recent?.push({ touch, score });
  }
  return days;
}

export function todayScoreLabel(touches: Touch[], now = Date.now()) {
  return homeScoreFormat.format(dailyTotals(touches, now, 1)[0].score);
}

export function scoreHistory(touches: Touch[], now: number) {
  const recent: ScoredTouch[] = [];
  const days = dailyTotals(touches, now, 30, recent);
  recent.sort((a, b) => a.touch.at - b.touch.at);
  let total = 0;
  for (const point of recent) {
    total = Math.min(Number.MAX_VALUE, total + point.score);
    point.score = total;
  }
  return { days, trend: dailyTrend(days), recent, start: now - windowMs };
}

const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const clockLabel = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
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

type CumulativeScale = "clock" | "touch";
const emptyPeriod = "No scored touches in this period.";

function touchTicks(data: ReturnType<typeof scoreHistory>, x: (i: number) => number) {
  const ticks = svg("svg", { class: "touch-ticks", "aria-hidden": "true" });
  // The two edges bound the 48-hour window. Interior labels sit on actual jumps.
  const end = data.recent.length + 1;
  const intervals = Math.min(4, end);
  for (let i = 0; i <= intervals; i++) {
    const n = Math.round(i * end / intervals);
    const at = n === 0 ? data.start : data.recent[n - 1]?.touch.at ?? data.start + windowMs;
    const position = x(n) / 600 * 100 + "%";
    const label = svg("text", {
      "text-anchor": n === 0 ? "start" : n === end ? "end" : "middle",
    });
    const time = svg("tspan", { x: position, y: "1em" });
    const day = svg("tspan", { x: position, y: "2.3em" });
    time.textContent = clockLabel.format(at);
    day.textContent = dayLabel.format(at);
    label.append(time, day);
    ticks.append(label);
  }
  return ticks;
}

function chartPanel(kind: "daily" | "intraday", ...controls: HTMLElement[]) {
  const panel = node("section", undefined, "paper score-chart " + kind);
  const heading = node("div", undefined, "chart-heading");
  const body = node("div");
  panel.append(heading, ...controls, body);
  return { panel, heading, body };
}

function drawChart(
  target: ReturnType<typeof chartPanel>,
  data: ReturnType<typeof scoreHistory>,
  mode: "day" | CumulativeScale,
  index: Index,
) {
  const { days, recent, start } = data;
  const daily = mode === "day", perTouch = mode === "touch";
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
  const name = node("div"), sum = node("div");
  const label = node("span"), value = node("strong");
  const item = node("span", undefined, "chart-item");
  name.append(node("h2", title), node("span", period));
  if (daily) sum.append(value, label);
  else sum.append(node("strong", valueLabel(maximum)), node("span", "Total Score"));
  target.heading.replaceChildren(name, sum);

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
  // Give zero and each running total a full interval, including the final touch.
  const end = daily ? days.length - 1 : perTouch ? recent.length : windowMs;
  const span = mode === "clock" ? end : end + 1;
  const x = (i: number) => (daily ? i + .5 : i) / span * 600;
  if (daily) {
    days.forEach((day, i) => {
      const top = y(day.score);
      const bar = svg("rect", { x: x(i) - 7, y: top, width: 14, height: zero - top, rx: 2 });
      graph.append(bar);
      bars.push(bar);
    });
    if (fit) {
      graph.append(svg("line", {
        class: "chart-trend",
        x1: x(0),
        y1: y(fit.intercept),
        x2: x(days.length - 1),
        y2: y(fit.last),
      }));
    }
    for (const i of [0, 10, 20, 29]) {
      axis.append(node("span", i === 29 ? "Today" : dayLabel.format(days[i].at)));
    }
  } else {
    let path = "M0 160";
    recent.forEach(({ touch, score }, i) => {
      path += " H" + x(perTouch ? i + 1 : touch.at - start) + " V" + y(score);
    });
    path += " H600";
    graph.append(
      svg("path", { d: path + " V160 H0 Z", fill: "currentColor", opacity: .10 }),
      svg("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2.5 }),
    );
    if (perTouch) axis.append(touchTicks(data, x));
    else {
      for (const label of ["−48h", "−36h", "−24h", "−12h", "Now"]) axis.append(node("span", label));
    }
  }

  const cursor = svg("line", { y1: 0, y2: 160, class: "chart-cursor" });
  graph.append(cursor);
  plot.tabIndex = 0;
  plot.setAttribute("role", "slider");
  plot.setAttribute("aria-label", title + ", " + period + (perTouch ? ", per touch" : ""));
  plot.setAttribute("aria-valuemin", "0");
  plot.setAttribute("aria-valuemax", String(end));
  let selected = end;
  function show(position: number) {
    selected = Math.max(0, Math.min(end, position));
    const cursorX = String(x(selected));
    cursor.setAttribute("x1", cursorX);
    cursor.setAttribute("x2", cursorX);
    bars.forEach((bar, i) => bar.setAttribute("opacity", i === selected ? "1" : ".62"));
    if (daily) {
      const day = days[selected];
      label.textContent = selected === end ? "Today" : dayLabel.format(day.at);
      value.textContent = valueLabel(day.score);
    } else {
      const point = perTouch
        ? recent[selected - 1]
        : recent.findLast(({ touch }) => touch.at <= start + selected);
      const at = perTouch ? point?.touch.at ?? start : start + selected;
      label.textContent = timeLabel.format(at) + (perTouch && point ? " · Touch " + selected : "");
      item.textContent = point
        ? eventTitle(index, point.touch)
        : recent.length
        ? "No scored touch yet"
        : emptyPeriod;
      value.textContent = valueLabel(point?.score ?? 0);
    }
    plot.setAttribute("aria-valuenow", String(selected));
    const description = daily ? label.textContent : label.textContent + ", " + item.textContent;
    plot.setAttribute("aria-valuetext", description + ", Score " + value.textContent);
  }
  function inspect(event: PointerEvent) {
    const bounds = graph.getBoundingClientRect();
    if (!bounds.width) return;
    const fraction = (event.clientX - bounds.left) / bounds.width;
    show(Math.floor(fraction * span));
  }
  plot.onpointerdown = inspect;
  plot.onpointermove = inspect;
  plot.onkeydown = (event) => {
    const delta = mode === "clock" ? hour : 1;
    if (event.key === "Home") show(0);
    else if (event.key === "End") show(end);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") show(selected + delta);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") show(selected - delta);
    else return;
    event.preventDefault();
  };
  show(end);
  plot.append(scale, graph, axis);
  target.body.replaceChildren(plot);
  if (fit) {
    const legend = node("div", undefined, "trend-legend");
    const sign = fit.slope < 0 ? " − " : " + ";
    const equation = valueLabel(fit.intercept) + sign + valueLabel(Math.abs(fit.slope)) + " × day";
    legend.append(
      node("strong", "Best fit = " + equation),
      node("span", "Day 0 = " + dayLabel.format(days[0].at)),
    );
    target.body.append(legend);
  }
  if (!daily) {
    const readout = node("div", undefined, "chart-readout");
    const detail = node("div");
    detail.append(label, item);
    readout.append(detail, value);
    target.body.append(readout);
  } else if (!maximum) {
    target.body.append(node("p", emptyPeriod, "sub"));
  }
}

export function statisticsView(root: HTMLElement, actions: Actions) {
  const controls = node("div", undefined, "chart-controls");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Cumulative Score x-axis");
  const clock = node("button", "Clock"), perTouch = node("button", "Per touch");
  clock.type = perTouch.type = "button";
  controls.append(clock, perTouch);

  const charts = node("div");
  const daily = chartPanel("daily"), intraday = chartPanel("intraday", controls);
  charts.append(daily.panel, intraday.panel);
  let mode: CumulativeScale = "clock";
  const history = touchHistory(actions);
  root.replaceChildren(node("h1", "Statistics"), charts, history.panel);
  return (index: Index, now = Date.now()) => {
    const data = scoreHistory(index.data.touches, now);
    drawChart(daily, data, "day", index);
    function select(scale: CumulativeScale) {
      mode = scale;
      clock.setAttribute("aria-pressed", String(mode === "clock"));
      perTouch.setAttribute("aria-pressed", String(mode === "touch"));
      drawChart(intraday, data, mode, index);
    }
    clock.onclick = () => select("clock");
    perTouch.onclick = () => select("touch");
    select(mode);
    history.update(index);
  };
}
