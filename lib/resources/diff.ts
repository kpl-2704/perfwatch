/**
 * Resource diff between a baseline run and the regressed run (PRD §7.4):
 * new resources, removed resources, and resources grown by >= 50 KB, sorted
 * by size change, capped (15 for the AI input). Pure.
 */

export type Resource = { url: string; type: string; bytes: number };

export type ResourceChange =
  | { kind: "added"; url: string; type: string; before: null; after: number; delta: number }
  | { kind: "removed"; url: string; type: string; before: number; after: null; delta: number }
  | { kind: "grown"; url: string; type: string; before: number; after: number; delta: number };

export const GROWN_MIN_BYTES = 50 * 1024;
export const AI_DIFF_CAP = 15;

/** Same resource across runs: ignore query strings (cache-busting hashes, tracking). */
function key(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

function byKey(list: Resource[]): Map<string, Resource> {
  const m = new Map<string, Resource>();
  for (const r of list) {
    const k = key(r.url);
    const prev = m.get(k);
    m.set(k, prev ? { ...prev, bytes: prev.bytes + r.bytes } : { ...r });
  }
  return m;
}

export function diffResources(
  before: Resource[],
  after: Resource[],
  cap: number = AI_DIFF_CAP,
): ResourceChange[] {
  const b = byKey(before);
  const a = byKey(after);
  const out: ResourceChange[] = [];

  for (const [k, r] of a) {
    const prev = b.get(k);
    if (!prev) {
      out.push({
        kind: "added",
        url: r.url,
        type: r.type,
        before: null,
        after: r.bytes,
        delta: r.bytes,
      });
    } else if (r.bytes - prev.bytes >= GROWN_MIN_BYTES) {
      out.push({
        kind: "grown",
        url: r.url,
        type: r.type,
        before: prev.bytes,
        after: r.bytes,
        delta: r.bytes - prev.bytes,
      });
    }
  }
  for (const [k, r] of b) {
    if (!a.has(k)) {
      out.push({
        kind: "removed",
        url: r.url,
        type: r.type,
        before: r.bytes,
        after: null,
        delta: -r.bytes,
      });
    }
  }

  return out
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || x.url.localeCompare(y.url))
    .slice(0, cap);
}
