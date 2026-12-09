/**
 * PageSpeed Insights v5 response → the metrics PerfWatch stores (PRD §7.2).
 * Pure function: no I/O. Defensive about missing audits, since Lighthouse
 * omits or errors individual audits on some pages.
 */

export type ResourceType = "script" | "image" | "font" | "stylesheet" | "document" | "other";

export type TopResource = { url: string; type: ResourceType; bytes: number };
export type FailingAudit = { id: string; title: string; savings_ms: number };

export type ExtractedRun = {
  perf_score: number | null;
  lcp_ms: number | null;
  fcp_ms: number | null;
  tbt_ms: number | null;
  si_ms: number | null;
  cls: number | null;
  total_bytes: number | null;
  js_bytes: number | null;
  image_bytes: number | null;
  request_count: number | null;
  failing_audits: FailingAudit[];
  lighthouse_version: string | null;
  top_resources: TopResource[];
};

export type ExtractResult = { ok: true; run: ExtractedRun } | { ok: false; error: string };

// ------------------------------------------------------------------ minimal response types

type Audit = {
  id?: string;
  title?: string;
  score?: number | null;
  scoreDisplayMode?: string;
  numericValue?: number;
  metricSavings?: Partial<Record<"LCP" | "FCP" | "TBT" | "CLS" | "INP", number>>;
  details?: {
    type?: string;
    overallSavingsMs?: number;
    items?: Record<string, unknown>[];
  };
};

type PageSpeedResponse = {
  lighthouseResult?: {
    lighthouseVersion?: string;
    runtimeError?: { code?: string; message?: string };
    categories?: {
      performance?: {
        score?: number | null;
        auditRefs?: { id: string; group?: string }[];
      };
    };
    audits?: Record<string, Audit | undefined>;
  };
};

export const TOP_RESOURCES = 20;
export const TOP_AUDITS = 5;

const PASSING_SCORE = 0.9;
const SKIP_MODES = new Set(["informative", "notApplicable", "manual", "error"]);

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function int(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : Math.round(n);
}

/** Numeric value of a metric audit, unless Lighthouse flagged it as errored. */
function metric(audit: Audit | undefined): number | null {
  if (!audit || audit.scoreDisplayMode === "error") return null;
  return num(audit.numericValue);
}

function mapResourceType(t: unknown): ResourceType {
  switch (String(t ?? "").toLowerCase()) {
    case "script":
      return "script";
    case "image":
      return "image";
    case "font":
      return "font";
    case "stylesheet":
      return "stylesheet";
    case "document":
      return "document";
    default:
      return "other";
  }
}

function savingsMs(audit: Audit): number {
  const overall = num(audit.details?.overallSavingsMs);
  if (overall !== null) return Math.round(overall);
  const s = audit.metricSavings ?? {};
  return Math.round(Math.max(0, num(s.LCP) ?? 0, num(s.FCP) ?? 0, num(s.TBT) ?? 0));
}

function failingAudits(
  audits: Record<string, Audit | undefined>,
  refs: { id: string; group?: string }[] | undefined,
): FailingAudit[] {
  // Prefer the performance category's own audit list (minus the metric audits);
  // fall back to every audit that looks like an opportunity.
  const candidates = refs?.length
    ? refs.filter((r) => r.group !== "metrics").map((r) => r.id)
    : Object.keys(audits).filter((id) => audits[id]?.details?.type === "opportunity");

  const out: FailingAudit[] = [];
  for (const id of new Set(candidates)) {
    const a = audits[id];
    if (!a || a.score === null || a.score === undefined) continue;
    if (a.scoreDisplayMode && SKIP_MODES.has(a.scoreDisplayMode)) continue;
    if (a.score >= PASSING_SCORE) continue;
    out.push({ id, title: a.title ?? id, savings_ms: savingsMs(a) });
  }
  return out
    .sort((x, y) => y.savings_ms - x.savings_ms || x.id.localeCompare(y.id))
    .slice(0, TOP_AUDITS);
}

function summaryBytes(audits: Record<string, Audit | undefined>, type: string): number | null {
  const items = audits["resource-summary"]?.details?.items;
  const row = items?.find((i) => i.resourceType === type);
  return row ? int(row.transferSize) : null;
}

function topResources(audits: Record<string, Audit | undefined>): TopResource[] {
  const items = audits["network-requests"]?.details?.items ?? [];
  const byUrl = new Map<string, TopResource>();
  for (const item of items) {
    const url = typeof item.url === "string" ? item.url : null;
    const bytes = int(item.transferSize);
    if (!url || !/^https?:/i.test(url) || bytes === null || bytes <= 0) continue;
    const prev = byUrl.get(url);
    if (prev) prev.bytes += bytes;
    else byUrl.set(url, { url, type: mapResourceType(item.resourceType), bytes });
  }
  return [...byUrl.values()].sort((a, b) => b.bytes - a.bytes).slice(0, TOP_RESOURCES);
}

export function extractPageSpeed(json: unknown): ExtractResult {
  const lr = (json as PageSpeedResponse | null)?.lighthouseResult;
  if (!lr) return { ok: false, error: "PageSpeed response has no lighthouseResult" };

  if (lr.runtimeError?.code) {
    const msg = lr.runtimeError.message ?? "";
    return { ok: false, error: `${lr.runtimeError.code}${msg ? `: ${msg}` : ""}` };
  }

  const score = num(lr.categories?.performance?.score);
  if (score === null) return { ok: false, error: "PageSpeed returned no performance score" };

  const audits = lr.audits ?? {};
  const requestCount = audits["resource-summary"]?.details?.items?.find(
    (i) => i.resourceType === "total",
  )?.requestCount;
  const networkItems = audits["network-requests"]?.details?.items;

  const cls = metric(audits["cumulative-layout-shift"]);
  return {
    ok: true,
    run: {
      perf_score: Math.round(score * 100),
      lcp_ms: int(metric(audits["largest-contentful-paint"])),
      fcp_ms: int(metric(audits["first-contentful-paint"])),
      tbt_ms: int(metric(audits["total-blocking-time"])),
      si_ms: int(metric(audits["speed-index"])),
      // numeric(5,3) column
      cls: cls === null ? null : Math.round(cls * 1000) / 1000,
      total_bytes: int(metric(audits["total-byte-weight"])) ?? summaryBytes(audits, "total"),
      js_bytes: summaryBytes(audits, "script"),
      image_bytes: summaryBytes(audits, "image"),
      request_count: int(requestCount) ?? (networkItems ? networkItems.length : null),
      failing_audits: failingAudits(audits, lr.categories?.performance?.auditRefs),
      lighthouse_version: lr.lighthouseVersion ?? null,
      top_resources: topResources(audits),
    },
  };
}
