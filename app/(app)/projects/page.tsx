import { Globe, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RatingBadge } from "@/components/rating-badge";
import { buttonVariants } from "@/components/ui/button";
import { listProjectCards } from "@/lib/data/projects";
import { formatRelative, formatScore, rate } from "@/lib/metrics/format";

export const metadata: Metadata = { title: "Projects" };

// Pattern for every (app) page (Cache Components): the page itself stays
// static so it lands in the instant shell; anything that reads the session or
// queries Supabase lives in a child behind its own <Suspense>. Layout-level
// boundaries don't cover client navigations between pages.
export default function ProjectsPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Projects"
        actions={
          <Link href="/projects/new" className={buttonVariants()}>
            <Plus aria-hidden />
            Add site
          </Link>
        }
      />
      <Suspense fallback={<ProjectGridSkeleton />}>
        <ProjectGrid />
      </Suspense>
    </div>
  );
}

async function ProjectGrid() {
  let projects;
  try {
    projects = await listProjectCards();
  } catch {
    return (
      <p role="alert" className="text-sm text-destructive">
        Couldn&apos;t load your projects. Refresh the page to try again.
      </p>
    );
  }

  if (projects.length === 0) {
    return (
      <EmptyState
        icon={<Globe />}
        title="No sites yet"
        description="Add a site and PerfWatch will check its pages every day and after every deploy."
        action={
          <Link href="/projects/new" className={buttonVariants()}>
            Add your first site
          </Link>
        }
      />
    );
  }

  const now = new Date();
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((p) => {
        const { worstScore, lastCheckAt, openRegressions } = p.summary;
        return (
          <li key={p.id}>
            <Link
              href={`/projects/${p.id}`}
              className="flex h-full flex-col gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <div className="grid gap-0.5">
                <span className="font-semibold">{p.name}</span>
                <span className="truncate text-sm text-muted-foreground">{p.site_url}</span>
              </div>
              <dl className="mt-auto grid grid-cols-3 gap-2 text-sm">
                <div className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">Worst score</dt>
                  <dd>
                    <RatingBadge
                      rating={rate("perf_score", worstScore)}
                      value={formatScore(worstScore)}
                      hideLabel
                    />
                  </dd>
                </div>
                <div className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">Open regressions</dt>
                  <dd
                    className={
                      openRegressions > 0
                        ? "font-medium text-red-700 dark:text-red-400"
                        : "text-muted-foreground"
                    }
                  >
                    {openRegressions}
                  </dd>
                </div>
                <div className="grid gap-0.5">
                  <dt className="text-xs text-muted-foreground">Last check</dt>
                  <dd className="text-muted-foreground">
                    {lastCheckAt ? (
                      <time dateTime={lastCheckAt}>{formatRelative(lastCheckAt, now)}</time>
                    ) : (
                      "Never"
                    )}
                  </dd>
                </div>
              </dl>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function ProjectGridSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      <span className="sr-only">Loading projects…</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-36 animate-pulse rounded-xl bg-muted" aria-hidden />
      ))}
    </div>
  );
}
