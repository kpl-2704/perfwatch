// Shared by the chart panel and the lazily-loaded Recharts chart. Must not
// import recharts, or the library would ship with every page that uses the panel.
import type { MetricDef, Point } from "./series";

export const CHART_HEIGHT = 220;

export type TrendChartProps = {
  def: MetricDef;
  points: Point[];
  regressions: { t: number; severity: string }[];
  yMax: number;
  timeZone: string;
};

export function makeDateFormatter(timeZone: string, withTime = false) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  });
  return (t: number) => f.format(new Date(t));
}
