import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readSeed } from "./paths";

// Runs as the throwaway user created in global-setup (demo project seeded).
const seed = readSeed();
test.skip(!seed.configured, "Needs .env.local with Supabase keys");
const s = seed.configured ? seed : null;

const pages = s
  ? [
      { name: "projects", path: "/projects", heading: "Projects" },
      { name: "new project", path: "/projects/new", heading: "Add a site" },
      { name: "overview", path: `/projects/${s.projectId}`, heading: "Demo Store" },
      { name: "settings", path: `/projects/${s.projectId}/settings`, heading: "Settings" },
      {
        name: "page detail",
        path: `/projects/${s.projectId}/pages/${s.homePageId}?device=mobile`,
        heading: "Homepage",
      },
      { name: "regressions", path: `/projects/${s.projectId}/regressions`, heading: "Regressions" },
      {
        name: "regression detail",
        path: `/projects/${s.projectId}/regressions/${s.detectedRegressionId}`,
        heading: "Pricing · Mobile",
      },
    ]
  : [];

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
  }));
  expect(summary).toEqual([]);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const p of pages) {
      test(`${p.name}: renders seeded data with no axe violations`, async ({ page }) => {
        await page.goto(p.path);
        await expect(page.getByRole("heading", { level: 1, name: p.heading })).toBeVisible();
        await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
        if (p.name === "page detail") {
          // Charts are lazy-loaded; wait for them so axe sees the final page.
          await expect(page.locator(".recharts-surface").first()).toBeVisible();
        }
        await expect(page.locator("html")).toHaveClass(new RegExp(scheme));
        await expectNoAxeViolations(page);
      });
    }
  });
}

test.describe("behaviour", () => {
  test.skip(!s);
  // In order: the last test closes a regression, which changes the counts below.
  test.describe.configure({ mode: "serial" });

  test("projects list shows the seeded project with its open regressions", async ({ page }) => {
    await page.goto("/projects");
    const card = page.getByRole("link", { name: /Demo Store/ });
    await expect(card).toBeVisible();
    await expect(card.getByText("Open regressions")).toBeVisible();
    // Seeded homepage + detected Pricing + Blog (AI failed), all from global-setup.
    await expect(card).toContainText("Open regressions3");
  });

  test("overview links each page to its detail view", async ({ page }) => {
    await page.goto(`/projects/${s!.projectId}`);
    await expect(page.getByRole("link", { name: "Regression (high)" })).toHaveCount(2);
    await page.getByRole("link", { name: "Homepage (Mobile) details" }).click();
    // First visit compiles the route in dev; allow for that.
    await expect(page.getByRole("heading", { level: 1, name: "Homepage" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).toHaveURL(/device=mobile/);
  });

  test("page detail: cards, charts with text summaries, table toggle, history, resources", async ({
    page,
  }) => {
    await page.goto(`/projects/${s!.projectId}/pages/${s!.homePageId}?device=mobile`);
    await expect(page.getByText("Open regression")).toBeVisible();
    await expect(page.getByText("Largest Contentful Paint").first()).toBeVisible();

    const lcp = page.getByRole("figure", { name: "Largest Contentful Paint" });
    await expect(lcp).toContainText(/Latest 4\.\d s \(Poor\), worse than the typical/);
    await expect(lcp.locator(".recharts-surface")).toBeVisible();

    await lcp.getByRole("button", { name: "View as table" }).click();
    await expect(lcp.getByRole("table")).toBeVisible();
    await expect(lcp.locator(".recharts-surface")).toHaveCount(0);
    await lcp.getByRole("button", { name: "View as chart" }).click();
    await expect(lcp.locator(".recharts-surface")).toBeVisible();

    await expect(page.getByRole("heading", { name: "Run history" })).toBeVisible();
    await expect(page.getByText("banner-diwali.png")).toBeVisible();
  });

  test("device toggle switches to desktop", async ({ page }) => {
    await page.goto(`/projects/${s!.projectId}/pages/${s!.homePageId}?device=mobile`);
    await page
      .getByRole("navigation", { name: "Device" })
      .getByRole("link", { name: "Desktop" })
      .click();
    await expect(page).toHaveURL(/device=desktop/);
    await expect(
      page.getByRole("navigation", { name: "Device" }).getByRole("link", { name: "Desktop" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Open regression")).toHaveCount(0);
  });

  test("a regression detected from fixtures appears in the UI with AI pending", async ({
    page,
  }) => {
    await page.goto(`/projects/${s!.projectId}/regressions`);
    const item = page.getByRole("link", { name: /Pricing · Mobile/ });
    await expect(item).toContainText("High");
    await expect(item).toContainText("Open");
    await expect(item).toContainText(/Score dropped from 8\d to 64/);
    await item.click();

    // First visit may compile the route in dev.
    await expect(page.getByRole("heading", { level: 1, name: "Pricing · Mobile" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("AI explanation pending.")).toBeVisible();
    const table = page.getByRole("table", { name: /before \(baseline median\) and after/ });
    await expect(
      table.getByRole("row", { name: /Largest Contentful Paint.*Over threshold/ }),
    ).toContainText("4.2 s");
    const diff = page.getByRole("table", { name: /Resource changes/ });
    await expect(diff).toContainText("banner-diwali.png");
    await expect(diff).toContainText("New");
  });

  test("regression filters narrow the list", async ({ page }) => {
    await page.goto(`/projects/${s!.projectId}/regressions`);
    await expect(page.getByRole("listitem")).toHaveCount(3);
    await page.getByLabel("Page").selectOption({ label: "Pricing" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`page=${s!.pricingPageId}`));
    await expect(page.getByRole("link", { name: /Pricing · Mobile/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Homepage · Mobile/ })).toHaveCount(0);
    await page.getByLabel("Status").selectOption("fixed");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No regressions match these filters")).toBeVisible();
  });

  test("AI explanation: cause, copyable code hint, suspect commit and feedback", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`/projects/${s!.projectId}/regressions/${s!.regressionId}`);
    await expect(page.getByText("Likely cause", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/banner-diwali\.png is 2\.4 MB/)).toBeVisible();

    await page.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("fetchPriority");

    // Seeded project has github_repo acme/demo-store, so the commit links to GitHub.
    await expect(page.getByRole("link", { name: "a3f9c2e" })).toHaveAttribute(
      "href",
      "https://github.com/acme/demo-store/commit/a3f9c2e81b",
    );

    const up = page.getByRole("button", { name: "Yes, helpful" });
    await expect(up).toHaveAttribute("aria-pressed", "false");
    // The UI updates optimistically; wait for the save before reloading.
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes(`/api/regressions/${s!.regressionId}`) && r.request().method() === "PATCH",
    );
    await up.click();
    await expect(up).toHaveAttribute("aria-pressed", "true");
    const res = await saved;
    expect(res.status(), await res.text()).toBe(200);
    await page.reload();
    await expect(page.getByRole("button", { name: "Yes, helpful" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("AI failure shows the raw changes with 'AI explanation unavailable'", async ({ page }) => {
    await page.goto(`/projects/${s!.projectId}/regressions/${s!.blogRegressionId}`);
    await expect(page.getByText("AI explanation unavailable.")).toBeVisible();
    await expect(page.getByText("TBT rose from 260 ms to 900 ms.")).toBeVisible();
  });

  test("create a project through the form, then delete it", async ({ page }) => {
    await page.goto("/projects/new");
    await page.getByLabel("Project name").fill("E2E Shop");
    await page.getByLabel("Site URL").fill("https://example.org");
    await page.getByLabel("Pages to monitor").fill("/\n/about\nhttps://evil.example.com/x");
    await page.getByRole("button", { name: "Create project" }).click();
    // Pages must be on the site's origin.
    await expect(
      page.getByText(/Not on https:\/\/example\.org: https:\/\/evil\.example\.com\/x/),
    ).toBeVisible();

    await page.getByLabel("Pages to monitor").fill("/\n/about");
    await page.getByLabel("Desktop").check();
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "E2E Shop" })).toBeVisible({
      timeout: 20_000,
    });
    // 2 pages × 2 devices, no runs yet.
    await expect(page.getByRole("row", { name: /No data/ })).toHaveCount(4);

    await page.getByRole("link", { name: "Settings" }).click();
    const del = page.getByRole("button", { name: "Delete project" });
    await expect(del).toBeDisabled();
    await page.getByLabel(/Type E2E Shop to confirm/).fill("E2E Shop");
    await del.click();
    await expect(page).toHaveURL(/\/projects$/, { timeout: 20_000 });
    await expect(page.getByRole("link", { name: /E2E Shop/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Demo Store/ })).toBeVisible();
  });

  test("Mark fixed closes an open regression", async ({ page }) => {
    await page.goto(`/projects/${s!.projectId}/regressions/${s!.blogRegressionId}`);
    await page.getByRole("button", { name: "Mark fixed" }).click();
    await expect(page.getByText("Fixed", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark fixed" })).toHaveCount(0);
    await expect(page.getByText(/^Resolved /)).toBeVisible();

    // The API refuses to close it twice.
    const res = await page.request.patch(`/api/regressions/${s!.blogRegressionId}`, {
      data: { status: "ignored" },
    });
    expect(res.status()).toBe(409);
  });

  test("unknown project shows not-found", async ({ page }) => {
    await page.goto("/projects/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  });
});
