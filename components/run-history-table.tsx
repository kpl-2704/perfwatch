import { RatingBadge } from "@/components/rating-badge";
import { Badge } from "@/components/ui/badge";
import { makeDateFormatter } from "@/lib/charts/chart-utils";
import type { DetailRun } from "@/lib/data/page-detail";
import { formatBytes, formatMetric, rate } from "@/lib/metrics/format";

const TRIGGER_LABEL: Record<DetailRun["trigger"], string> = {
  schedule: "Scheduled",
  deploy: "Deploy",
  manual: "Manual",
  confirm: "Confirmation",
};

/** Newest-first run history (PRD §9). */
export function RunHistoryTable({
  runs,
  timeZone,
  limit = 30,
}: {
  runs: DetailRun[];
  timeZone: string;
  limit?: number;
}) {
  if (runs.length === 0) {
    return <p className="text-sm text-muted-foreground">No checks yet for this device.</p>;
  }
  const fmt = makeDateFormatter(timeZone, true);
  const rows = [...runs].reverse().slice(0, limit);

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="sr-only">
          Most recent {rows.length} checks, newest first, with Google&apos;s ratings.
        </caption>
        <thead>
          <tr className="border-b text-left">
            {["Checked", "Trigger", "Score", "LCP", "CLS", "TBT", "Weight", "Requests"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b last:border-0">
              <td className="px-3 py-2 whitespace-nowrap">
                <time dateTime={r.created_at}>{fmt(Date.parse(r.created_at))}</time>
              </td>
              <td className="px-3 py-2">{TRIGGER_LABEL[r.trigger]}</td>
              {r.status === "failed" ? (
                <td colSpan={6} className="px-3 py-2">
                  <Badge variant="destructive">Failed</Badge>{" "}
                  <span className="text-muted-foreground" title={r.error ?? undefined}>
                    {(r.error ?? "Unknown error").slice(0, 120)}
                  </span>
                </td>
              ) : (
                <>
                  {(["perf_score", "lcp_ms", "cls", "tbt_ms"] as const).map((m) => (
                    <td key={m} className="px-3 py-2 whitespace-nowrap">
                      <RatingBadge rating={rate(m, r[m])} value={formatMetric(m, r[m])} hideLabel />
                    </td>
                  ))}
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                    {formatBytes(r.total_bytes)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{r.request_count ?? "–"}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
