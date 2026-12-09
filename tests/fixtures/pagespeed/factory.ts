/**
 * Builds PageSpeed v5 responses from the recorded normal fixture with chosen
 * metric values, for detection tests and the regression simulator. The shape
 * matches what extract.ts reads.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PageSpeedResult } from "../../../lib/pagespeed/client";

export type FixtureMetrics = {
  score: number; // 0–100
  lcp: number; // ms
  fcp?: number;
  tbt: number;
  si?: number;
  cls: number;
  totalKb: number;
  jsKb: number;
  imageKb?: number;
  version?: string;
  /** Extra resources to add on top of the fixture's network requests. */
  extraResources?: { url: string; resourceType: string; kb: number }[];
};

export const NORMAL: FixtureMetrics = {
  score: 91,
  lcp: 1800,
  tbt: 120,
  cls: 0.03,
  totalKb: 974,
  jsKb: 310,
};

/** The regression from the PRD's example alert: a 2.4 MB banner image. */
export const REGRESSED: FixtureMetrics = {
  score: 64,
  lcp: 4200,
  tbt: 130,
  cls: 0.03,
  totalKb: 3234,
  jsKb: 310,
  imageKb: 2680,
  extraResources: [
    { url: "https://example.com/images/banner-diwali.png", resourceType: "Image", kb: 2400 },
  ],
};

type Json = Record<string, unknown>;
type Audit = { numericValue?: number; details?: { items?: Json[] } };

const base = JSON.parse(readFileSync(join(__dirname, "normal-mobile.json"), "utf8")) as {
  lighthouseResult: Json & { audits: Record<string, Audit>; categories: Json };
};

export function pageSpeedJson(m: FixtureMetrics): unknown {
  const json = structuredClone(base);
  const lr = json.lighthouseResult;
  const a = lr.audits;
  lr.lighthouseVersion = m.version ?? "13.6.0";
  (lr.categories as { performance: { score: number } }).performance.score = m.score / 100;
  a["largest-contentful-paint"]!.numericValue = m.lcp;
  a["first-contentful-paint"]!.numericValue = m.fcp ?? Math.min(m.lcp, 1100);
  a["total-blocking-time"]!.numericValue = m.tbt;
  a["speed-index"]!.numericValue = m.si ?? m.lcp + 300;
  a["cumulative-layout-shift"]!.numericValue = m.cls;
  a["total-byte-weight"]!.numericValue = m.totalKb * 1024;

  for (const row of a["resource-summary"]!.details!.items!) {
    if (row.resourceType === "total") row.transferSize = m.totalKb * 1024;
    if (row.resourceType === "script") row.transferSize = m.jsKb * 1024;
    if (row.resourceType === "image" && m.imageKb !== undefined)
      row.transferSize = m.imageKb * 1024;
  }
  for (const r of m.extraResources ?? []) {
    a["network-requests"]!.details!.items!.push({
      url: r.url,
      resourceType: r.resourceType,
      transferSize: r.kb * 1024,
      resourceSize: r.kb * 1024,
    });
  }
  return json;
}

/** A PageSpeed function for checkPage() that returns these metrics in turn (last one repeats). */
export function fakePageSpeed(...sequence: (FixtureMetrics | "fail")[]) {
  let i = 0;
  const calls: string[] = [];
  const fn = async (url: string): Promise<PageSpeedResult> => {
    calls.push(url);
    const next = sequence[Math.min(i++, sequence.length - 1)]!;
    if (next === "fail") return { ok: false, error: "boom", status: 500, attempts: 4 };
    return { ok: true, json: pageSpeedJson(next), attempts: 1 };
  };
  return Object.assign(fn, { calls });
}
