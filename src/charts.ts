import { node } from "./ui.ts";

export const hour = 3600000;
export const periods = {
  today: "Since midnight",
  "2d": "Last 48 hours",
  "7d": "Last 7 days",
  "1m": "Past month",
};
export type Period = keyof typeof periods;
export function periodStart(now: number, period: Period) {
  if (period === "2d") return now - 48 * hour;
  if (period === "7d") return now - 7 * 24 * hour;
  const date = new Date(now);
  if (period === "today") return date.setHours(0, 0, 0, 0);
  // Keep the local time and clamp dates such as 31 March to the end of February.
  const month = date.getMonth();
  const lastDay = new Date(date.getFullYear(), month, 0).getDate();
  return date.setMonth(month - 1, Math.min(date.getDate(), lastDay));
}

export const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const clockLabel = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const timeLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number>,
) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
  return el;
}

export function timeTicks(start: number, now: number, period: Period, touches?: number[]) {
  const ticks = svg("svg", { class: "touch-ticks", "aria-hidden": "true" });

  // The two edges bound the selected period. Per-touch labels sit on actual jumps.
  const end = touches ? touches.length + 1 : Math.max(1, Math.floor((now - start) / 60000));
  const intervals = Math.min(4, end);
  for (let i = 0; i <= intervals; i++) {
    const n = touches ? Math.round(i * end / intervals) : i;
    const fraction = touches ? n / end : i / intervals;
    const at = touches && n > 0 ? touches[n - 1] ?? now : start + fraction * (now - start);
    const position = fraction * 100 + "%";
    const label = svg("text", {
      "text-anchor": i === 0 ? "start" : i === intervals ? "end" : "middle",
    });
    const time = svg("tspan", { x: position, y: "1em" });
    time.textContent = !touches && i === intervals ? "Now" : clockLabel.format(at);
    label.append(time);
    if (period !== "today") {
      const day = svg("tspan", { x: position, y: "2.3em" });
      day.textContent = dayLabel.format(at);
      label.append(day);
    }
    ticks.append(label);
  }
  return ticks;
}

export function chartPanel(kind: "daily" | "intraday" | "variance", ...controls: HTMLElement[]) {
  const panel = node("section", undefined, "paper score-chart " + kind);
  const heading = node("div", undefined, "chart-heading");
  const body = node("div");
  panel.append(heading, ...controls, body);
  return { panel, heading, body };
}

export function rangeControls(title: string) {
  const ranges = node("div", undefined, "chart-controls chart-ranges");
  ranges.setAttribute("role", "group");
  ranges.setAttribute("aria-label", title + " period");
  const rangeButtons = (Object.keys(periods) as Period[]).map((key) => {
    const button = node("button", key === "today" ? "Today" : key);
    button.type = "button";
    button.title = periods[key];
    ranges.append(button);
    return { key, button };
  });
  return { ranges, rangeButtons };
}

export function chartFrame() {
  const plot = node("div", undefined, "chart-plot");
  const scale = node("div", undefined, "chart-scale");
  const axis = node("div", undefined, "chart-axis");
  const graph = svg("svg", {
    viewBox: "0 0 600 160",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  plot.append(scale, graph, axis);
  return { plot, scale, graph, axis };
}

export function inspectChart(
  { plot, graph }: ReturnType<typeof chartFrame>,
  { label, end, delta, position, x, readout }: {
    label: string;
    end: number;
    delta: number;
    position: (fraction: number) => number;
    x: (index: number) => number;
    readout: (index: number) => string;
  },
) {
  const cursor = svg("line", { y1: 0, y2: 160, class: "chart-cursor" });
  graph.append(cursor);
  plot.tabIndex = 0;
  plot.setAttribute("role", "slider");
  plot.setAttribute("aria-label", label);
  plot.setAttribute("aria-valuemin", "0");
  plot.setAttribute("aria-valuemax", String(end));
  let selected = end;
  function show(position: number) {
    selected = Math.max(0, Math.min(end, position));
    const cursorX = String(x(selected));
    cursor.setAttribute("x1", cursorX);
    cursor.setAttribute("x2", cursorX);
    plot.setAttribute("aria-valuenow", String(selected));
    plot.setAttribute("aria-valuetext", readout(selected));
  }
  function inspect(event: PointerEvent) {
    const bounds = graph.getBoundingClientRect();
    if (!bounds.width) return;
    const fraction = (event.clientX - bounds.left) / bounds.width;
    show(position(fraction));
  }
  plot.onpointerdown = inspect;
  plot.onpointermove = inspect;
  plot.onkeydown = (event) => {
    if (event.key === "Home") show(0);
    else if (event.key === "End") show(end);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") show(selected + delta);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") show(selected - delta);
    else return;
    event.preventDefault();
  };
  show(end);
}
