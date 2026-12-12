import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { readSeed } from "./paths";

/**
 * Opt-in: `SCREENSHOTS=1 pnpm e2e --project=signed-in screenshots`
 * Captures the dashboard for the landing page (public/screenshots), the README
 * (docs/screenshots) and visual review (test-results/shots). Not part of the
 * normal run.
 */
const seed = readSeed();
test.skip(!process.env.SCREENSHOTS || !seed.configured, "Set SCREENSHOTS=1 (and .env.local)");
const s = seed.configured ? seed : null;

test.use({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });

/** Publishable shot: hide the dev-mode badge and the throwaway account email. */
async function tidy(page: Page) {
  await page.evaluate((email) => {
    document.querySelectorAll("nextjs-portal").forEach((el) => el.remove());
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.textContent?.includes(email))
        n.textContent = n.textContent.replace(email, "you@agency.com");
    }
  }, s!.email);
}

for (const scheme of ["light", "dark"] as const) {
  test(`capture ${scheme}`, async ({ page }) => {
    test.setTimeout(120_000);
    mkdirSync("test-results/shots", { recursive: true });
    mkdirSync("docs/screenshots", { recursive: true });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const publish = scheme === "light";

    await page.goto(`/projects/${s!.projectId}`);
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    await page.screenshot({ path: `test-results/shots/overview-${scheme}.png`, fullPage: true });
    if (publish) {
      await tidy(page);
      await page.screenshot({ path: "docs/screenshots/overview.png" });
    }

    await page.goto(`/projects/${s!.projectId}/regressions`);
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    await page.screenshot({ path: `test-results/shots/regressions-${scheme}.png`, fullPage: true });
    for (const [name, rid] of [
      ["detected", s!.detectedRegressionId],
      ["seeded-ai", s!.regressionId],
    ] as const) {
      await page.goto(`/projects/${s!.projectId}/regressions/${rid}`);
      await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
      await page.screenshot({
        path: `test-results/shots/regression-${name}-${scheme}.png`,
        fullPage: true,
      });
      if (publish && name === "seeded-ai") {
        await tidy(page);
        await page.screenshot({ path: "docs/screenshots/regression.png", fullPage: true });
      }
    }

    await page.goto(`/projects/${s!.projectId}/pages/${s!.homePageId}?device=mobile`);
    await expect(page.locator(".recharts-surface").first()).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `test-results/shots/detail-${scheme}.png`, fullPage: true });
    if (publish) {
      await tidy(page);
      mkdirSync("public/screenshots", { recursive: true });
      await page.screenshot({ path: "public/screenshots/page-detail.png" });
    }
  });
}
