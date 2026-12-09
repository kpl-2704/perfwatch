import { RatingBadge } from "@/components/rating-badge";
import type { MetricChange, MetricKey, MetricValues } from "@/lib/detect/detect";
import { METRICS } from "@/lib/detect/detect";
import { METRIC_LABEL, formatDelta, formatMetricValue } from "@/lib/detect/describe";
import { rate, type RatedMetric } from "@/lib/metrics/format";

const RATED = new Set<MetricKey>(["perf_score", "lcp_ms", "tbt_ms", "cls"]);

function Value({ metric, value }: { metric: MetricKey; value: number | null }) {
  const text = formatMetricValue(metric, value);
  return RATED.has(metric) ? (
    <RatingBadge rating={rate(metric as RatedMetric, value)} value={text} />
  ) : (
    <span className="tabular-nums">{text}</span>
  );
}

/**
 * Baseline vs regressed values. Metrics that crossed a threshold come first
 * and are marked; the rest show the baseline for context.
 */
export function BeforeAfterTable({
  baseline,
  changes,
}: {
  baseline: MetricValues;
  changes: MetricChange[];
}) {
  const crossed = new Map(changes.map((c) => [c.metric, c]));
  const order = [...changes.map((c) => c.metric), ...METRICS.filter((m) => !crossed.has(m))];

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="sr-only">
          Metric values before (baseline median) and after the regression.
        </caption>
        <thead>
          <tr className="border-b text-left">
            <th scope="col" className="px-3 py-2 font-medium">
              Metric
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Before
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              After
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {order.map((m) => {
            const c = crossed.get(m);
            return (
              <tr key={m} className="border-b last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  {METRIC_LABEL[m]}
                  {c && (
                    <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-200">
                      Over threshold
                    </span>
                  )}
                </th>
                <td className="px-3 py-2 whitespace-nowrap">
                  <Value metric={m} value={c ? c.before : baseline[m]} />
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {c ? (
                    <Value metric={m} value={c.after} />
                  ) : (
                    <span className="text-muted-foreground">Within threshold</span>
                  )}
                </td>
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                  {c ? formatDelta(m, c.delta) : "–"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
