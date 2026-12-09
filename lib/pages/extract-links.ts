/**
 * Pure helpers for "Suggest pages": pull same-origin page links out of a
 * homepage's HTML. No I/O, so it's safe to unit-test and to run on any input.
 */

const ASSET_EXT =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|json|xml|txt|pdf|zip|gz|mp4|webm|mp3|woff2?|ttf|eot)$/i;

// Paths that are rarely worth monitoring for performance.
const SKIP_PATH =
  /^\/(?:wp-admin|wp-login|admin|login|logout|signin|sign-in|signup|sign-up|register|account|cart|checkout|cdn-cgi|feed)(?:\/|$)/i;

const HREF = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&#x2f;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Normalises a page URL for comparison and storage: no hash, no trailing slash (except root). */
export function normalizePageUrl(url: URL): string {
  const u = new URL(url.toString());
  u.hash = "";
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.toString();
}

export function extractInternalLinks(
  html: string,
  pageUrl: string,
  siteOrigin: string,
  limit = 10,
): string[] {
  const origin = new URL(siteOrigin).origin;
  const home = normalizePageUrl(new URL("/", origin));
  const seen = new Set<string>([home]);
  const out: string[] = [];

  for (const match of html.matchAll(HREF)) {
    if (out.length >= limit) break;
    const raw = decodeEntities((match[1] ?? match[2] ?? match[3] ?? "").trim());
    if (!raw || raw.startsWith("#")) continue;
    if (/^(?:mailto|tel|javascript|data|sms|ftp):/i.test(raw)) continue;

    let url: URL;
    try {
      url = new URL(raw, pageUrl);
    } catch {
      continue;
    }
    if (url.origin !== origin) continue;
    if (ASSET_EXT.test(url.pathname) || SKIP_PATH.test(url.pathname)) continue;

    // Query strings usually mean filters/tracking; monitor the bare page.
    url.search = "";
    const normalized = normalizePageUrl(url);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}
