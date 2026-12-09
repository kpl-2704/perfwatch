/**
 * Sanitises the post-login `next` redirect target to prevent open redirects.
 * Only same-site absolute paths are allowed ("/projects/123"), never
 * protocol-relative ("//evil.com") or backslash tricks ("/\\evil.com").
 */
export const DEFAULT_AFTER_LOGIN = "/projects";

export function safeNextPath(next: string | null | undefined): string {
  if (!next) return DEFAULT_AFTER_LOGIN;
  if (!next.startsWith("/")) return DEFAULT_AFTER_LOGIN;
  if (next.startsWith("//") || next.startsWith("/\\")) return DEFAULT_AFTER_LOGIN;
  // Reject control characters, which some browsers strip before parsing.
  if (/[\u0000-\u001f\u007f]/.test(next)) return DEFAULT_AFTER_LOGIN;
  try {
    const url = new URL(next, "http://localhost");
    if (url.origin !== "http://localhost") return DEFAULT_AFTER_LOGIN;
    return url.pathname + url.search + url.hash;
  } catch {
    return DEFAULT_AFTER_LOGIN;
  }
}

/** Paths that require a signed-in user (the `(app)` route group). */
export function isProtectedPath(pathname: string): boolean {
  return pathname === "/projects" || pathname.startsWith("/projects/");
}
