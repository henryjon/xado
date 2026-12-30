import {
  chartFrame,
  chartPanel,
  inspectChart,
  periods,
  periodStart,
  rangeControls,
  svg,
  timeLabel,
  timeTicks,
} from "./charts.ts";
import type { Period } from "./charts.ts";
import type { TournamentTotals } from "./competitions.ts";
import type { Comparison } from "./history.ts";
import { node } from "./ui.ts";

export function varianceHistory(
  comparisons: Comparison[],
  now: number,
  period: Period,
  fields: string[],
) {
  const start = periodStart(now, period);
  const points = [];
  for (const { at, field, totalVariance } of comparisons) {
    if (!totalVariance || at < start || at > now) continue;
    // A change of tournament fields would look like a large rating gain or loss.
    // Older totals combined all fields and cannot be split retrospectively.
    const measured = totalVariance.fields;
    if (measured?.length !== fields.length || !fields.every((f) => measured.includes(f))) continue;
    const { before, after } = totalVariance;
    points.push({ at, field, before, after });
  }
  return points.sort((a, b) => a.at - b.at);
}

function drawVariance(
  body: HTMLElement,
  points: ReturnType<typeof varianceHistory>,
  current: number,
  now: number,
  period: Period,
) {
  // Start at the first measurement. We don't know the variance at midnight.
  const start = points[0].at;
  const span = Math.max(1, now - start);
  const end = points.length;
  const x = (i: number) => i === end ? 600 : (points[i].at - start) / span * 600;
  let low = current, high = current;
  for (const p of points) {
    low = Math.min(low, p.before, p.after);
    high = Math.max(high, p.before, p.after);
  }
  // Keep small changes visible even when the overall variance is large.
  const padding = Math.max(.4, (high - low) * .08);
  const floor = Math.max(0, low - padding);
  const range = high + padding - floor;
  const y = (v: number) => 160 * (1 - (v - floor) / range);
  const frame = chartFrame();
  const { graph, scale, plot, axis } = frame;
  for (let i = 0; i <= 4; i++) {
    scale.append(node("span", (floor + range * (1 - i / 4)).toFixed(1)));
    graph.append(svg("line", { x1: 0, x2: 600, y1: 40 * i, y2: 40 * i }));
  }
  // Each vertical segment is the change due to one rating. Touch ages and
  // the eligible pool can also change between consecutive measurements.
  let path = "";
  points.forEach(({ before, after }, i) => {
    path += (i ? " L" : "M") + x(i) + " " + y(before) + " V" + y(after);
  });
  graph.append(svg("path", {
    d: path + " L600 " + y(current),
    stroke: "currentColor",
    "stroke-width": 2.5,
    fill: "none",
  }));
  axis.append(timeTicks(start, now, period));
  const readout = node("div", undefined, "chart-readout");
  const label = node("span"), value = node("strong");
  readout.append(label, value);
  inspectChart(frame, {
    label: "Total variance, " + periods[period],
    end,
    delta: 1,
    x,
    position(fraction) {
      // Snap to the closest rating, even in a dense session.
      let a = 0, b = end;
      while (a < b) {
        const mid = Math.floor((a + b) / 2);
        if (fraction * 600 > (x(mid) + x(mid + 1)) / 2) a = mid + 1;
        else b = mid;
      }
      return a;
    },
    readout(i) {
      const point = points[i];
      label.textContent = point
        ? timeLabel.format(point.at) + " · " + point.field
        : "Since first rating";
      const before = point?.before ?? points[0].before;
      value.textContent = before.toFixed(1) + " → " + (point?.after ?? current).toFixed(1);
      return label.textContent + ", " + value.textContent;
    },
  });
  body.replaceChildren(plot, readout);
}

export function varianceChart() {
  let period: Period = "today";
  const format = new Intl.NumberFormat("en-GB", {
    useGrouping: false,
    minimumFractionDigits: 1,
    maximumFractionDigits: 10,
  });
  return (comparisons: Comparison[], totals: TournamentTotals, now: number, fields: string[]) => {
    const { variance: current, threshold } = totals;
    const { ranges, rangeButtons } = rangeControls("Total variance");
    const target = node("div", "Badge clears at " + format.format(threshold) + " or below", "sub");
    const { panel, heading, body } = chartPanel("variance", target, ranges);
    const name = node("div"), total = node("div"), delta = node("span");
    const caption = fields.length === 1 ? fields[0] + " tournaments" : "All tournaments";
    name.append(node("h2", "Total variance"), node("span", caption));
    total.append(node("strong", current.toFixed(1)), delta);
    heading.append(name, total);
    function select(range: Period) {
      period = range;
      for (const { key, button } of rangeButtons) {
        button.setAttribute("aria-pressed", String(key === period));
      }
      const points = varianceHistory(comparisons, now, period, fields);
      if (!points.length) {
        delta.textContent = "Now";
        body.replaceChildren(node("p", "No variance recorded for this period yet.", "sub"));
        return;
      }
      const change = current - points[0].before;
      delta.textContent = (change > 0 ? "+" : "") + change.toFixed(1) +
        " · " + points.length + (points.length === 1 ? " rating" : " ratings");
      drawVariance(body, points, current, now, period);
    }
    for (const { key, button } of rangeButtons) button.onclick = () => select(key);
    select(period);
    return panel;
  };
}
