import { Clock, GitCommitHorizontal, Sparkles, TriangleAlert } from "lucide-react";
import { AIFeedback, CopyButton } from "@/components/regression-controls";
import type { AIExplanation as AIExplanationData } from "@/lib/data/regressions";
import type { AiStatus } from "@/lib/supabase/database.types";

const CONFIDENCE: Record<AIExplanationData["confidence"], string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence: treat as a lead, not a diagnosis",
};

/**
 * AI explanation (PRD §9): cause, evidence, fix, copyable code hint,
 * confidence, suspect commit and 👍/👎 feedback. When AI is pending or failed,
 * says so; the page still shows the raw changes and resource diff.
 */
export function AIExplanation({
  status,
  ai,
  regressionId,
  feedback,
  githubRepo,
}: {
  status: AiStatus;
  ai: AIExplanationData | null;
  regressionId: string;
  feedback: "up" | "down" | null;
  githubRepo: string | null;
}) {
  if (status === "pending" || (status === "ok" && !ai)) {
    return (
      <div
        role="status"
        className="flex items-start gap-3 rounded-xl border border-dashed p-4 text-sm"
      >
        <Clock aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <p>
          <strong>AI explanation pending.</strong> The metric changes and resource diff below show
          what changed in the meantime.
        </p>
      </div>
    );
  }
  if (status === "failed" || !ai) {
    return (
      <div role="status" className="flex items-start gap-3 rounded-xl border p-4 text-sm">
        <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <p>
          <strong>AI explanation unavailable.</strong> Use the metric changes and resource diff
          below.
        </p>
      </div>
    );
  }

  const commitUrl =
    ai.suspect_commit && githubRepo
      ? `https://github.com/${githubRepo}/commit/${encodeURIComponent(ai.suspect_commit)}`
      : null;

  return (
    <div className="grid gap-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-2 font-medium">
          <Sparkles aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          {ai.summary}
        </p>
        <span className="text-xs text-muted-foreground">{CONFIDENCE[ai.confidence]}</span>
      </div>
      <dl className="grid gap-3 text-sm">
        <div className="grid gap-1">
          <dt className="font-medium">Likely cause</dt>
          <dd>{ai.likely_cause}</dd>
        </div>
        <div className="grid gap-1">
          <dt className="font-medium">Evidence</dt>
          <dd>
            <ul className="list-disc pl-5">
              {ai.evidence.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </dd>
        </div>
        <div className="grid gap-1">
          <dt className="font-medium">Fix</dt>
          <dd>{ai.fix}</dd>
        </div>
        {ai.code_hint && (
          <div className="grid gap-1">
            <dt className="flex items-center justify-between gap-2 font-medium">
              Code hint
              <CopyButton text={ai.code_hint} />
            </dt>
            <dd>
              <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">
                <code>{ai.code_hint}</code>
              </pre>
            </dd>
          </div>
        )}
        {ai.suspect_commit && (
          <div className="grid gap-1">
            <dt className="font-medium">Suspect commit</dt>
            <dd className="inline-flex items-center gap-2">
              <GitCommitHorizontal aria-hidden className="size-4 text-muted-foreground" />
              {commitUrl ? (
                <a
                  href={commitUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono underline underline-offset-4"
                >
                  {ai.suspect_commit.slice(0, 7)}
                </a>
              ) : (
                <code className="font-mono">{ai.suspect_commit.slice(0, 7)}</code>
              )}
            </dd>
          </div>
        )}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-xs text-muted-foreground">
          Written by AI from the data on this page. It can be wrong; check before acting.
        </p>
        <AIFeedback regressionId={regressionId} initial={feedback} />
      </div>
    </div>
  );
}
