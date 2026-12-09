import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Phase 1 smoke tests. Needs .env.local pointing at a Supabase instance
// (the proxy refreshes sessions on every request). Full E2E is Phase 7.

test("landing links to sign in", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in to PerfWatch" })).toBeVisible();
});

test("signed-out visit to /projects redirects to /login with next", async ({ page }) => {
  await page.goto("/projects/abc");
  await expect(page).toHaveURL(/\/login\?next=%2Fprojects%2Fabc$/);
});

test("magic link form validates the email", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.locator("#magic-link-error")).toHaveText("Enter a valid email address.");
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
});

for (const path of ["/", "/login"]) {
  test(`no axe violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
}
