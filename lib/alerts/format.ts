/**
 * Alert payloads (PRD §7.5 alert-payload): Slack Block Kit JSON and an email
 * (subject, HTML, text). Pure; n8n delivers them. When the AI explanation is
 * missing (pending/failed), alerts fall back to the raw metric changes and
 * resource diff (PRD §7.4).
 */
import type { MetricChange } from "@/lib/detect/detect";
import { METRIC_LABEL, formatMetricValue, regressionHeadline } from "@/lib/detect/describe";
import { formatBytes } from "@/lib/metrics/format";
import type { ResourceChange } from "@/lib/resources/diff";
import type { Device, Severity } from "@/lib/supabase/database.types";

export type AlertKind = "regression" | "recovered";

export type AlertExplanation = {
  summary: string;
  likely_cause: string;
  evidence: string[];
  fix: string;
  code_hint?: string;
  confidence: "low" | "medium" | "high";
};

export type AlertData = {
  kind: AlertKind;
  projectName: string;
  page: { label: string; url: string };
  device: Device;
  severity: Severity;
  changes: MetricChange[];
  ai: AlertExplanation | null;
  resourceChanges: ResourceChange[];
  /** Absolute link to the regression page. */
  link: string;
};

export type SlackPayload = { text: string; blocks: Record<string, unknown>[] };
export type EmailPayload = { subject: string; html: string; text: string };

const DEVICE: Record<Device, string> = { mobile: "mobile", desktop: "desktop" };
const SEVERITY: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low" };
const SEVERITY_EMOJI: Record<Severity, string> = {
  high: ":red_circle:",
  medium: ":large_orange_circle:",
  low: ":white_circle:",
};
const MAX_RESOURCES = 3;

/** Slack mrkdwn needs &, < and > escaped (they form links/mentions). */
export function escapeSlack(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** URL inside a Slack <url|label> link: `|`, `<` and `>` would break the syntax. */
export function slackUrl(url: string): string {
  return url.replace(/\|/g, "%7C").replace(/</g, "%3C").replace(/>/g, "%3E");
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function where(d: AlertData) {
  return `${d.page.label} (${DEVICE[d.device]}) on ${d.projectName}`;
}

function metricLine(c: MetricChange): string {
  return `${METRIC_LABEL[c.metric]}: ${formatMetricValue(c.metric, c.before)} → ${formatMetricValue(c.metric, c.after)}`;
}

function resourceLine(r: ResourceChange): string {
  const name = (() => {
    try {
      const u = new URL(r.url);
      return u.pathname.split("/").filter(Boolean).at(-1) ?? u.pathname;
    } catch {
      return r.url;
    }
  })();
  if (r.kind === "added") return `New: ${name} (${formatBytes(r.after)})`;
  if (r.kind === "removed") return `Removed: ${name} (${formatBytes(r.before)})`;
  return `Grew: ${name} (${formatBytes(r.before)} → ${formatBytes(r.after)})`;
}

export function subjectFor(d: AlertData): string {
  return d.kind === "recovered"
    ? `[PerfWatch] Recovered: ${where(d)}`
    : `[PerfWatch] ${SEVERITY[d.severity]} regression: ${where(d)}`;
}

export function headlineFor(d: AlertData): string {
  if (d.kind === "recovered") {
    return `${d.page.label} (${DEVICE[d.device]}) is back to normal. The regression closed automatically.`;
  }
  return d.ai?.summary ?? regressionHeadline(d.changes);
}

// ------------------------------------------------------------------ Slack

export function formatSlack(d: AlertData): SlackPayload {
  const text = `${subjectFor(d).replace("[PerfWatch] ", "")}: ${headlineFor(d)}`;
  const blocks: Record<string, unknown>[] = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text:
          d.kind === "recovered"
            ? `Recovered: ${d.page.label} (${DEVICE[d.device]})`
            : `${SEVERITY[d.severity]} regression: ${d.page.label} (${DEVICE[d.device]})`,
        emoji: true,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `${d.kind === "recovered" ? ":large_green_circle:" : SEVERITY_EMOJI[d.severity]} ${escapeSlack(headlineFor(d))}`,
      },
    },
  ];

  if (d.kind === "regression") {
    blocks.push({
      type: "section",
      fields: d.changes.slice(0, 10).map((c) => ({
        type: "mrkdwn",
        text: `*${escapeSlack(METRIC_LABEL[c.metric])}*\n${escapeSlack(
          `${formatMetricValue(c.metric, c.before)} → ${formatMetricValue(c.metric, c.after)}`,
        )}`,
      })),
    });
    if (d.ai) {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*Likely cause:* ${escapeSlack(d.ai.likely_cause)}\n*Fix:* ${escapeSlack(d.ai.fix)}`,
        },
      });
    } else if (d.resourceChanges.length > 0) {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*What changed on the page:*\n${d.resourceChanges
            .slice(0, MAX_RESOURCES)
            .map((r) => `• ${escapeSlack(resourceLine(r))}`)
            .join("\n")}`,
        },
      });
    }
  }

  blocks.push(
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `${escapeSlack(d.projectName)} · <${slackUrl(d.page.url)}|${escapeSlack(d.page.url)}>${
            d.kind === "regression" && !d.ai ? " · AI explanation unavailable" : ""
          }`,
        },
      ],
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: {
            type: "plain_text",
            text: d.kind === "recovered" ? "View details" : "View regression",
          },
          url: d.link,
          ...(d.kind === "regression" ? { style: "primary" } : {}),
        },
      ],
    },
  );

  return { text, blocks };
}

// ------------------------------------------------------------------ Email

export function formatEmail(d: AlertData): EmailPayload {
  const subject = subjectFor(d);
  const headline = headlineFor(d);
  const lines: string[] = [headline, ""];
  const h: string[] = [];
  const p = (html: string) => h.push(`<p style="margin:0 0 12px">${html}</p>`);

  h.push(
    `<h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(subject.replace("[PerfWatch] ", ""))}</h1>`,
  );
  p(escapeHtml(headline));

  if (d.kind === "regression") {
    lines.push("What got worse:", ...d.changes.map((c) => `- ${metricLine(c)}`), "");
    h.push(
      `<table role="presentation" cellpadding="6" style="border-collapse:collapse;margin:0 0 12px">` +
        `<tr><th align="left">Metric</th><th align="left">Before</th><th align="left">After</th></tr>` +
        d.changes
          .map(
            (c) =>
              `<tr><td>${escapeHtml(METRIC_LABEL[c.metric])}</td><td>${escapeHtml(
                formatMetricValue(c.metric, c.before),
              )}</td><td><strong>${escapeHtml(formatMetricValue(c.metric, c.after))}</strong></td></tr>`,
          )
          .join("") +
        `</table>`,
    );

    if (d.ai) {
      lines.push(`Likely cause: ${d.ai.likely_cause}`, `Fix: ${d.ai.fix}`);
      p(`<strong>Likely cause:</strong> ${escapeHtml(d.ai.likely_cause)}`);
      p(`<strong>Fix:</strong> ${escapeHtml(d.ai.fix)}`);
      if (d.ai.code_hint) {
        lines.push("", d.ai.code_hint);
        h.push(
          `<pre style="background:#f4f4f5;padding:12px;border-radius:6px;white-space:pre-wrap;font-size:12px">${escapeHtml(
            d.ai.code_hint,
          )}</pre>`,
        );
      }
      lines.push("");
    } else {
      lines.push("AI explanation unavailable.");
      p("<em>AI explanation unavailable.</em>");
      if (d.resourceChanges.length > 0) {
        const items = d.resourceChanges.slice(0, MAX_RESOURCES).map(resourceLine);
        lines.push("What changed on the page:", ...items.map((i) => `- ${i}`));
        h.push(
          `<p style="margin:0 0 4px"><strong>What changed on the page:</strong></p><ul>${items
            .map((i) => `<li>${escapeHtml(i)}</li>`)
            .join("")}</ul>`,
        );
      }
      lines.push("");
    }
  }

  lines.push(`Page: ${d.page.url}`, `Details: ${d.link}`);
  p(`Page: <a href="${escapeHtml(d.page.url)}">${escapeHtml(d.page.url)}</a>`);
  p(
    `<a href="${escapeHtml(d.link)}">${d.kind === "recovered" ? "View details" : "View regression"}</a>`,
  );

  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#111;line-height:1.5;max-width:600px">${h.join(
    "",
  )}<p style="color:#666;font-size:12px;margin-top:24px">Sent by PerfWatch for ${escapeHtml(
    d.projectName,
  )}.</p></body></html>`;

  return { subject, html, text: lines.join("\n") };
}
