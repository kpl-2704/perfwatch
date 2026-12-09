import { CircleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DeviceToggle } from "@/components/device-toggle";
import { MetricCard } from "@/components/metric-card";
import { PageHeader } from "@/components/page-header";
import { ResourceBreakdown } from "@/components/resource-breakdown";
import { RunHistoryTable } from "@/components/run-history-table";
import { TrendChartPanel } from "@/components/trend-chart-panel";
import { makeDateFormatter } from "@/lib/charts/chart-utils";
import {
  CHART_METRICS,
  buildSeries,
  median,
  summarizeSeries,
  yDomainMax,
} from "@/lib/charts/series";
import { CHART_WINDOW_DAYS, getPageDetail } from "@/lib/data/page-detail";
import { formatMetric, rate, type RatedMetric } from "@/lib/metrics/format";

export const metadata: Metadata = { title: "Page" };

type Props = PageProps<"/projects/[id]/pages/[pageId]">;

export default function PageDetailPage(props: Props) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

const CARDS: { key: RatedMetric; label: string }[] = [
  { key: "perf_score", label: "Performance score" },
  { key: "lcp_ms", label: "Largest Contentful Paint" },
  { key: "cls", label: "Cumulative Layout Shift" },
  { key: "tbt_ms", label: "Total Blocking Time" },
  { key: "fcp_ms", label: "First Contentful Paint" },
];

async function Detail({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ id, pageId }, sp] = await Promise.all([params, searchParams]);
  const deviceParam = Array.isArray(sp.device) ? sp.device[0] : sp.device;
  const { project, page, device, runs, regressions, resources } = await getPageDetail(
    id,
    pageId,
    deviceParam,
  );

  const okRuns = runs.filter((r) => r.status === "ok");
  const latest = okRuns.at(-1);
  const open = regressions.filter((r) => r.status === "open");
  const markers = regressions.map((r) => ({ t: Date.parse(r.created_at), severity: r.severity }));
  const tz = project.timezone;
  const fmtDay = makeDateFormatter(tz, true);
  const path = new URL(page.url).pathname;
  const base = `/projects/${project.id}/pages/${page.id}`;

  return (
    <div className="grid gap-8">
      <PageHeader
        breadcrumb={
          <>
            <Link href="/projects">Projects</Link>
            {" / "}
            <Link href={`/projects/${project.id}`}>{project.name}</Link>
          </>
        }
        title={page.label ?? path}
        description={
          <a
            href={page.url}
            target="_blank"
            rel="noreferrer"
            className="underline-offset-4 hover:underline"
          >
            {page.url}
          </a>
        }
        actions={
          <DeviceToggle
            devices={page.devices}
            current={device}
            hrefFor={(d) => `${base}?device=${d}`}
          />
        }
      />

      {open.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-destructive/50 p-4 text-sm"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-destructive" />
          <p>
            <strong>Open regression</strong> ({open[0]!.severity} severity) since{" "}
            {fmtDay(Date.parse(open[0]!.created_at))}.{" "}
            <Link
              href={`/projects/${project.id}/regressions/${open[0]!.id}`}
              className="font-medium underline underline-offset-4"
            >
              See what changed
            </Link>
          </p>
        </div>
      )}

      <section aria-labelledby="latest-heading" className="grid gap-3">
        <h2 id="latest-heading" className="text-lg font-semibold">
          Latest check{" "}
          {latest && (
            <span className="text-sm font-normal text-muted-foreground">
              · {fmtDay(Date.parse(latest.created_at))}
            </span>
          )}
        </h2>
        {latest ? (
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {CARDS.map((c) => {
              const typical = median(
                okRuns.map((r) => r[c.key]).filter((v): v is number => v !== null),
              );
              return (
                <MetricCard
                  key={c.key}
                  label={c.label}
                  value={formatMetric(c.key, latest[c.key])}
                  rating={rate(c.key, latest[c.key])}
                  hint={typical !== null ? `Typical: ${formatMetric(c.key, typical)}` : undefined}
                />
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No successful checks for this device yet. Use Run now on the project page.
          </p>
        )}
      </section>

      <section aria-labelledby="trends-heading" className="grid gap-3">
        <h2 id="trends-heading" className="text-lg font-semibold">
          Trends{" "}
          <span className="text-sm font-normal text-muted-foreground">
            · last {CHART_WINDOW_DAYS} days
          </span>
        </h2>
        <div className="grid gap-4 xl:grid-cols-2">
          {CHART_METRICS.map((def) => {
            const points = buildSeries(okRuns, def.key);
            return (
              <TrendChartPanel
                key={def.key}
                def={def}
                points={points}
                regressions={markers}
                yMax={yDomainMax(def, points)}
                timeZone={tz}
                summary={summarizeSeries(def, points, CHART_WINDOW_DAYS, markers.length)}
              />
            );
          })}
        </div>
      </section>

      <section aria-labelledby="history-heading" className="grid gap-3">
        <h2 id="history-heading" className="text-lg font-semibold">
          Run history
        </h2>
        <RunHistoryTable runs={runs} timeZone={tz} />
      </section>

      <section aria-labelledby="resources-heading" className="grid gap-3">
        <h2 id="resources-heading" className="text-lg font-semibold">
          Resources
        </h2>
        <ResourceBreakdown resources={resources} />
      </section>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="grid gap-8" aria-busy="true">
      <span className="sr-only">Loading page details…</span>
      <div className="grid gap-2" aria-hidden>
        <div className="h-4 w-40 animate-pulse rounded bg-muted" />
        <div className="h-8 w-72 animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2" aria-hidden>
        {[0, 1].map((i) => (
          <div key={i} className="h-80 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    </div>
  );
}
