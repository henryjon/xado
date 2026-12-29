import {
  chartFrame,
  chartPanel,
  dayLabel,
  hour,
  inspectChart,
  periods,
  periodStart,
  rangeControls,
  svg,
  timeLabel,
  timeTicks,
} from "./charts.ts";
import type { Period } from "./charts.ts";
import type { Actions } from "./actions.ts";
import { eventTitle, touchHistory } from "./activity.ts";
import type { Touch } from "./history.ts";
import { earnedScore } from "./history.ts";
import type { Index } from "./storage.ts";
import { homeScoreFormat, markActivity, node } from "./ui.ts";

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
function dailyTotals(
  touches: Touch[],
  now: number,
  count: number,
  cumulative?: { start: number; recent: ScoredTouch[] },
) {
  // Calendar days follow local midnights, including short and long days at DST.
  const today = new Date(now);
  const first = today.getDate() - count + 1;
  const days = Array.from({ length: count }, (_, i) => ({
    at: new Date(today.getFullYear(), today.getMonth(), first + i).getTime(),
    score: 0,
  }));
  const daily = new Map(days.map((day) => [day.at, day]));
  for (const touch of touches) {
    const { at } = touch;
    const score = earnedScore(touch);
    if (score === undefined || at > now) continue;
    // A calendar month can extend beyond the 30 daily bars.
    if (cumulative && at >= cumulative.start) cumulative.recent.push({ touch, score });
    if (at < days[0].at) continue;
    const day = daily.get(new Date(at).setHours(0, 0, 0, 0))!;
    day.score = Math.min(Number.MAX_VALUE, day.score + score);
  }
  return days;
}

export function todayScoreLabel(touches: Touch[], now = Date.now()) {
  return homeScoreFormat.format(dailyTotals(touches, now, 1)[0].score);
}

export function scoreHistory(touches: Touch[], now: number, period: Period = "today") {
  const start = periodStart(now, period);
  const recent: ScoredTouch[] = [];
  const days = dailyTotals(touches, now, 30, { start, recent });
  recent.sort((a, b) => a.touch.at - b.touch.at);
  let total = 0;
  for (const point of recent) {
    total = Math.min(Number.MAX_VALUE, total + point.score);
    point.score = total;
  }
  return { days, trend: dailyTrend(days), recent, start, now, period };
}

const valueLabel = (n: number) => String(Math.min(Number.MAX_VALUE, Number(n.toPrecision(5))));

type CumulativeScale = "clock" | "touch";
const emptyPeriod = "No scored touches in this period.";

function drawChart(
  target: ReturnType<typeof chartPanel>,
  data: ReturnType<typeof scoreHistory>,
  mode: "day" | CumulativeScale,
  index: Index,
) {
  const { days, recent, start } = data;
  const daily = mode === "day", perTouch = mode === "touch";
  const title = daily ? "Daily Score" : "Cumulative Score";
  const period = daily ? "Last 30 days" : periods[data.period];
  const maximum = daily ? Math.max(...days.map((day) => day.score)) : recent.at(-1)?.score ?? 0;
  const trend = days.some((day) => day.score > 0) ? data.trend : undefined;
  const fit = daily ? trend : undefined;
  const todayFit = !daily && data.period === "today" ? trend?.last : undefined;
  const minimum = Math.min(0, fit?.intercept ?? 0, fit?.last ?? 0, todayFit ?? 0);
  const peak = Math.max(maximum, fit?.intercept ?? 0, fit?.last ?? 0, todayFit ?? 0, -minimum);
  const unit = 10 ** Math.floor(Math.log10(peak / 4)) || 1;
  const step = ([1, 2, 2.5, 5, 10].find((n) => 4 * n * unit >= peak) ?? 10) * unit;
  const ceiling = Math.min(Number.MAX_VALUE, 4 * step);
  const below = Math.ceil(-minimum / ceiling * 4);
  const zero = 160 * (4 / (4 + below));
  const name = node("div"), sum = node("div");
  const label = node("span"), value = node("strong");
  const item = node("span", undefined, "chart-item");
  name.append(node("h2", title), node("span", period));
  if (daily) sum.append(value, label);
  else sum.append(node("strong", valueLabel(maximum)), node("span", "Total Score"));
  target.heading.replaceChildren(name, sum);

  const frame = chartFrame();
  const { plot, scale, graph, axis } = frame;
  const y = (score: number) => zero * (1 - score / ceiling);
  for (let i = 4; i >= -below; i--) {
    const tick = ceiling * (i / 4);
    scale.append(node("span", valueLabel(tick)));
    graph.append(svg("line", { x1: 0, x2: 600, y1: y(tick), y2: y(tick) }));
  }
  const bars: SVGRectElement[] = [];
  // Give zero and each running total a full interval, including the final touch.
  const end = daily ? days.length - 1 : perTouch ? recent.length : data.now - start;
  // At exactly midnight the new day has zero elapsed milliseconds.
  const span = mode === "clock" ? Math.max(1, end) : end + 1;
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
    let path = "M0 " + zero;
    recent.forEach(({ touch, score }, i) => {
      path += " H" + x(perTouch ? i + 1 : touch.at - start) + " V" + y(score);
    });
    path += " H600";
    graph.append(
      svg("path", { d: path + " V" + zero + " H0 Z", fill: "currentColor", opacity: .10 }),
      svg("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2.5 }),
    );
    if (todayFit !== undefined) {
      graph.append(svg("line", {
        class: "chart-reference",
        x1: 0,
        x2: 600,
        y1: y(todayFit),
        y2: y(todayFit),
      }));
    }
    axis.append(
      timeTicks(start, data.now, data.period, perTouch ? recent.map((p) => p.touch.at) : undefined),
    );
  }

  inspectChart(frame, {
    label: title + ", " + period + (perTouch ? ", per touch" : ""),
    end,
    delta: mode === "clock" ? hour : 1,
    position: (fraction) => Math.floor(fraction * span),
    x,
    readout(selected) {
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
        label.textContent = timeLabel.format(at) +
          (perTouch && point ? " · Touch " + selected : "");
        item.textContent = point
          ? eventTitle(index, point.touch)
          : recent.length
          ? "No scored touch yet"
          : emptyPeriod;
        markActivity(item, index, point && index.sources.get(point.touch.nid));
        value.textContent = valueLabel(point?.score ?? 0);
      }
      const description = daily ? label.textContent : label.textContent + ", " + item.textContent;
      return description + ", Score " + value.textContent;
    },
  });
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
    if (todayFit !== undefined) {
      target.body.append(
        node("div", "Daily fit for today · " + valueLabel(todayFit), "chart-fit-label"),
      );
    }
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
  const toolbar = node("div", undefined, "chart-toolbar");
  const { ranges, rangeButtons } = rangeControls("Cumulative Score");
  const controls = node("div", undefined, "chart-controls");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Cumulative Score x-axis");
  const clock = node("button", "Clock"), perTouch = node("button", "Per touch");
  clock.type = perTouch.type = "button";
  controls.append(clock, perTouch);
  toolbar.append(ranges, controls);

  const charts = node("div");
  const daily = chartPanel("daily"), intraday = chartPanel("intraday", toolbar);
  charts.append(intraday.panel, daily.panel);
  let mode: CumulativeScale = "clock";
  let period: Period = "today";
  const history = touchHistory(actions);
  root.replaceChildren(node("h1", "Statistics"), charts, history.panel);
  return (index: Index, now = Date.now()) => {
    let data = scoreHistory(index.data.touches, now, period);
    drawChart(daily, data, "day", index);
    function select(scale: CumulativeScale, range: Period) {
      if (range !== period) data = scoreHistory(index.data.touches, now, range);
      period = range;
      mode = scale;
      for (const { key, button } of rangeButtons) {
        button.setAttribute("aria-pressed", String(key === period));
      }
      clock.setAttribute("aria-pressed", String(mode === "clock"));
      perTouch.setAttribute("aria-pressed", String(mode === "touch"));
      drawChart(intraday, data, mode, index);
    }
    for (const { key, button } of rangeButtons) button.onclick = () => select(mode, key);
    clock.onclick = () => select("clock", period);
    perTouch.onclick = () => select("touch", period);
    select(mode, period);
    history.update(index);
  };
}
