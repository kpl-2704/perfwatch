"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatChartValue, rateChartValue, type MetricDef, type Point } from "@/lib/charts/series";
import { RATING_LABEL } from "@/lib/metrics/format";
import { CHART_HEIGHT, makeDateFormatter, type TrendChartProps } from "@/lib/charts/chart-utils";

// Recharts loads only on pages that render a chart (PRD §10), after hydration.
const TrendChart = dynamic(() => import("./trend-chart"), {
  ssr: false,
  loading: () => (
    <div
      className="animate-pulse rounded-lg bg-muted"
      style={{ height: CHART_HEIGHT }}
      aria-hidden
    />
  ),
});

/**
 * One metric: title, plain-English summary (always visible) and a
 * "View as table" toggle that swaps the chart for an accessible table.
 */
export function TrendChartPanel({ summary, ...chart }: TrendChartProps & { summary: string }) {
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  const { def, points } = chart;

  // Mount the chart only when it's about to scroll into view: five Recharts
  // charts rendering at once is the page's main source of blocking time.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [nearView, setNearView] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || nearView) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearView(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [nearView]);

  const placeholder = (
    <div
      className="animate-pulse rounded-lg bg-muted"
      style={{ height: CHART_HEIGHT }}
      aria-hidden
    />
  );

  return (
    <figure className="grid gap-3 rounded-xl border p-4" aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <h3 id={`${id}-title`} className="font-semibold">
            {def.label}
          </h3>
          <figcaption className="max-w-prose text-sm text-muted-foreground">{summary}</figcaption>
        </div>
        {points.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={asTable}
            aria-controls={`${id}-body`}
            onClick={() => setAsTable((v) => !v)}
          >
            {asTable ? "View as chart" : "View as table"}
          </Button>
        )}
      </div>
      <div id={`${id}-body`} ref={bodyRef}>
        {points.length === 0 ? null : asTable ? (
          <SeriesTable def={def} points={points} timeZone={chart.timeZone} />
        ) : nearView ? (
          // Recharts' accessibility layer makes the chart focusable with arrow-key
          // navigation of points; the summary above and the table view carry the
          // full text equivalent.
          <TrendChart {...chart} />
        ) : (
          placeholder
        )}
      </div>
    </figure>
  );
}

function SeriesTable({
  def,
  points,
  timeZone,
}: {
  def: MetricDef;
  points: Point[];
  timeZone: string;
}) {
  const fmt = makeDateFormatter(timeZone, true);
  return (
    <div className="max-h-72 overflow-y-auto rounded-lg border">
      <table className="w-full text-sm">
        <caption className="sr-only">{def.label} by check, newest first</caption>
        <thead className="sticky top-0 bg-background">
          <tr className="border-b text-left">
            <th scope="col" className="px-3 py-2 font-medium">
              Checked
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {def.short}
            </th>
            {def.bands.length > 0 && (
              <th scope="col" className="px-3 py-2 font-medium">
                Rating
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((p) => {
            const rating = rateChartValue(def.key, p.value);
            return (
              <tr key={p.t} className="border-b last:border-0">
                <td className="px-3 py-1.5">{fmt(p.t)}</td>
                <td className="px-3 py-1.5 tabular-nums">{formatChartValue(def.key, p.value)}</td>
                {def.bands.length > 0 && (
                  <td className="px-3 py-1.5">{rating ? RATING_LABEL[rating] : "–"}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
