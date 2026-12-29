# PerfWatch

A free, self-hostable web performance monitor for freelancers, agencies and small teams.

- Runs Google **PageSpeed Insights** on your pages every day (and on demand).
- Detects **real regressions** and ignores run-to-run noise: every suspect check is re-run twice
  and compared with the page's own baseline.
- Explains each regression **in plain English** with Gemini: what got worse, the likely cause,
  the fix and a code hint.
- Alerts you on **Slack and email**, and shows everything in an accessible dashboard.

> Homepage got slower after today's deploy (91 → 64). LCP went from 1.8 s to 4.2 s because
> `banner-diwali.png` is 2.4 MB (was 140 KB). Fix: convert to WebP and add `fetchpriority="high"`.

| Project overview                                                                              | Page trends                                                                                                |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ![Project overview with scores, ratings and 30-day sparklines](docs/screenshots/overview.png) | ![Page detail with trend charts, rating bands and a regression marker](public/screenshots/page-detail.png) |

![A regression with the AI explanation, before/after table and resource diff](docs/screenshots/regression.png)

## How it works

All the logic lives in the Next.js app as typed, tested TypeScript. n8n only orchestrates:
schedules, loops, waits and alert delivery.

```mermaid
flowchart LR
  subgraph n8n["n8n (VPS, Docker + HTTPS)"]
    W1["W1 · every 15 min"] --> W2["W2 · check project"]
    W3["W3 · run-now webhook"] --> W2
    W2 --> D["Slack + Resend<br/>alert delivery"]
    W0["W0 · error alerts"]
  end
  subgraph app["PerfWatch app (Next.js on Vercel)"]
    API["/api/internal/*<br/>HMAC-signed"]
    UI["Dashboard"]
    RUN["/api/projects/[id]/run"]
  end
  W1 -- due-projects --> API
  W2 -- "project-pages · check-page<br/>alert-payload · alert-log" --> API
  API --> PSI["Google PageSpeed"]
  API --> AI["Gemini"]
  API --> DB[("Supabase Postgres<br/>row-level security")]
  UI --> DB
  RUN -- signed --> W3
```

1. **W1** asks the app which projects are due (their daily check time, in their time zone, falls
   in the current 15-minute window) and starts **W2** for each.
2. **W2** checks one page at a time: `check-page` runs PageSpeed, saves the run and its top 20
   resources, and runs detection. A suspect result triggers two confirmation runs; if the median
   still crosses a threshold, the regression is recorded (or the open one updated), Gemini explains
   it, and W2 delivers the alert and logs it.
3. **Run now** in the dashboard posts a signed request to **W3**, which starts W2 the same way.
4. When the median of the last three checks is back within every threshold, the regression closes
   itself and a "recovered" alert goes out.

**Without n8n:** a [Supabase timer](supabase/optional/scheduler.sql) can call the app every 15
minutes instead. The app then starts each check in its own request and sends the Slack and email
alerts itself, using the same detection code. The live demo runs this way.

Every request to `/api/internal/*` carries an HMAC-SHA256 signature over `timestamp.body` and is
rejected if it's older than 5 minutes.

## Run it locally

Requires **Node 22.13+** and **pnpm**.

```sh
pnpm install
cp .env.example .env.local   # fill in Supabase, PageSpeed, Gemini and INTERNAL_API_SECRET
pnpm db:seed -- --email you@example.com
pnpm dev                     # http://localhost:3000
```

Before the first run, create a Supabase project, run `supabase/migrations/*.sql` in its SQL editor
and add `http://localhost:3000/auth/callback` to its redirect URLs. The
[self-hosting guide](docs/self-hosting.md) walks through each key. With `N8N_RUN_NOW_WEBHOOK_URL`
empty, **Run now** runs the checks in-process, so you don't need n8n for local development.

To see a regression without waiting for one:
`pnpm simulate:regression -- --page <page_id>` runs the real detection pipeline with fixture
PageSpeed results (the banner example above) and writes it to your database.

## Deploy

[docs/self-hosting.md](docs/self-hosting.md): Supabase, Vercel, and n8n on a VPS with Docker and
HTTPS (Caddy), then [n8n/README.md](n8n/README.md) to import and connect the workflows.

## Tests

| Command                            | What it covers                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test` / `pnpm test:coverage` | Unit tests (Vitest; PageSpeed and Gemini mocked with MSW and fixtures). `lib/detect` must stay at 100% branch coverage.                                                             |
| `pnpm test:integration`            | Row-level security (user A can't read or change user B's rows) and the full check-page pipeline against Supabase, with PageSpeed and Gemini replaced by fixtures                    |
| `pnpm e2e`                         | Playwright: sign-in redirects, create/edit/delete projects, seeded runs, page trends, a detected regression, Mark fixed, AI feedback, plus axe in light and dark mode on every page |
| `pnpm lighthouse:budget`           | Lighthouse budgets from [lighthouse-budgets.json](lighthouse-budgets.json) against a running production build                                                                       |

Integration, E2E and the signed-in Lighthouse budget create throwaway users in the Supabase
project from `.env.local` and delete them afterwards. Tests never call PageSpeed or Gemini.

**CI** (GitHub Actions) runs lint, formatting, typecheck, unit tests with the coverage gate and the
build on every push, then the Lighthouse budget for `/`. The signed-in job (integration, E2E,
Lighthouse for `/projects/[id]`) is opt-in: add the repository secrets
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`INTERNAL_API_SECRET` and the repository variable `RUN_E2E=true`. Use a separate Supabase project
for CI if you can.

## Scripts

| Script                                                 | What it does                                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `pnpm dev` / `pnpm build` / `pnpm start`               | Next.js                                                                                                      |
| `pnpm lint` / `pnpm format[:check]` / `pnpm typecheck` | ESLint, Prettier, `next typegen` + `tsc`                                                                     |
| `pnpm db:seed`                                         | Demo user, project, 30 days of runs and one explained regression                                             |
| `pnpm simulate:regression`                             | Real detection pipeline on one page with fixture PageSpeed results (`--recover`, `--no-ai`)                  |
| `pnpm explain:regression -- --id <id>`                 | (Re)generate one AI explanation with the real Gemini API                                                     |
| `pnpm n8n:generate`                                    | Regenerate the n8n workflow JSON from [scripts/generate-n8n-workflows.ts](scripts/generate-n8n-workflows.ts) |

## Stack

Next.js 16 (App Router, Cache Components), TypeScript strict, Tailwind v4, shadcn/ui, Recharts,
Supabase (Postgres + Auth via `@supabase/ssr`), Zod, Google Gemini (`@google/genai`), n8n,
Vitest + MSW, Playwright + axe, Lighthouse, GitHub Actions. Full spec: [PRD.md](PRD.md).

## Implementation notes

- **Auth:** `proxy.ts` refreshes the Supabase session and redirects signed-out visitors away from
  `/projects/*`. The `(app)` layout re-checks the session on the server with
  `supabase.auth.getClaims()` (signature-verified), which is the real boundary. `/auth/callback`
  handles GitHub OAuth and magic-link (PKCE) codes.
- **Row-level security:** every table is keyed on `projects.owner_id = auth.uid()`. Users can only
  read runs, resources, deploys and alerts; writes come from `/api/internal/*` with the service
  role. On `regressions`, users may update only `status`, `ai_feedback` and `resolved_at`.
- **Slack webhook secrecy:** `projects.slack_webhook_url` is write-only for signed-in users (column
  grants), so `select('*')` on `projects` fails for them; list columns. The UI shows a masked
  value; only the HMAC-signed `alert-payload` route returns it, to n8n.
- **Detection** (`lib/detect`, pure functions): baseline = median of the last 5 ok scheduled or
  deploy runs, excluding runs made while a regression was open, and only from the current
  Lighthouse version (a version change resets the baseline instead of alerting).
- **AI:** Gemini via the `v1beta` API with a JSON response schema, validated with Zod, one retry
  after 2 s; failures fall back to the raw metric changes and resource diff. Daily cap: 50 calls
  per project, counted as 2 per explanation. The model is configurable with `GEMINI_MODEL`.
- **Charts:** Recharts loads only on the page-detail route and each chart mounts when scrolled
  near view; overview sparklines are plain SVG. Chart colours are `--chart-*` tokens in plain hex
  in `globals.css`, because Recharts writes them into SVG attributes.
- **Run now** is limited to 10 per hour per user (in memory, per server instance).
- `lib/supabase/database.types.ts` is hand-written to match the migration; regenerate with
  `supabase gen types` if you change the schema.

## License

[MIT](LICENSE)
