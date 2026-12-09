"use client";

import { useTheme } from "next-themes";
import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import { CHART_HEIGHT, makeDateFormatter, type TrendChartProps } from "@/lib/charts/chart-utils";
import {
  formatChartValue,
  rateChartValue,
  type ChartMetric,
  type Point,
} from "@/lib/charts/series";
import { RATING_LABEL, type Rating } from "@/lib/metrics/format";

/**
 * Recharts line chart for one metric. Loaded only via TrendChartPanel
 * (next/dynamic), so Recharts never ships on pages without charts.
 */

type ChartColors = {
  series: string;
  grid: string;
  axis: string;
  surface: string;
  bandOpacity: number;
  band: Record<Rating, string>;
  marker: string;
};

/**
 * Recharts writes colours as SVG presentation attributes, where CSS var()
 * doesn't work. Resolve the theme's chart tokens (globals.css) to real values,
 * and recompute when the theme changes.
 */
function useChartColors(): ChartColors {
  const { resolvedTheme } = useTheme();
  return useMemo(() => {
    void resolvedTheme; // dependency: tokens differ per theme
    const cs = getComputedStyle(document.documentElement);
    const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    return {
      series: v("--chart-series", "#2a78d6"),
      grid: v("--chart-grid", "#e5e5e5"),
      axis: v("--chart-axis", "#6b6b6b"),
      surface: v("--background", "#ffffff"),
      bandOpacity: Number.parseFloat(v("--chart-band-opacity", "0.09")),
      band: {
        good: v("--chart-good", "#0ca30c"),
        "needs-improvement": v("--chart-warning", "#fab219"),
        poor: v("--chart-critical", "#d03b3b"),
      },
      marker: v("--chart-critical", "#d03b3b"),
    };
  }, [resolvedTheme]);
}

function ChartTooltip({
  active,
  payload,
  metric,
  formatDate,
}: Partial<TooltipContentProps<number, string>> & {
  metric: ChartMetric;
  formatDate: (t: number) => string;
}) {
  const p = payload?.[0]?.payload as Point | undefined;
  if (!active || !p) return null;
  const rating = rateChartValue(metric, p.value);
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
      <p className="text-xs text-muted-foreground">{formatDate(p.t)}</p>
      <p className="font-medium tabular-nums">
        {formatChartValue(metric, p.value)}
        {rating && (
          <span className="ml-1 text-xs text-muted-foreground">{RATING_LABEL[rating]}</span>
        )}
      </p>
    </div>
  );
}

export default function TrendChart({ def, points, regressions, yMax, timeZone }: TrendChartProps) {
  const c = useChartColors();
  const day = makeDateFormatter(timeZone);
  const dayTime = makeDateFormatter(timeZone, true);
  const tMin = points[0]?.t ?? 0;
  const tMax = points.at(-1)?.t ?? 1;
  const tick = { fill: c.axis, fontSize: 11 };

  return (
    <LineChart
      responsive
      data={points}
      style={{ width: "100%", height: CHART_HEIGHT }}
      // Right margin holds the band labels; top margin holds regression labels.
      margin={{ top: 20, right: 88, bottom: 0, left: 0 }}
      accessibilityLayer
      title={`${def.label} chart`}
      desc="Use the arrow keys to move between checks. A table view is available."
    >
      {def.bands.map((b) => (
        <ReferenceArea
          key={b.rating}
          y1={b.from}
          y2={b.to ?? yMax}
          fill={c.band[b.rating]}
          fillOpacity={c.bandOpacity}
          strokeOpacity={0}
          ifOverflow="hidden"
          label={{ value: RATING_LABEL[b.rating], position: "right", ...tick }}
        />
      ))}
      <CartesianGrid stroke={c.grid} vertical={false} />
      <XAxis
        dataKey="t"
        type="number"
        scale="time"
        domain={[tMin, tMax]}
        tickFormatter={day}
        tick={tick}
        stroke={c.grid}
        minTickGap={32}
      />
      <YAxis
        domain={[0, yMax]}
        allowDataOverflow
        tickFormatter={(v: number) => formatChartValue(def.key, v)}
        tick={tick}
        stroke={c.grid}
        width={64}
      />
      {regressions.map((r) => (
        <ReferenceLine
          key={r.t}
          x={r.t}
          stroke={c.marker}
          strokeDasharray="4 3"
          strokeWidth={1.5}
          ifOverflow="discard"
          label={{ value: "Regression", position: "top", ...tick }}
        />
      ))}
      <Tooltip
        cursor={{ stroke: c.axis, strokeDasharray: "3 3" }}
        content={<ChartTooltip metric={def.key} formatDate={dayTime} />}
        isAnimationActive={false}
      />
      <Line
        type="linear"
        dataKey="value"
        name={def.label}
        stroke={c.series}
        strokeWidth={2}
        dot={false}
        activeDot={{ r: 4, fill: c.series, stroke: c.surface, strokeWidth: 2 }}
        isAnimationActive={false}
      />
    </LineChart>
  );
}
