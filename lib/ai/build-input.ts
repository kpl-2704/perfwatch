/**
 * Builds the AI input for one regression (PRD §7.4). Pure. Kept well under
 * ~4,000 tokens: only crossed metrics, a resource diff capped at 15 entries,
 * the top 5 failing audits and (v1.1) commits with changed file names only.
 */
import type { MetricChange } from "@/lib/detect/detect";
import { METRIC_LABEL, formatMetricValue } from "@/lib/detect/describe";
import { AI_DIFF_CAP, diffResources, type Resource } from "@/lib/resources/diff";

export type FailingAudit = { id: string; title: string; savings_ms: number };
export type Commit = { sha: string; message: string; author: string | null; files: string[] };

export type AIInput = {
  page: { url: string; label: string | null; device: "mobile" | "desktop" };
  metrics: { metric: string; label: string; before: string; after: string }[];
  resource_changes: {
    change: "added" | "removed" | "grown";
    url: string;
    type: string;
    before_kb: number | null;
    after_kb: number | null;
  }[];
  failing_audits: { title: string; savings_ms: number }[];
  commits: Commit[];
};

const MAX_URL = 140;
const MAX_TEXT = 160;
const MAX_COMMITS = 10;
const MAX_FILES = 10;
const MAX_FILE_PATH = 80;
/** Rough budget check: ~4 characters per token. */
export const MAX_INPUT_CHARS = 4000 * 4;

function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const kb = (b: number | null) => (b === null ? null : Math.round(b / 1024));

export function buildAIInput(args: {
  page: { url: string; label: string | null };
  device: "mobile" | "desktop";
  changes: MetricChange[];
  beforeResources: Resource[];
  afterResources: Resource[];
  failingAudits: FailingAudit[] | null;
  commits?: Commit[];
}): AIInput {
  return {
    page: { url: clip(args.page.url, MAX_URL), label: args.page.label, device: args.device },
    metrics: args.changes.map((c) => ({
      metric: c.metric,
      label: METRIC_LABEL[c.metric],
      before: formatMetricValue(c.metric, c.before),
      after: formatMetricValue(c.metric, c.after),
    })),
    resource_changes: diffResources(args.beforeResources, args.afterResources, AI_DIFF_CAP).map(
      (r) => ({
        change: r.kind,
        url: clip(r.url, MAX_URL),
        type: r.type,
        before_kb: kb(r.before),
        after_kb: kb(r.after),
      }),
    ),
    failing_audits: (args.failingAudits ?? [])
      .slice(0, 5)
      .map((a) => ({ title: clip(a.title, MAX_TEXT), savings_ms: a.savings_ms })),
    commits: (args.commits ?? []).slice(0, MAX_COMMITS).map((c) => ({
      sha: c.sha.slice(0, 12),
      message: clip(c.message.split("\n")[0] ?? "", MAX_TEXT),
      author: c.author,
      files: c.files.slice(0, MAX_FILES).map((f) => clip(f, MAX_FILE_PATH)),
    })),
  };
}

/** The user turn sent to the model. */
export function renderAIInput(input: AIInput): string {
  const text = JSON.stringify(input);
  return `Explain this performance regression. Data:\n${text}`;
}
