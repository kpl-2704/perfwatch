# PerfWatch — Product Requirements Document (for Claude Code)

> **How to use this file:** put it at the repo root and tell Claude Code: "Read PRD.md and build Phase 1. Stop at the end of the phase so I can review." Build one phase at a time. Each phase has tasks and a Definition of Done.

---

## 1. Summary

PerfWatch is a free, self-hostable web performance monitor. It:

1. Runs Google PageSpeed Insights on a user's pages every day and after every deploy.
2. Detects real performance regressions and ignores normal run-to-run noise.
3. Uses an LLM (Gemini) to explain each regression in plain English: what got worse, the likely cause, the fix, and (v1.1) the commit that probably caused it.
4. Sends alerts to Slack and email, and shows everything in a dashboard.

**Target users:** freelancers and small agencies watching 5–50 client sites, startup frontend teams, and non-expert founders and marketers.

**Example alert:**
> Homepage got slower after today's deploy (91 → 64). LCP went from 1.8 s to 4.2 s because `banner-diwali.png` is 2.4 MB (was 140 KB). Fix: convert to WebP and add `fetchpriority="high"`. Likely commit: `a3f9c2` "Add Diwali banner".

---

## 2. Key architecture decision

**All business logic lives in the Next.js app as typed, tested TypeScript. n8n only orchestrates.**

- Next.js exposes internal API routes (`/api/internal/*`) that do the real work: call PageSpeed, extract metrics, detect regressions, call the AI, format alerts.
- n8n handles scheduling, looping over pages, waits, retries, webhooks from Vercel/GitHub, and delivering alerts (Slack, email) using its built-in nodes.
- Reason: logic in TypeScript can be unit-tested and reviewed; n8n workflows stay small and are exported as JSON into `/n8n`.

```
Vercel/GitHub deploy webhook ─┐
n8n Schedule (every 15 min) ──┼──> n8n workflow ──> POST /api/internal/check-page ──> PageSpeed API
Dashboard "Run now" ──────────┘          │                     │
                                         │                     ├─> Supabase (runs, run_resources)
                                         │                     └─> detect → (confirm) → Gemini → regressions
                                         └──> Slack / Email nodes (payload built by /api/internal/alert-payload)
Dashboard (Next.js) <──── reads ──── Supabase (row-level security)
```

---

## 3. Tech stack (use exactly these unless told otherwise)

| Area | Choice |
|---|---|
| Framework | Next.js (latest stable, App Router, Server Components), TypeScript `strict: true` |
| Package manager | pnpm |
| Styling / UI | Tailwind CSS, shadcn/ui, lucide-react icons |
| Charts | Recharts |
| Client data | TanStack Query (only where live updates are needed) |
| Forms / validation | React Hook Form + Zod (shared schemas in `lib/schemas`) |
| Auth + DB | Supabase (Auth with GitHub OAuth and magic link; Postgres with row-level security) via `@supabase/ssr` |
| AI | Google Gemini via `@google/genai`, Flash-class model, JSON response schema |
| Email | Resend (sending is done by n8n; app only builds payloads) |
| Automation | n8n (self-hosted, Docker) |
| Unit tests | Vitest |
| API mocking | MSW |
| E2E tests | Playwright |
| Lint / format | ESLint + Prettier |
| CI | GitHub Actions: lint, typecheck, unit tests, build, Lighthouse CI on the dashboard |
| Errors | Sentry (optional, behind env var) |

Check package docs for current APIs instead of relying on memory, especially Next.js, `@supabase/ssr` and `@google/genai`.

---

## 4. Repository structure

```
/app
  /(marketing)/page.tsx                 landing page
  /login/page.tsx
  /(app)/projects/page.tsx
  /(app)/projects/new/page.tsx
  /(app)/projects/[id]/page.tsx
  /(app)/projects/[id]/pages/[pageId]/page.tsx
  /(app)/projects/[id]/regressions/page.tsx
  /(app)/projects/[id]/regressions/[rid]/page.tsx
  /(app)/projects/[id]/settings/page.tsx
  /api/projects/[id]/run/route.ts
  /api/projects/[id]/suggest-pages/route.ts
  /api/regressions/[id]/route.ts         PATCH status / feedback
  /api/internal/due-projects/route.ts
  /api/internal/project-pages/route.ts
  /api/internal/check-page/route.ts
  /api/internal/alert-payload/route.ts
  /api/internal/deploy/route.ts          v1.1
/components                               UI components (see §9)
/lib
  /pagespeed/client.ts                    PageSpeed API call + retries
  /pagespeed/extract.ts                   report → metrics + top resources
  /detect/detect.ts                       regression rules (pure functions)
  /detect/severity.ts
  /ai/build-input.ts                      builds the AI input incl. resource diff
  /ai/explain.ts                          Gemini call, schema, retries, fallback
  /alerts/format.ts                       Slack blocks + email HTML/text
  /security/internal-auth.ts              HMAC verification for /api/internal/*
  /security/url-guard.ts                  SSRF protection
  /supabase/server.ts, client.ts, admin.ts
  /schemas/*.ts                           Zod schemas
/supabase/migrations/*.sql
/n8n/*.json                               exported workflows
/n8n/README.md                            how to import and configure
/tests/fixtures/pagespeed/*.json          recorded PageSpeed responses
/tests/unit, /tests/e2e
/docs/self-hosting.md
.env.example
```

---

## 5. Environment variables (`.env.example`)

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=          # server only, used by /api/internal/*
PAGESPEED_API_KEY=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-flash-latest    # configurable
INTERNAL_API_SECRET=                # shared HMAC secret with n8n
N8N_RUN_NOW_WEBHOOK_URL=            # n8n webhook the dashboard calls
APP_URL=http://localhost:3000
SENTRY_DSN=                         # optional
```

Never expose server-only variables to the client. Never commit `.env*` files except `.env.example`.

---

## 6. Data model (Supabase Postgres)

Create as migrations in `/supabase/migrations`. Enable row-level security on every table. A user may only access rows belonging to projects where `projects.owner_id = auth.uid()`. Internal API routes use the service role key and must check ownership themselves where a user is involved.

```sql
create table projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  site_url text not null,
  check_time time not null default '03:00',
  timezone text not null default 'Asia/Kolkata',
  slack_webhook_url text,          -- encrypt at rest (Supabase Vault) or store in a separate secrets table
  alert_email text,
  github_repo text,                -- 'owner/repo', v1.1
  created_at timestamptz not null default now()
);

create table pages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  url text not null,
  label text,
  devices text[] not null default '{mobile}',   -- 'mobile' | 'desktop'
  active boolean not null default true,
  unique (project_id, url)
);

create table runs (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references pages(id) on delete cascade,
  device text not null check (device in ('mobile','desktop')),
  trigger text not null check (trigger in ('schedule','deploy','manual','confirm')),
  deploy_id uuid,
  status text not null check (status in ('ok','failed')),
  error text,
  perf_score int, lcp_ms int, fcp_ms int, tbt_ms int, si_ms int,
  cls numeric(5,3),
  total_bytes int, js_bytes int, image_bytes int, request_count int,
  failing_audits jsonb,            -- top 5: [{id, title, savings_ms}]
  lighthouse_version text,
  created_at timestamptz not null default now()
);
create index on runs (page_id, device, created_at desc);

create table run_resources (
  run_id uuid not null references runs(id) on delete cascade,
  url text not null,
  type text not null,              -- script | image | font | stylesheet | document | other
  bytes int not null
);

create table deploys (             -- v1.1
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  commit_sha text, commit_message text, author text,
  changed_files text[],
  deployed_at timestamptz not null
);

create table regressions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references pages(id) on delete cascade,
  device text not null,
  baseline jsonb not null,         -- metric medians used as baseline
  run_id uuid references runs(id),
  deploy_id uuid references deploys(id),
  metrics jsonb not null,          -- [{metric, before, after, delta}]
  severity text not null check (severity in ('low','medium','high')),
  ai jsonb,                        -- AIExplanation (see §8) or null
  ai_status text not null default 'pending' check (ai_status in ('pending','ok','failed')),
  ai_feedback text check (ai_feedback in ('up','down')),
  status text not null default 'open' check (status in ('open','fixed','ignored','auto_resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table alerts (
  id uuid primary key default gen_random_uuid(),
  regression_id uuid not null references regressions(id) on delete cascade,
  kind text not null check (kind in ('regression','recovered')),
  channel text not null check (channel in ('slack','email','telegram','github')),
  ok boolean not null,
  sent_at timestamptz not null default now()
);
```

Do not store full Lighthouse JSON in the database.

---

## 7. Core logic specifications

### 7.1 PageSpeed client (`lib/pagespeed/client.ts`)
- Call `https://www.googleapis.com/pagespeedonline/v5/runPagespeed` with `url`, `strategy` (`mobile`|`desktop`), `category=performance`, `key`.
- Timeout 60 s. Retry up to 3 times on 429/5xx/timeouts with exponential backoff (2 s, 4 s, 8 s). Do not retry 4xx other than 429.
- On final failure, save a `runs` row with `status='failed'` and the error; never create a regression from a failed run.

### 7.2 Extraction (`lib/pagespeed/extract.ts`)
Pure function: PageSpeed response → `{ perf_score, lcp_ms, fcp_ms, tbt_ms, si_ms, cls, total_bytes, js_bytes, image_bytes, request_count, failing_audits, lighthouse_version, top_resources[20] }`. Take values from `lighthouseResult.audits` and `categories.performance.score` (×100, rounded). Must be unit-tested against fixtures in `/tests/fixtures/pagespeed`.

### 7.3 Regression detection (`lib/detect/detect.ts`)
Pure functions, no I/O. 100% branch coverage required.

- **Baseline:** median of each metric over the last 5 `ok` runs for the same page + device, using only `schedule` and `deploy` triggers, excluding runs created while a regression for that page + device is open. If fewer than 3 such runs exist → return `{ state: 'insufficient_data' }`.
- **Suspect** if any metric is worse than baseline by:

| Metric | Threshold (both parts must be true where two are given) |
|---|---|
| perf_score | ≥ 8 points lower |
| lcp_ms | ≥ 500 ms AND ≥ 20% higher |
| tbt_ms | ≥ 200 ms AND ≥ 30% higher |
| cls | ≥ 0.05 higher AND new value > 0.1 |
| total_bytes | ≥ 300 KB AND ≥ 20% higher |
| js_bytes | ≥ 100 KB AND ≥ 15% higher |

- **Confirm:** when suspected, the caller performs 2 more runs (`trigger='confirm'`). Use the median of the 3 runs. If still over any threshold → `confirmed`, else → `noise`.
- **Severity:** `high` if score drops ≥ 20 or LCP > 4000 ms; `medium` if score drops ≥ 12 or any of LCP/CLS moves from "good" to worse (LCP good ≤ 2500 ms, CLS good ≤ 0.1); otherwise `low`.
- **Grouping:** one regression per page + device. If an open regression exists for that page + device, update its `metrics`/`severity` instead of creating a new one, and do not send a new alert unless severity increased.
- **Auto-resolve:** if the median of the last 3 `ok` runs is within all thresholds of the baseline stored on the open regression → `status='auto_resolved'`, set `resolved_at`, send a "recovered" alert.
- **Lighthouse version change:** if `lighthouse_version` differs from the most recent baseline run, return `{ state: 'baseline_reset' }` and do not alert.

### 7.4 AI explanation (`lib/ai/*`)
- The AI only explains. It never decides whether a regression exists.
- **Input** (keep under ~4,000 tokens): page URL, label, device; baseline vs new value for each crossed metric; resource diff (new resources, removed resources, resources grown by ≥ 50 KB, sorted by size change, max 15 entries); top 5 failing audits; v1.1: commits since baseline (sha, message, author, changed file names only).
- **Output** — enforce with a JSON response schema and validate with Zod:

```ts
type AIExplanation = {
  summary: string;          // one sentence, plain English
  likely_cause: string;
  evidence: string[];       // 1–5 short items, each from the input data
  fix: string;
  code_hint?: string;       // short snippet, optional
  suspect_commit?: string;  // sha, only if evidence matches
  confidence: 'low' | 'medium' | 'high';
};
```

- **System prompt rules:** use only the provided data; if the cause is unclear, say so and set confidence `low`; name a commit only when a changed file or message plausibly matches the evidence; write for a non-expert; one cause only.
- **Reliability:** on invalid JSON or API error, retry once. On second failure set `ai_status='failed'` and continue; alerts still go out with the raw metric changes and resource diff.
- **Safety limit:** max 50 AI calls per project per day.

### 7.5 Internal API routes (called only by n8n)
All require header `x-perfwatch-signature` = HMAC-SHA256 of `timestamp + "." + body` using `INTERNAL_API_SECRET`, plus header `x-perfwatch-timestamp` within 5 minutes. Reject otherwise with 401.

| Route | Input | Does | Returns |
|---|---|---|---|
| `GET /api/internal/due-projects?window=15` | — | Projects whose `check_time` (in their timezone) falls in the current 15-minute window | `[{project_id}]` |
| `GET /api/internal/project-pages?project_id=` | — | Active pages expanded per device | `[{page_id, url, device}]` |
| `POST /api/internal/check-page` | `{page_id, device, trigger, deploy_id?}` | PageSpeed → extract → save run → detect → if suspected run 2 confirmations → if confirmed create/update regression + AI → check auto-resolve | `{run_id, outcome: 'ok'|'failed'|'regression'|'recovered'|'noise'|'insufficient_data', regression_id?, alert?: {kind, channels}}` |
| `POST /api/internal/alert-payload` | `{regression_id, kind}` | Builds Slack Block Kit JSON, email subject/HTML/text, link to regression page | `{slack, email}` |
| `POST /api/internal/alert-log` | `{regression_id, kind, channel, ok}` | Inserts `alerts` row | `{ok: true}` |
| `POST /api/internal/deploy` (v1.1) | Vercel or GitHub webhook payload | Verify provider signature, save `deploys` row (commits + changed files via GitHub API) | `{deploy_id, project_id}` |

`check-page` can take 1–2 minutes when confirmations run. Set the route's `maxDuration` accordingly, and make n8n's HTTP timeout 180 s.

### 7.6 Public API routes (called by the dashboard)
- `POST /api/projects/[id]/run` — verify session + ownership; rate limit 10 per hour per user; call `N8N_RUN_NOW_WEBHOOK_URL` with signed `{project_id}`; return 202.
- `GET /api/projects/[id]/suggest-pages` — fetch the project's homepage through `url-guard`, return up to 10 same-origin internal links.
- `PATCH /api/regressions/[id]` — body `{status?: 'fixed'|'ignored', ai_feedback?: 'up'|'down'}`; verify ownership.

### 7.7 URL guard (`lib/security/url-guard.ts`)
Allow only `http(s)`. Resolve DNS and reject private, loopback, link-local and metadata IP ranges (IPv4 and IPv6). Page URLs must share the project's site origin. 5 s timeout, 2 MB max response.

---

## 8. n8n workflows (export to `/n8n/*.json`)

Generate importable n8n workflow JSON files plus `/n8n/README.md` with import steps, credentials to create and the environment values to fill. Keep workflows thin: they call the internal API routes. Sign every request (use an n8n Code node to compute the HMAC).

| File | Trigger | Steps |
|---|---|---|
| `w1-daily-scheduler.json` | Schedule, every 15 min | GET `due-projects` → for each, call W2 (Execute Workflow) |
| `w2-check-project.json` | Execute Workflow trigger `{project_id, trigger, deploy_id?}` | GET `project-pages` → Split in Batches (size 1) → POST `check-page` → Wait 1 s → if `alert` present: POST `alert-payload` → Slack node (HTTP to webhook) and Resend (HTTP) → POST `alert-log` per channel |
| `w3-run-now.json` | Webhook (POST) | Verify HMAC → call W2 with `trigger='manual'` → respond 202 immediately |
| `w4-deploy-hook.json` (v1.1) | Webhook (POST) | POST `/api/internal/deploy` with raw body + headers → Wait 2 min → call W2 with `trigger='deploy'` |
| `w0-error-handler.json` | Error Trigger | Post workflow name, node, error message to an admin Slack webhook |

Note in the README that the user must open each workflow in n8n after import, attach credentials, and activate it. Claude Code cannot test these workflows; write them carefully and keep them minimal.

---

## 9. Frontend

### Pages
| Route | Content | Key requirements |
|---|---|---|
| `/` | Landing: headline, 3-step "how it works", screenshot, Sign in, GitHub link | Static, Lighthouse 95+ |
| `/login` | GitHub OAuth + magic link | |
| `/projects` | Project cards: name, URL, worst current score, open regressions count, last check time | Empty state with "Add your first site" |
| `/projects/new` | Form: name, site URL, pages (textarea, one per line, or "Suggest pages"), devices, check time, timezone, Slack webhook, alert email | Zod validation; pages must be same origin |
| `/projects/[id]` | Per-page rows: score + LCP/CLS/TBT with ratings, 30-day sparkline, open regressions, "Run now" | Run now shows "Checking…" and refreshes when new runs arrive (poll every 10 s up to 5 min) |
| `/projects/[id]/pages/[pageId]` | Device toggle; line chart per metric with threshold bands and regression markers; run history table; resource breakdown for latest run | Each chart has a text summary and a "View as table" toggle |
| `/projects/[id]/regressions` | List with filters: status, severity, page | |
| `/projects/[id]/regressions/[rid]` | Severity, summary, before/after table, AI explanation (cause, evidence, fix, copyable code hint, confidence), resource diff, suspect commit link, buttons: Mark fixed, Ignore, 👍/👎 on AI | AI failed → show raw changes and "AI explanation unavailable" |
| `/projects/[id]/settings` | Edit pages, schedule, alerts, GitHub repo; delete project with typed confirmation | |

### Components
`MetricCard`, `RatingBadge` (text + icon + colour), `TrendChart`, `Sparkline`, `RegressionCard`, `BeforeAfterTable`, `ResourceDiff`, `AIExplanation`, `RunNowButton`, `EmptyState`, `PageHeader`.

### UX rules
- Units always shown: seconds with 1 decimal for LCP/FCP (`1.8 s`), ms for TBT, 3 decimals for CLS, KB/MB for sizes.
- Ratings follow Google's thresholds: LCP good ≤ 2.5 s, poor > 4 s; CLS good ≤ 0.1, poor > 0.25; TBT good ≤ 200 ms, poor > 600 ms; score good ≥ 90, poor < 50.
- Light and dark mode.
- Loading skeletons, error states and empty states on every data view.

---

## 10. Non-functional requirements

**Security**
- RLS on every table; tests that one user cannot read another user's project.
- Service role key used only in server code under `/api/internal/*` and server utilities.
- HMAC on all internal routes and n8n webhooks; reject stale timestamps.
- Secrets (Slack webhooks, GitHub tokens) never returned to the client in full; show masked values.
- URL guard on every server-side fetch of a user-supplied URL.

**Performance** (the dashboard is judged by its own product)
- Lighthouse performance ≥ 95 on `/` and `/projects/[id]` (Lighthouse CI budget in GitHub Actions).
- Recharts loaded only on pages that need charts (`next/dynamic`).
- Chart queries limited to the last 90 days.

**Accessibility** (WCAG 2.1 AA)
- Never use colour alone for ratings or severity.
- Charts have a text summary and a table alternative.
- Full keyboard navigation, visible focus, labelled form fields.
- axe checks in Playwright tests with zero violations.

**Code quality**
- TypeScript strict, no `any` without a comment explaining why.
- Pure logic in `/lib` with unit tests; UI components free of data fetching where possible.
- Small, focused commits per task.

---

## 11. Testing requirements

| Area | Test |
|---|---|
| `extract.ts` | Fixture-based unit tests: normal report, missing audits, failed run |
| `detect.ts` | Insufficient data; noise (single bad run then confirm clears); confirmed regression per metric; both-threshold rule; severity levels; grouping into open regression; auto-resolve; Lighthouse version reset |
| `build-input.ts` | Resource diff correctness and the 15-entry cap |
| `explain.ts` | Valid response; invalid JSON then retry; double failure → `ai_status='failed'` (mock Gemini with MSW) |
| `internal-auth.ts` | Valid signature, wrong signature, stale timestamp |
| `url-guard.ts` | Blocks localhost, 10.x, 169.254.169.254, IPv6 loopback; allows public same-origin URLs |
| RLS | User A cannot select/update User B's rows |
| E2E (Playwright) | Sign in (test user) → create project → see seeded runs → open regression → mark fixed; axe check on each page |

Seed script (`pnpm db:seed`) creates a demo user, a project, 30 days of runs and one regression with an AI explanation, so the dashboard can be built and tested without calling external APIs.

---

## 12. Build phases

Build in order. Stop after each phase, summarise what was built, list anything not done, and wait for review.

### Phase 1 — Foundation
- [ ] Scaffold Next.js + TypeScript strict + Tailwind + shadcn/ui + ESLint/Prettier + Vitest + Playwright, pnpm
- [ ] `.env.example`, Supabase client utilities (`server`, `client`, `admin`)
- [ ] Migrations for all tables + RLS policies; seed script
- [ ] Auth: GitHub OAuth + magic link, protected `(app)` layout
- [ ] GitHub Actions: lint, typecheck, test, build

**Done when:** `pnpm dev` runs, a user can sign in, seeded data exists, CI passes.

### Phase 2 — Projects and pages
- [ ] `/projects`, `/projects/new`, `/projects/[id]/settings` with Zod validation
- [ ] `url-guard.ts` + `suggest-pages` route with tests
- [ ] Project overview page reading seeded runs

**Done when:** a user can create, edit and delete projects and pages; RLS tests pass.

### Phase 3 — PageSpeed checks
- [ ] `pagespeed/client.ts` with retries, `extract.ts` with fixture tests
- [ ] `internal-auth.ts` with tests
- [ ] `/api/internal/due-projects`, `project-pages`, `check-page` (without detection yet: save runs only)
- [ ] `/api/projects/[id]/run` (calls n8n webhook; in dev, allow calling `check-page` directly when `N8N_RUN_NOW_WEBHOOK_URL` is empty)

**Done when:** "Run now" in dev creates real runs for a public URL and the overview updates.

### Phase 4 — Dashboard
- [ ] Page detail with `TrendChart`, device toggle, run history, resource breakdown, table alternatives
- [ ] `MetricCard`, `RatingBadge`, `Sparkline`, empty/loading/error states
- [ ] Landing page

**Done when:** all dashboard pages render seeded data, pass axe checks, and look right in light and dark mode.

### Phase 5 — Detection
- [ ] `detect.ts` + `severity.ts` with full unit tests (§11)
- [ ] Wire into `check-page`: confirmation runs, create/update regression, auto-resolve
- [ ] Regressions list and detail pages (AI section shows "pending" for now)

**Done when:** detection tests reach 100% branch coverage and a simulated regression (via fixtures) appears in the UI.

### Phase 6 — AI and alerts
- [ ] `build-input.ts`, `explain.ts` with schema, retry, fallback, daily cap; tests with MSW
- [ ] `alert-payload` (Slack Block Kit + email) and `alert-log` routes
- [ ] `AIExplanation` component, feedback buttons, Mark fixed / Ignore

**Done when:** a fixture regression produces a valid AI explanation (mocked in tests, real in dev) and correct alert payloads.

### Phase 7 — n8n and release
- [ ] n8n workflow JSON files W0–W3 + `/n8n/README.md`
- [ ] `docs/self-hosting.md` (Supabase, Vercel, n8n on a VPS with Docker + HTTPS)
- [ ] Lighthouse CI budget, Playwright E2E suite, README with screenshots and architecture

**Done when:** following the docs, a fresh setup runs a scheduled check end to end.

### Phase 8 — v1.1 (after MVP review)
- [ ] `deploys` flow: `/api/internal/deploy`, W4, GitHub API for commits and changed files
- [ ] Commits in AI input; `suspect_commit` shown with a link
- [ ] GitHub issue creation from a regression
- [ ] CrUX field data next to lab data

---

## 13. Out of scope (do not build)

- Billing, plans or payments
- Team accounts and roles
- Multi-region testing
- Storing full Lighthouse reports
- Native mobile apps
- Any feature not listed in this document — ask first

---

## 14. Rules for Claude Code

1. Build one phase at a time; stop and summarise at the end of each phase.
2. Write tests alongside code; never mark a task done with failing tests, type errors or lint errors.
3. Do not invent environment variables, tables or routes beyond this document; if something is missing, ask.
4. Do not call real external APIs in tests; use fixtures and MSW.
5. Never hard-code secrets; never log secrets or full webhook URLs.
6. Prefer server components and server-side data access; add client components only for interactivity.
7. When an API's current usage is uncertain (Next.js, Supabase SSR, Gemini SDK, n8n JSON format), check the official docs before writing code.
8. Keep accessibility and performance requirements in §10 as acceptance criteria, not nice-to-haves.

---

## 15. Open decisions (owner: Kapil)

- Final product name ("PerfWatch" is a working name).
- Self-host only at first, or also a hosted demo for others?
- Gemini model name to use by default (set via `GEMINI_MODEL`).
