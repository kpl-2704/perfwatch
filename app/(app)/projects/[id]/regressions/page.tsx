import { CircleCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState } from "@/components/empty-state";
import { selectClassName } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { STATUS_LABEL, SeverityBadge, StatusBadge } from "@/components/severity-badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { makeDateFormatter } from "@/lib/charts/chart-utils";
import { regressionHeadline } from "@/lib/detect/describe";
import { listRegressions, regressionFiltersSchema } from "@/lib/data/regressions";

export const metadata: Metadata = { title: "Regressions" };

type Props = PageProps<"/projects/[id]/regressions">;

export default function RegressionsPage(props: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <RegressionList params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

const DEVICE_LABEL = { mobile: "Mobile", desktop: "Desktop" } as const;

async function RegressionList({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const filters = regressionFiltersSchema.parse({
    status: first(sp.status) ?? "all",
    severity: first(sp.severity) ?? "all",
    page: first(sp.page) ?? "all",
  });
  const { project, pages, items } = await listRegressions(id, filters);
  const fmt = makeDateFormatter(project.timezone, true);
  const filtered = filters.status !== "all" || filters.severity !== "all" || filters.page !== "all";

  return (
    <div className="grid gap-6">
      <PageHeader
        breadcrumb={
          <>
            <Link href="/projects">Projects</Link>
            {" / "}
            <Link href={`/projects/${project.id}`}>{project.name}</Link>
          </>
        }
        title="Regressions"
        description="Confirmed slowdowns. Each one was re-checked twice before it was recorded."
      />

      {/* Plain GET form: filters work without JavaScript and are shareable as URLs. */}
      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-xl border p-3"
        aria-label="Filter regressions"
      >
        <div className="grid gap-1.5">
          <Label htmlFor="f-status">Status</Label>
          <select
            id="f-status"
            name="status"
            defaultValue={filters.status}
            className={selectClassName}
          >
            <option value="all">All statuses</option>
            {(["open", "fixed", "auto_resolved", "ignored"] as const).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="f-severity">Severity</Label>
          <select
            id="f-severity"
            name="severity"
            defaultValue={filters.severity}
            className={selectClassName}
          >
            <option value="all">All severities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div className="grid min-w-48 gap-1.5">
          <Label htmlFor="f-page">Page</Label>
          <select id="f-page" name="page" defaultValue={filters.page} className={selectClassName}>
            <option value="all">All pages</option>
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label ?? new URL(p.url).pathname}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline">
          Apply
        </Button>
        {filtered && (
          <Link
            href={`/projects/${project.id}/regressions`}
            className="text-sm underline-offset-4 hover:underline"
          >
            Clear filters
          </Link>
        )}
      </form>

      {items.length === 0 ? (
        <EmptyState
          icon={<CircleCheck />}
          title={filtered ? "No regressions match these filters" : "No regressions yet"}
          description={
            filtered
              ? "Try a different status, severity or page."
              : "When a check is confirmed to be slower than the page's usual performance, it shows up here."
          }
        />
      ) : (
        <ul className="grid gap-3">
          {items.map((r) => (
            <li key={r.id}>
              <Link
                href={`/projects/${project.id}/regressions/${r.id}`}
                className="grid gap-2 rounded-xl border p-4 transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <SeverityBadge severity={r.severity} />
                  <span className="font-medium">
                    {r.page_label} · {DEVICE_LABEL[r.device]}
                  </span>
                  <span className="ml-auto flex items-center gap-3 text-sm text-muted-foreground">
                    <StatusBadge status={r.status} />
                    <time dateTime={r.created_at}>{fmt(Date.parse(r.created_at))}</time>
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">{regressionHeadline(r.changes)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true">
      <span className="sr-only">Loading regressions…</span>
      <div className="h-8 w-56 animate-pulse rounded bg-muted" aria-hidden />
      <div className="h-16 animate-pulse rounded-xl bg-muted" aria-hidden />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" aria-hidden />
      ))}
    </div>
  );
}
