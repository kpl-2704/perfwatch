import "server-only";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * SSRF protection for every server-side fetch of a user-supplied URL (PRD §7.7).
 *
 * - Only http(s), no credentials in the URL.
 * - Every address the hostname resolves to is checked against private,
 *   loopback, link-local, metadata and other non-public ranges (IPv4 + IPv6).
 * - The check runs inside the socket's DNS lookup, so the address that is
 *   validated is the address that is connected to (no DNS-rebinding gap).
 * - Redirects are followed manually and each hop is re-validated.
 * - 5 s total timeout, 2 MB max response body.
 */

export class UrlGuardError extends Error {
  constructor(
    message: string,
    readonly code:
      | "invalid_url"
      | "protocol"
      | "credentials"
      | "blocked_address"
      | "dns"
      | "origin"
      | "timeout"
      | "too_large"
      | "too_many_redirects"
      | "http",
  ) {
    super(message);
    this.name = "UrlGuardError";
  }
}

// ------------------------------------------------------------------ address checks

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["100::", 64], // discard-only
  ["2001::", 23], // IETF protocol assignments (incl. Teredo/ORCHID)
  ["2001:db8::", 32], // documentation
  ["fc00::", 7], // unique local (incl. AWS IMDS fd00:ec2::254)
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** Extracts an embedded IPv4 from IPv4-mapped/compatible, NAT64 or 6to4 IPv6. */
function embeddedIPv4(ipv6: string): string | null {
  const lower = ipv6.toLowerCase();
  // Dotted form: ::ffff:1.2.3.4, ::1.2.3.4, 64:ff9b::1.2.3.4
  const dotted = lower.match(/^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return dotted[1]!;

  const groups = expandIPv6(lower);
  if (!groups) return null;
  const toV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const zeros = (n: number) => groups.slice(0, n).every((g) => g === 0);
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (deprecated compatible)
  if (zeros(5) && (groups[5] === 0xffff || groups[5] === 0)) {
    if (groups[5] === 0 && groups[6] === 0) return null; // :: or ::1, handled by list
    return toV4(groups[6]!, groups[7]!);
  }
  // NAT64 64:ff9b::/96
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
    return toV4(groups[6]!, groups[7]!);
  }
  // 6to4 2002:AABB:CCDD::/16
  if (groups[0] === 0x2002) return toV4(groups[1]!, groups[2]!);
  return null;
}

function expandIPv6(ip: string): number[] | null {
  const zone = ip.indexOf("%");
  const addr = zone >= 0 ? ip.slice(0, zone) : ip;
  const [head, tail, ...rest] = addr.split("::");
  if (rest.length > 0) return null;
  const parse = (s: string | undefined) => (s ? s.split(":").map((h) => parseInt(h, 16)) : []);
  const h = parse(head);
  const t = parse(tail);
  if (tail === undefined) return h.length === 8 ? h : null;
  const fill = 8 - h.length - t.length;
  if (fill < 0) return null;
  const all = [...h, ...Array<number>(fill).fill(0), ...t];
  return all.some((n) => Number.isNaN(n)) ? null : all;
}

/** True when the IP is not a public unicast address. Non-IP input is blocked. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, "ipv4");
  if (family === 6) {
    const v4 = embeddedIPv4(ip);
    if (v4 !== null) return blocked.check(v4, "ipv4");
    return blocked.check(ip.split("%")[0]!, "ipv6");
  }
  return true;
}

// ------------------------------------------------------------------ URL checks

/** Parses and checks scheme/credentials. Does not resolve DNS. */
export function parsePublicUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UrlGuardError("Not a valid URL", "invalid_url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UrlGuardError("Only http and https URLs are allowed", "protocol");
  }
  if (url.username || url.password) {
    throw new UrlGuardError("URLs with credentials are not allowed", "credentials");
  }
  const host = hostnameOf(url);
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new UrlGuardError("Local addresses are not allowed", "blocked_address");
  }
  if (isIP(host) && isBlockedAddress(host)) {
    throw new UrlGuardError("Private or reserved addresses are not allowed", "blocked_address");
  }
  return url;
}

/** URL.hostname keeps IPv6 brackets; strip them and any trailing dot. */
function hostnameOf(url: URL): string {
  return url.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
}

/** Page URLs must share the project's site origin (scheme + host + port). */
export function isSameOrigin(url: string | URL, siteUrl: string | URL): boolean {
  try {
    return new URL(url).origin === new URL(siteUrl).origin;
  } catch {
    return false;
  }
}

export type Resolver = (hostname: string) => Promise<string[]>;

const systemResolver: Resolver = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) reject(err);
      else resolve(addresses.map((a) => a.address));
    });
  });

/**
 * Resolves the URL's host and throws unless every address is public.
 * Use for validation before saving; fetches use safeFetch(), which re-checks
 * at connect time.
 */
export async function assertPublicUrl(
  input: string,
  resolver: Resolver = systemResolver,
): Promise<URL> {
  const url = parsePublicUrl(input);
  const host = hostnameOf(url);
  if (isIP(host)) return url;
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    throw new UrlGuardError(`Could not resolve ${host}`, "dns");
  }
  if (addresses.length === 0) throw new UrlGuardError(`Could not resolve ${host}`, "dns");
  if (addresses.some(isBlockedAddress)) {
    throw new UrlGuardError(`${host} resolves to a private or reserved address`, "blocked_address");
  }
  return url;
}

// ------------------------------------------------------------------ fetch

export type SafeFetchOptions = {
  /** Total time budget across redirects. Default 5000 ms. */
  timeoutMs?: number;
  /** Max response body size. Default 2 MB. */
  maxBytes?: number;
  maxRedirects?: number;
  /** When set, the initial URL and every redirect target must share this origin. */
  requireOrigin?: string;
  /** Test seam: overrides the address check. Never set in app code. */
  isAllowedAddress?: (ip: string) => boolean;
};

export type SafeFetchResult = {
  url: string;
  status: number;
  contentType: string;
  body: string;
};

const DEFAULTS = { timeoutMs: 5000, maxBytes: 2 * 1024 * 1024, maxRedirects: 3 };

function guardedLookup(isAllowed: (ip: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err, "", 4);
      const list = addresses as LookupAddress[];
      const bad = list.find((a) => !isAllowed(a.address));
      if (list.length === 0 || bad) {
        return callback(
          new UrlGuardError(
            `${hostname} resolves to a private or reserved address`,
            "blocked_address",
          ),
          "",
          4,
        );
      }
      if (options.all) return callback(null, list);
      return callback(null, list[0]!.address, list[0]!.family);
    });
  };
}

/**
 * GET a user-supplied URL safely. Returns the decoded body as text.
 * Throws UrlGuardError on any policy violation, timeout or size overrun.
 */
export async function safeFetch(
  input: string,
  opts: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULTS.timeoutMs;
  const maxBytes = opts.maxBytes ?? DEFAULTS.maxBytes;
  const maxRedirects = opts.maxRedirects ?? DEFAULTS.maxRedirects;
  const isAllowed = opts.isAllowedAddress ?? ((ip: string) => !isBlockedAddress(ip));
  const deadline = Date.now() + timeoutMs;

  let current = input;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const url = opts.isAllowedAddress ? new URL(current) : parsePublicUrl(current);
    if (opts.requireOrigin && !isSameOrigin(url, opts.requireOrigin)) {
      throw new UrlGuardError("URL is not on the project's site", "origin");
    }
    const host = hostnameOf(url);
    if (isIP(host) && !isAllowed(host)) {
      throw new UrlGuardError("Private or reserved addresses are not allowed", "blocked_address");
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new UrlGuardError("Request timed out", "timeout");

    const res = await request(url, remaining, guardedLookup(isAllowed));
    const status = res.statusCode ?? 0;

    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, url).toString();
      continue;
    }

    const body = await readBody(res, maxBytes, deadline);
    return {
      url: url.toString(),
      status,
      contentType: String(res.headers["content-type"] ?? ""),
      body,
    };
  }
  throw new UrlGuardError("Too many redirects", "too_many_redirects");
}

function request(url: URL, timeoutMs: number, lookup: LookupFunction): Promise<IncomingMessage> {
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.get(
      url,
      {
        lookup,
        headers: {
          "user-agent": "PerfWatch/1.0 (+self-hosted performance monitor)",
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        },
        timeout: timeoutMs,
      },
      resolve,
    );
    const timer = setTimeout(() => {
      req.destroy(new UrlGuardError("Request timed out", "timeout"));
    }, timeoutMs);
    req.on("response", () => clearTimeout(timer));
    req.on("timeout", () => req.destroy(new UrlGuardError("Request timed out", "timeout")));
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err instanceof UrlGuardError ? err : new UrlGuardError(err.message, "http"));
    });
  });
}

function readBody(res: IncomingMessage, maxBytes: number, deadline: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(res.headers["content-length"]);
    if (Number.isFinite(declared) && declared > maxBytes) {
      res.destroy();
      return reject(new UrlGuardError("Response is too large", "too_large"));
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(
      () => {
        res.destroy();
        reject(new UrlGuardError("Request timed out", "timeout"));
      },
      Math.max(0, deadline - Date.now()),
    );
    res.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        clearTimeout(timer);
        res.destroy();
        reject(new UrlGuardError("Response is too large", "too_large"));
        return;
      }
      chunks.push(chunk);
    });
    res.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    res.on("error", (err) => {
      clearTimeout(timer);
      reject(err instanceof UrlGuardError ? err : new UrlGuardError(err.message, "http"));
    });
  });
}
