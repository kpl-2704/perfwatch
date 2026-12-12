/**
 * Runs Lighthouse N times for one URL and form factor and prints the category
 * scores as JSON. Plain Node on purpose: tsx rewrites functions (keepNames),
 * and Lighthouse serializes some of them into the browser, where tsx's
 * `__name` helper doesn't exist. Called by scripts/lighthouse-budget.ts.
 *
 * Usage: node scripts/lighthouse-run.mjs '<json: {url, form, categories, runs, cookie?}>'
 */
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";

const { url, form, categories, runs, cookie } = JSON.parse(process.argv[2]);
const port = 9300 + Math.floor(Math.random() * 500);
const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
const scores = {};
try {
  for (let i = 0; i < runs; i++) {
    const result = await lighthouse(
      url,
      {
        port,
        logLevel: "error",
        output: "json",
        onlyCategories: categories,
        extraHeaders: cookie ? { Cookie: cookie } : undefined,
      },
      form === "desktop" ? desktopConfig : undefined,
    );
    const lhr = result?.lhr;
    if (!lhr || lhr.runtimeError) {
      throw new Error(`Lighthouse failed on ${url}: ${lhr?.runtimeError?.message ?? "no result"}`);
    }
    for (const [cat, c] of Object.entries(lhr.categories)) (scores[cat] ??= []).push(c.score ?? 0);
  }
} finally {
  await browser.close();
}
process.stdout.write(JSON.stringify(scores));
