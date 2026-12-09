import type { z } from "zod";

/** Result shape for server actions that back React Hook Form forms. */
export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error?: string; fieldErrors?: Record<string, string> };

/** Flattens Zod issues to RHF-style dotted paths ("pages.0.url" → message). First issue wins. */
export function fieldErrorsFrom(issues: z.core.$ZodIssue[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".") || "root";
    out[key] ??= issue.message;
  }
  return out;
}
