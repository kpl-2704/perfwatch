import { FileSearch, Settings, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RatingBadge } from "@/components/rating-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RunNowButton } from "@/components/run-now-button";
import { Sparkline } from "@/components/sparkline";
import { getProjectOverview } from "@/lib/data/projects";
import { formatMetric, formatRelative, rate, type RatedMetric } from "@/lib/metrics/format";
import { latestOkRuns, pageDeviceKey } from "@/lib/projects/summary";

export const metadata: Metadata = { title: "Project" };

export default function ProjectPage(props: PageProps<"/projects/[id]">) {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <Overview params={props.params} />
    </Suspense>
  );
}

const METRICS: {
  key: Extract<RatedMetric, "perf_score" | "lcp_ms" | "cls" | "tbt_ms">;
  label: string;
}[] = [
  { key: "perf_score", label: "Score" },
  { key: "lcp_ms", label: "LCP" },
  { key: "cls", label: "CLS" },
  { key: "tbt_ms", label: "TBT" },
];

const DEVICE_LABEL = { mobile: "Mobile", desktop: "Desktop" } as const;

async function Overview({ params }: { params: PageProps<"/projects/[id]">["params"] }) {
  const { id } = await params;
  const { project, pages, runs, openRegressions } = await getProjectOverview(id);
  const latest = latestOkRuns(runs);
  const lastAny = new Map<string, (typeof runs)[number]>();
  for (const r of runs) {
    const key = pageDeviceKey(r.page_id, r.device);
    const prev = lastAny.get(key);
    if (!prev || r.created_at > prev.created_at) lastAny.set(key, r);
  }
  const openByPair = new Map(openRegressions.map((r) => [pageDeviceKey(r.page_id, r.device), r]));
  const now = new Date();
  // Latest run time per active page/device, so "Run now" knows when it's done.
  const activeLastRunAts = pages
    .filter((p) => p.active)
    .flatMap((p) => p.devices.map((d) => lastAny.get(pageDeviceKey(p.id, d))?.created_at ?? null));

  // 30-day score trend per page/device (runs arrive oldest first).
  const scoreTrend = new Map<string, number[]>();
  for (const r of runs) {
    if (r.status !== "ok" || r.perf_score === null) continue;
    const key = pageDeviceKey(r.page_id, r.device);
    const list = scoreTrend.get(key) ?? [];
    list.push(r.perf_score);
    scoreTrend.set(key, list);
  }

  const rows = pages.flatMap((page) =>
    page.devices.map((device) => {
      const key = pageDeviceKey(page.id, device);
      return {
        page,
        device,
        run: latest.get(key),
        last: lastAny.get(key),
        regression: openByPair.get(key),
        trend: scoreTrend.get(key) ?? [],
      };
    }),
  );

  return (
    <div className="grid gap-6">
      <PageHeader
        breadcrumb={<Link href="/projects">Projects</Link>}
        title={project.name}
        description={
          <>
            <a
              href={project.site_url}
              className="underline-offset-4 hover:underline"
              rel="noreferrer"
              target="_blank"
            >
              {project.site_url}
            </a>
            {" · "}Checks daily at {project.check_time} ({project.timezone.replaceAll("_", " ")})
          </>
        }
        actions={
          <>
            <RunNowButton projectId={project.id} lastRunAts={activeLastRunAts} />
            <Link
              href={`/projects/${project.id}/regressions`}
              className={buttonVariants({ variant: "outline" })}
            >
              <TriangleAlert aria-hidden />
              Regressions
              {openRegressions.length > 0 && (
                <span className="rounded-full bg-red-50 px-1.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-200">
                  {openRegressions.length}
                  <span className="sr-only"> open</span>
                </span>
              )}
            </Link>
            <Link
              href={`/projects/${project.id}/settings`}
              className={buttonVariants({ variant: "outline" })}
            >
              <Settings aria-hidden />
              Settings
            </Link>
          </>
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={<FileSearch />}
          title="No pages yet"
          description="Add pages to this project in Settings."
          action={
            <Link href={`/projects/${project.id}/settings`} className={buttonVariants()}>
              Add pages
            </Link>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableCaption className="sr-only">
              Latest results per page and device, with Google&apos;s good / needs work / poor
              ratings.
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Page</TableHead>
                <TableHead scope="col">Device</TableHead>
                {METRICS.map((m) => (
                  <TableHead key={m.key} scope="col">
                    {m.label}
                  </TableHead>
                ))}
                <TableHead scope="col">Score, 30 days</TableHead>
                <TableHead scope="col">Last check</TableHead>
                <TableHead scope="col">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ page, device, run, last, regression, trend }) => (
                <TableRow
                  key={`${page.id}:${device}`}
                  className={page.active ? undefined : "opacity-60"}
                >
                  <TableCell className="max-w-64">
                    <Link
                      href={`/projects/${project.id}/pages/${page.id}?device=${device}`}
                      className="block truncate font-medium underline-offset-4 hover:underline"
                    >
                      {page.label ?? new URL(page.url).pathname}
                      <span className="sr-only"> ({DEVICE_LABEL[device]}) details</span>
                    </Link>
                    <span className="block truncate text-xs text-muted-foreground">{page.url}</span>
                  </TableCell>
                  <TableCell>{DEVICE_LABEL[device]}</TableCell>
                  {METRICS.map((m) => {
                    const value = run?.[m.key] ?? null;
                    return (
                      <TableCell key={m.key}>
                        <RatingBadge
                          rating={rate(m.key, value)}
                          value={formatMetric(m.key, value)}
                          hideLabel
                        />
                      </TableCell>
                    );
                  })}
                  <TableCell>
                    {/* Decorative; the latest score is in the Score column. */}
                    <Sparkline values={trend} domain={[0, 100]} />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {last ? (
                      <time dateTime={last.created_at}>{formatRelative(last.created_at, now)}</time>
                    ) : (
                      "Never"
                    )}
                    {last?.status === "failed" && (
                      <span className="block text-xs text-destructive">Last run failed</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {!page.active ? (
                      <Badge variant="outline">Paused</Badge>
                    ) : regression ? (
                      <Link
                        href={`/projects/${project.id}/regressions/${regression.id}`}
                        className="rounded-full focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        <Badge variant="destructive">Regression ({regression.severity})</Badge>
                      </Link>
                    ) : run ? (
                      <Badge variant="secondary">OK</Badge>
                    ) : (
                      <Badge variant="outline">No data</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true">
      <span className="sr-only">Loading project…</span>
      <div className="grid gap-2" aria-hidden>
        <div className="h-4 w-20 animate-pulse rounded bg-muted" />
        <div className="h-8 w-64 animate-pulse rounded bg-muted" />
        <div className="h-4 w-80 animate-pulse rounded bg-muted" />
      </div>
      <div className="h-64 animate-pulse rounded-xl bg-muted" aria-hidden />
    </div>
  );
}
