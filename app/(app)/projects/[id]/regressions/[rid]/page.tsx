import { GitCommitHorizontal } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AIExplanation } from "@/components/ai-explanation";
import { BeforeAfterTable } from "@/components/before-after-table";
import { PageHeader } from "@/components/page-header";
import { RegressionActions } from "@/components/regression-controls";
import { ResourceDiff } from "@/components/resource-diff";
import { SeverityBadge, StatusBadge } from "@/components/severity-badge";
import { buttonVariants } from "@/components/ui/button";
import { makeDateFormatter } from "@/lib/charts/chart-utils";
import { getRegression } from "@/lib/data/regressions";
import { regressionHeadline } from "@/lib/detect/describe";

export const metadata: Metadata = { title: "Regression" };

type Props = PageProps<"/projects/[id]/regressions/[rid]">;

export default function RegressionPage(props: Props) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <RegressionDetail params={props.params} />
    </Suspense>
  );
}

const DEVICE_LABEL = { mobile: "Mobile", desktop: "Desktop" } as const;

async function RegressionDetail({ params }: Pick<Props, "params">) {
  const { id, rid } = await params;
  const d = await getRegression(id, rid);
  const { regression: r, project, page } = d;
  const fmt = makeDateFormatter(project.timezone, true);
  // Facts first (always available); the AI's wording lives in its own card.
  const headline = regressionHeadline(d.changes);

  return (
    <div className="grid gap-8">
      <PageHeader
        breadcrumb={
          <>
            <Link href="/projects">Projects</Link>
            {" / "}
            <Link href={`/projects/${project.id}`}>{project.name}</Link>
            {" / "}
            <Link href={`/projects/${project.id}/regressions`}>Regressions</Link>
          </>
        }
        title={`${page.label} · ${DEVICE_LABEL[r.device]}`}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SeverityBadge severity={r.severity} />
            <StatusBadge status={r.status} />
            <span>Detected {fmt(Date.parse(r.created_at))}</span>
            {r.resolved_at && <span>Resolved {fmt(Date.parse(r.resolved_at))}</span>}
          </span>
        }
        actions={
          <>
            {r.status === "open" && <RegressionActions regressionId={r.id} />}
            <Link
              href={`/projects/${project.id}/pages/${page.id}?device=${r.device}`}
              className={buttonVariants({ variant: "outline" })}
            >
              View page trends
            </Link>
          </>
        }
      />

      <p className="max-w-prose text-lg">{headline}</p>

      <section aria-labelledby="ai-heading" className="grid gap-3">
        <h2 id="ai-heading" className="text-lg font-semibold">
          What happened
        </h2>
        <AIExplanation
          status={r.ai_status}
          ai={d.ai}
          regressionId={r.id}
          feedback={r.ai_feedback}
          githubRepo={project.github_repo}
        />
        {d.deploy && (
          <p className="inline-flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <GitCommitHorizontal aria-hidden className="size-4" />
            Deploy {fmt(Date.parse(d.deploy.deployed_at))}
            {d.deploy.commit_sha && (
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
                {d.deploy.commit_sha.slice(0, 7)}
              </code>
            )}
            {d.deploy.commit_message && <span>&ldquo;{d.deploy.commit_message}&rdquo;</span>}
            {d.ai?.suspect_commit &&
              d.deploy.commit_sha?.startsWith(d.ai.suspect_commit.slice(0, 7)) && (
                <span className="font-medium text-foreground">Likely cause</span>
              )}
          </p>
        )}
      </section>

      <section aria-labelledby="metrics-heading" className="grid gap-3">
        <h2 id="metrics-heading" className="text-lg font-semibold">
          Before and after
        </h2>
        <BeforeAfterTable baseline={d.baseline} changes={d.changes} />
        <p className="text-xs text-muted-foreground">
          Before is the median of recent scheduled checks; after is the median of the check and two
          confirmation runs.
        </p>
      </section>

      <section aria-labelledby="resources-heading" className="grid gap-3">
        <h2 id="resources-heading" className="text-lg font-semibold">
          What changed on the page
        </h2>
        <ResourceDiff changes={d.resourceDiff} hasBaseline={d.hasBaselineResources} />
      </section>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="grid gap-8" aria-busy="true">
      <span className="sr-only">Loading regression…</span>
      <div className="grid gap-2" aria-hidden>
        <div className="h-4 w-64 animate-pulse rounded bg-muted" />
        <div className="h-8 w-80 animate-pulse rounded bg-muted" />
      </div>
      <div className="h-32 animate-pulse rounded-xl bg-muted" aria-hidden />
      <div className="h-64 animate-pulse rounded-xl bg-muted" aria-hidden />
    </div>
  );
}
