import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  escapeSlack,
  formatEmail,
  formatSlack,
  subjectFor,
  type AlertData,
} from "@/lib/alerts/format";

const KB = 1024;
const LINK = "https://perfwatch.example.com/projects/p1/regressions/r1";

const base: AlertData = {
  kind: "regression",
  projectName: "Demo Store",
  page: { label: "Homepage", url: "https://example.com/" },
  device: "mobile",
  severity: "high",
  changes: [
    { metric: "perf_score", before: 91, after: 64, delta: -27 },
    { metric: "lcp_ms", before: 1800, after: 4200, delta: 2400 },
  ],
  ai: {
    summary: "Homepage got slower after today's deploy (91 → 64).",
    likely_cause: "banner-diwali.png is 2.4 MB (was 140 KB).",
    evidence: ["LCP 1.8 s → 4.2 s"],
    fix: 'Convert to WebP and add fetchpriority="high".',
    code_hint: '<img src="banner.webp" fetchpriority="high">',
    confidence: "high",
  },
  resourceChanges: [
    {
      kind: "added",
      url: "https://example.com/images/banner-diwali.png",
      type: "image",
      before: null,
      after: 2400 * KB,
      delta: 2400 * KB,
    },
    {
      kind: "removed",
      url: "https://example.com/images/banner.webp",
      type: "image",
      before: 140 * KB,
      after: null,
      delta: -140 * KB,
    },
    {
      kind: "grown",
      url: "https://example.com/app.js",
      type: "script",
      before: 300 * KB,
      after: 380 * KB,
      delta: 80 * KB,
    },
    {
      kind: "added",
      url: "https://example.com/extra.js",
      type: "script",
      before: null,
      after: 10 * KB,
      delta: 10 * KB,
    },
  ],
  link: LINK,
};

describe("escaping", () => {
  it("escapes Slack mrkdwn control characters and HTML", () => {
    expect(escapeSlack("<@U1> & <!channel>")).toBe("&lt;@U1&gt; &amp; &lt;!channel&gt;");
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });
});

describe("subjects", () => {
  it("names severity, page, device and project", () => {
    expect(subjectFor(base)).toBe("[PerfWatch] High regression: Homepage (mobile) on Demo Store");
    expect(subjectFor({ ...base, kind: "recovered" })).toBe(
      "[PerfWatch] Recovered: Homepage (mobile) on Demo Store",
    );
  });
});

describe("formatSlack", () => {
  it("builds Block Kit with header, AI summary, metric fields, cause/fix and a link button", () => {
    const s = formatSlack(base);
    expect(s.text).toContain("High regression: Homepage (mobile) on Demo Store");
    expect(s.blocks.map((b) => b.type)).toEqual([
      "header",
      "section",
      "section",
      "section",
      "context",
      "actions",
    ]);
    const json = JSON.stringify(s.blocks);
    expect(json).toContain("Performance score*\\n91 → 64");
    expect(json).toContain("*Likely cause:* banner-diwali.png is 2.4 MB");
    // AI text with quotes/HTML-ish content is escaped for mrkdwn.
    expect(json).toContain('fetchpriority=\\"high\\"');
    expect(s.blocks.at(-1)).toEqual({
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "View regression" },
          url: LINK,
          style: "primary",
        },
      ],
    });
  });

  it("falls back to raw changes + top 3 resource changes when AI is unavailable", () => {
    const s = formatSlack({ ...base, ai: null });
    const json = JSON.stringify(s.blocks);
    expect(json).toContain("Score dropped from 91 to 64");
    expect(json).toContain("New: banner-diwali.png (2.3 MB)");
    expect(json).toContain("Removed: banner.webp (140 KB)");
    expect(json).toContain("Grew: app.js (300 KB → 380 KB)");
    expect(json).not.toContain("extra.js");
    expect(json).toContain("AI explanation unavailable");
  });

  it("formats a recovered alert without metrics", () => {
    const s = formatSlack({ ...base, kind: "recovered" });
    expect(s.blocks.map((b) => b.type)).toEqual(["header", "section", "context", "actions"]);
    expect(JSON.stringify(s.blocks)).toContain("back to normal");
  });

  it("keeps Slack link syntax intact for odd URLs", () => {
    const s = formatSlack({ ...base, page: { label: "Odd", url: "https://example.com/a|b" } });
    expect(JSON.stringify(s.blocks)).toContain(
      "<https://example.com/a%7Cb|https://example.com/a|b>",
    );
  });

  it("escapes user-controlled text", () => {
    const s = formatSlack({ ...base, projectName: "<!channel> Shop", ai: null });
    expect(JSON.stringify(s.blocks)).not.toContain("<!channel>");
  });
});

describe("formatEmail", () => {
  it("has subject, escaped HTML and a plain-text alternative with the link", () => {
    const e = formatEmail(base);
    expect(e.subject).toBe("[PerfWatch] High regression: Homepage (mobile) on Demo Store");
    expect(e.html).toContain(
      "<td>Largest Contentful Paint</td><td>1.8 s</td><td><strong>4.2 s</strong>",
    );
    expect(e.html).toContain("&lt;img src=&quot;banner.webp&quot;");
    expect(e.html).not.toContain('<img src="banner.webp"');
    expect(e.html).toContain(`href="${LINK}"`);
    expect(e.text).toContain("- Largest Contentful Paint: 1.8 s → 4.2 s");
    expect(e.text).toContain("Fix: Convert to WebP");
    expect(e.text).toContain(`Details: ${LINK}`);
  });

  it("falls back to raw changes when AI is unavailable", () => {
    const e = formatEmail({ ...base, ai: null });
    expect(e.text).toContain("AI explanation unavailable.");
    expect(e.text).toContain("- New: banner-diwali.png (2.3 MB)");
    expect(e.html).toContain("<li>New: banner-diwali.png (2.3 MB)</li>");
    const none = formatEmail({ ...base, ai: null, resourceChanges: [] });
    expect(none.text).not.toContain("What changed on the page");
  });

  it("omits the code block when there's no code hint, and handles recovered", () => {
    const { code_hint: _c, ...noHint } = base.ai!;
    expect(formatEmail({ ...base, ai: noHint }).html).not.toContain("<pre");
    const r = formatEmail({ ...base, kind: "recovered" });
    expect(r.subject).toContain("Recovered");
    expect(r.text).not.toContain("What got worse");
    expect(r.html).toContain("View details");
  });
});
