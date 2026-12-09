/**
 * Gemini explanation of a confirmed regression (PRD §7.4).
 * - The AI only explains; detection already decided the regression exists.
 * - JSON response schema enforced by the API, then validated with Zod.
 * - On API error or invalid output: retry once. On second failure the caller
 *   sets ai_status='failed' and alerts go out with the raw changes.
 */
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { renderAIInput, type AIInput } from "./build-input";

const nullToUndefined = (v: unknown) => (v === null ? undefined : v);

export const aiExplanationSchema = z.object({
  summary: z.string().trim().min(1).max(400),
  likely_cause: z.string().trim().min(1).max(800),
  evidence: z.array(z.string().trim().min(1).max(300)).min(1).max(5),
  fix: z.string().trim().min(1).max(800),
  code_hint: z.preprocess(nullToUndefined, z.string().trim().max(1200).optional()),
  suspect_commit: z.preprocess(nullToUndefined, z.string().trim().max(64).optional()),
  confidence: z.enum(["low", "medium", "high"]),
});
export type AIExplanation = z.infer<typeof aiExplanationSchema>;

/** JSON Schema subset supported by Gemini's responseJsonSchema. */
export const RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "One sentence, plain English." },
    likely_cause: { type: "string" },
    evidence: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: 5,
      description: "1-5 short items, each taken from the input data.",
    },
    fix: { type: "string" },
    code_hint: { type: "string", description: "Optional short code snippet." },
    suspect_commit: {
      type: "string",
      description:
        "Commit sha from the input, only if a changed file or message matches the evidence.",
    },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
  },
  required: ["summary", "likely_cause", "evidence", "fix", "confidence"],
  propertyOrdering: [
    "summary",
    "likely_cause",
    "evidence",
    "fix",
    "code_hint",
    "suspect_commit",
    "confidence",
  ],
} as const;

export const SYSTEM_PROMPT = `You explain web performance regressions to non-experts (founders, marketers, freelancers).
A monitoring tool has already confirmed that the page got slower; do not question whether the regression exists.

Rules:
- Use only the data provided. Never invent files, numbers, commits or causes that are not in the data.
- Name one cause only: the single most likely one.
- If the cause is unclear from the data, say so plainly and set confidence to "low".
- Name a suspect_commit only when a commit's changed file names or message plausibly match the evidence (for example a new image file and a commit that added it). Otherwise leave it out.
- Evidence items must each restate something from the data (a metric change, a resource change or a failing audit).
- Write in plain English. Explain jargon briefly (e.g. "LCP, the time until the main content appears").
- The fix must be concrete and actionable. code_hint is optional and short.
- Never suggest lazy-loading (loading="lazy") an image that is likely the LCP element or above the fold; for those, suggest a smaller or modern format and fetchpriority="high".
- summary is one sentence.`;

export type ExplainOptions = {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  /** Test seam; defaults to global fetch (MSW intercepts it in tests). */
  fetchImpl?: typeof fetch;
  /** Pause before the single retry (helps with transient 429/503). Default 2000 ms. */
  retryDelayMs?: number;
};

export type ExplainResult =
  | { ok: true; ai: AIExplanation; attempts: number }
  | { ok: false; error: string; attempts: number };

export const MAX_ATTEMPTS = 2; // first try + one retry

function parseOutput(text: string | undefined, input: AIInput): AIExplanation {
  if (!text) throw new Error("Empty response");
  const json: unknown = JSON.parse(text);
  const ai = aiExplanationSchema.parse(json);
  // Defensive: drop a suspect commit that isn't one of the input commits.
  if (ai.suspect_commit) {
    const s = ai.suspect_commit.toLowerCase();
    const known = input.commits.some((c) => c.sha.toLowerCase().startsWith(s.slice(0, 7)));
    if (!known || s.length < 7) delete ai.suspect_commit;
  }
  return ai;
}

export async function explainRegression(
  input: AIInput,
  opts: ExplainOptions,
): Promise<ExplainResult> {
  const ai = new GoogleGenAI({
    apiKey: opts.apiKey,
    httpOptions: {
      // The "*-latest" aliases (GEMINI_MODEL default) and responseJsonSchema
      // are served on v1beta; the SDK's default v1 returns 404 for them.
      apiVersion: "v1beta",
      timeout: opts.timeoutMs ?? 30_000,
      // We do our own single retry (PRD); the SDK would otherwise retry up to 5 times.
      retryOptions: { attempts: 1 },
      ...(opts.fetchImpl ? { fetch: opts.fetchImpl } : {}),
    },
  });

  let lastError = "Unknown error";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? 2000));
    }
    try {
      const res = await ai.models.generateContent({
        model: opts.model,
        contents: renderAIInput(input),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseJsonSchema: RESPONSE_JSON_SCHEMA,
          temperature: 0.2,
          maxOutputTokens: 1024,
        },
      });
      return { ok: true, ai: parseOutput(res.text, input), attempts: attempt };
    } catch (err) {
      lastError =
        err instanceof SyntaxError
          ? "Invalid JSON from model"
          : err instanceof z.ZodError
            ? "Response did not match the schema"
            : err instanceof Error
              ? // Never let the key reach logs or the database.
                err.message.replaceAll(opts.apiKey, "[redacted]").slice(0, 300)
              : "Unknown error";
    }
  }
  return { ok: false, error: lastError, attempts: MAX_ATTEMPTS };
}
