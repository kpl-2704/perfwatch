# PerfWatch

Free, self-hostable web performance monitor. See [PRD.md](PRD.md) for the full spec.

**Status:** Phase 1 (foundation) of the build plan in PRD §12.

## Stack

Next.js 16 (App Router, Cache Components, `proxy.ts`), TypeScript strict, Tailwind v4,
shadcn/ui (Base UI), Supabase (`@supabase/ssr`), Zod, Vitest, Playwright + axe, pnpm.

## Local setup

Requires Node **22.13+** and pnpm (`npm install -g pnpm`).

1. `pnpm install`
2. Create a Supabase project ([hosted](https://supabase.com/dashboard) or local with the Supabase CLI + Docker).
3. Apply the schema: run `supabase/migrations/*.sql` in the SQL editor, or `pnpm dlx supabase db push`.
4. `cp .env.example .env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `APP_URL`.
5. In Supabase **Authentication → URL Configuration**, set the Site URL to your `APP_URL` and add
   `http://localhost:3000/auth/callback` to Redirect URLs.
6. GitHub sign-in: create a GitHub OAuth app with callback
   `https://<project-ref>.supabase.co/auth/v1/callback`, then enable the GitHub provider in
   **Authentication → Providers** with its client ID and secret.
7. Seed demo data: `pnpm db:seed` (or `pnpm db:seed -- --email you@example.com` to attach the demo
   project to an inbox you can receive a magic link at).
8. `pnpm dev` → http://localhost:3000, sign in, and `/projects` shows the seeded “Demo Store”.

## Scripts

| Script                | What it does                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm dev`            | Dev server                                                                                            |
| `pnpm build`          | Production build                                                                                      |
| `pnpm lint`           | ESLint (Next + TypeScript + Prettier compat)                                                          |
| `pnpm format[:check]` | Prettier                                                                                              |
| `pnpm typecheck`      | `next typegen` + `tsc --noEmit`                                                                       |
| `pnpm test`           | Vitest unit tests (`tests/unit`)                                                                      |
| `pnpm test:rls`       | RLS integration tests against the Supabase project in `.env.local` (creates and deletes 2 temp users) |
| `pnpm e2e`            | Playwright + axe (`tests/e2e`), needs `.env.local`                                                    |
| `pnpm db:seed`        | Demo user, project, 30 days of runs, one regression                                                   |

## Notes

- **Auth:** `proxy.ts` refreshes the Supabase session and redirects signed-out visitors away from
  `/projects/*`. The `(app)` layout re-checks with `supabase.auth.getUser()` on the server; that is
  the real boundary. `/auth/callback` handles both GitHub OAuth and magic-link (PKCE) codes.
- **RLS:** every table has row-level security keyed on `projects.owner_id = auth.uid()`. Users
  can only read runs, resources, deploys and alerts; writes come from `/api/internal/*` with the
  service role. On `regressions`, users may update only `status`, `ai_feedback`, `resolved_at`.
- **Slack webhook secrecy:** `projects.slack_webhook_url` is write-only for signed-in users (column
  grants), so `select('*')` on `projects` fails for them; always list columns. Read it server-side
  with the admin client and show a masked value.
- `lib/supabase/database.types.ts` is hand-written to match the migration; regenerate with
  `supabase gen types` once you have a running instance.
- **Internal API (`/api/internal/*`, called by n8n):** every request carries
  `x-perfwatch-timestamp` (Unix seconds) and `x-perfwatch-signature` = hex HMAC-SHA256 of
  `` `${timestamp}.${rawBody}` `` with `INTERNAL_API_SECRET` (empty body for GET). Requests older
  than 5 minutes are rejected. `INTERNAL_API_SECRET` must be at least 32 characters.
- **PageSpeed key:** create an API key in Google Cloud with the PageSpeed Insights API enabled and
  set `PAGESPEED_API_KEY`. Without it Google rate-limits almost every request (HTTP 429).
- **Detection (PRD §7.3):** pure functions in `lib/detect` (100% branch coverage, enforced by
  `pnpm test:coverage` in CI). `pnpm test:integration` runs the full check-page pipeline against
  Supabase with PageSpeed replaced by fixtures.
  `pnpm simulate:regression -- --page <page_id> [--device mobile] [--recover]` does the same on
  one of your pages, writing real runs and a regression so you can see it in the dashboard; it
  never calls Google.
- **AI explanations (PRD §7.4):** new regressions are explained by Gemini (`@google/genai`,
  `v1beta` API, JSON response schema, validated with Zod, one retry after 2 s). Failures set
  `ai_status='failed'`; alerts then carry the raw metric changes and resource diff. Daily cap: 50
  calls per project, counted as 2 per explanation (no call log table). Without
  `GEMINI_API_KEY`, explanations are skipped. `pnpm explain:regression -- --id <regression_id>`
  (re)generates one with the real API.
- **Alerts:** `POST /api/internal/alert-payload` returns Slack Block Kit JSON and an email
  (subject, HTML, text) for n8n to deliver; `POST /api/internal/alert-log` records each delivery.
  `PATCH /api/regressions/[id]` backs Mark fixed / Ignore and 👍/👎 feedback.
- **E2E tests:** `pnpm e2e` creates a throwaway user (random password) with the demo project in
  the Supabase project from `.env.local`, runs the public and signed-in suites (axe in light and
  dark mode on every dashboard page), then deletes the user. Without `.env.local` the signed-in
  suite is skipped. `SCREENSHOTS=1 pnpm e2e --project=signed-in screenshots` refreshes
  `public/screenshots/page-detail.png` (used on the landing page).
- **Charts:** Recharts loads only on the page-detail route (dynamic import) and each chart mounts
  when scrolled near view. The overview sparklines are plain SVG. Chart colours live in
  `globals.css` as `--chart-*` tokens in plain hex, since Recharts writes them into SVG attributes.
- **Run now:** with `N8N_RUN_NOW_WEBHOOK_URL` set, the app signs `{project_id}` and posts it to
  n8n. In development with it empty, the app runs the checks itself after responding. Limited to
  10 per hour per user (in memory, per server instance).
