# Self-hosting PerfWatch

PerfWatch has three parts. You need all three for scheduled checks and alerts.

| Part            | Runs on                                             | Does                                                        |
| --------------- | --------------------------------------------------- | ----------------------------------------------------------- |
| Next.js app     | [Vercel](https://vercel.com) (or any Node host)     | Dashboard, PageSpeed calls, detection, AI, alert formatting |
| Database + auth | [Supabase](https://supabase.com)                    | Postgres with row-level security, sign-in                   |
| Automation      | A Supabase timer, or [n8n](https://n8n.io) on a VPS | Every-15-minute scheduler, page loops, alert delivery       |

For the automation part, pick **one**:

- **Built-in scheduler (simplest, no server):** a Supabase timer calls the app every 15 minutes, and
  the app runs the checks and sends the alerts itself. See [section 4](#4-built-in-scheduler-no-server).
- **n8n:** the workflows in `n8n/`, if you want to see and extend the automation in n8n. See
  [section 5](#5-n8n-on-a-vps-docker--https).

Don't run both, or every page is checked twice.

Order: **Supabase → API keys → Vercel → scheduler (built-in or n8n) → test.**

---

## 1. Supabase

1. Create a project at [supabase.com/dashboard](https://supabase.com/dashboard). Pick the region
   closest to where you'll host the app (Vercel functions should run in the same region).
2. **SQL Editor → New query**: paste every file in `supabase/migrations/` in name order and run
   each. You should end up with 7 tables (`projects`, `pages`, `runs`, `run_resources`,
   `deploys`, `regressions`, `alerts`), each with RLS enabled.
3. **Authentication → URL Configuration**:
   - Site URL: your app URL, e.g. `https://perfwatch.example.com`
   - Redirect URLs: add `https://perfwatch.example.com/auth/callback` and
     `https://perfwatch.example.com/**` (keep the `http://localhost:3000/...` entries for local
     development).
4. **Sign-in with GitHub** (optional; magic link works without it): create a GitHub OAuth app
   at GitHub → Settings → Developer settings → OAuth Apps with callback URL
   `https://<project-ref>.supabase.co/auth/v1/callback`, then enable **Authentication →
   Providers → GitHub** with its client ID and secret.
5. **Email**: Supabase's built-in email is rate-limited (a few per hour). For real users, set
   up custom SMTP under **Authentication → Emails** (Resend works well).
6. **Project Settings → API Keys**: note the project URL, the **publishable** key and the
   **secret** key. The secret key bypasses RLS: keep it server-side only.

## 2. Other API keys

| Key                   | Where                                                                                      | Notes                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `PAGESPEED_API_KEY`   | Google Cloud → APIs & Services → enable **PageSpeed Insights API** → Credentials → API key | Restrict it to the PageSpeed Insights API. Without a key Google rate-limits almost every request. |
| `GEMINI_API_KEY`      | [Google AI Studio](https://aistudio.google.com) → Get API key                              | Optional; without it regressions show "AI explanation unavailable".                               |
| `INTERNAL_API_SECRET` | Generate: `openssl rand -base64 48` (or any 32+ random characters)                         | Shared between the app and n8n.                                                                   |
| Resend API key        | [resend.com](https://resend.com) → API Keys, after verifying your sending domain           | Used by n8n only, for alert emails.                                                               |

## 3. The app on Vercel

1. Push the repository to GitHub, then **Vercel → Add New → Project → Import** it. Framework:
   Next.js, install command `pnpm install`, build command `pnpm build` (the defaults).
2. **Environment variables** (Production):

   | Name                            | Value                                                               |
   | ------------------------------- | ------------------------------------------------------------------- |
   | `NEXT_PUBLIC_SUPABASE_URL`      | Supabase project URL                                                |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase publishable key                                            |
   | `SUPABASE_SERVICE_ROLE_KEY`     | Supabase secret key                                                 |
   | `PAGESPEED_API_KEY`             | from step 2                                                         |
   | `GEMINI_API_KEY`                | from step 2 (optional)                                              |
   | `GEMINI_MODEL`                  | `gemini-3.5-flash-lite`                                             |
   | `INTERNAL_API_SECRET`           | from step 2                                                         |
   | `APP_URL`                       | `https://perfwatch.example.com` (your final URL, no trailing slash) |
   | `N8N_RUN_NOW_WEBHOOK_URL`       | leave empty for now; set in section 6 (n8n only)                    |

3. **Region**: `vercel.json` runs functions in Mumbai (`bom1`). Change `regions` to the one closest to
   your Supabase project.
   `/api/internal/check-page` and `/api/projects/[id]/run` declare `maxDuration = 300` (confirmation
   runs can take 1–2 minutes); make sure your Vercel plan allows functions that long.
   To copy the variables from `.env.local` instead of typing them, run `npx vercel link`, then
   `node scripts/vercel-env.mjs https://<your-app>.vercel.app`, and deploy with `npx vercel --prod`.
4. Deploy, add your domain under **Settings → Domains**, and update `APP_URL` and the Supabase
   URL configuration if the domain changed.
5. Seed demo data if you like: on your machine, with `.env.local` pointing at this Supabase
   project, run `pnpm db:seed -- --email you@example.com`.

Other hosts work too: run `pnpm build && pnpm start` on Node 22.13+ behind HTTPS with the same
environment variables.

## 4. Built-in scheduler (no server)

1. **Email alerts** (optional): add `RESEND_API_KEY` in Vercel (Production) and redeploy. Without
   your own domain, Resend's test sender only delivers to your Resend account's email. To email
   anyone else, verify a domain in Resend and set `ALERT_EMAIL_FROM`, e.g.
   `PerfWatch <alerts@yourdomain.com>`. Slack alerts need no key, only the project's webhook.
2. Leave `N8N_RUN_NOW_WEBHOOK_URL` empty. **Run now** then starts the checks from the app.
3. With `INTERNAL_API_SECRET` in `.env.local` the same as in Vercel, run:

   ```sh
   node scripts/scheduler-sql.mjs https://perfwatch.example.com
   ```

   This copies [supabase/optional/scheduler.sql](../supabase/optional/scheduler.sql) to your
   clipboard with the URL and secret filled in. Paste it into the Supabase **SQL Editor** and click
   **Run**, then delete the saved query, because it contains the secret. The secret itself is kept
   encrypted in Supabase Vault.

The script ends with a test call. To see recent responses (expect status 200):

```sql
select status_code, content, error_msg, created from net._http_response order by id desc limit 5;
```

To stop the scheduler: `select cron.unschedule('perfwatch-scheduler');`. Failed checks and
undelivered alerts are written to the Vercel logs.

## 5. n8n on a VPS (Docker + HTTPS)

The files below are also in [deploy/n8n/](../deploy/n8n), with a `setup.sh` that does steps 1–4 on
Ubuntu, using a free `sslip.io` hostname if you don't have a domain.

Any small VPS works (1 vCPU, 1–2 GB RAM). You need a DNS record such as `n8n.example.com`
pointing at it, and ports 80 and 443 open.

1. Install Docker: `curl -fsSL https://get.docker.com | sh`
2. Create `/opt/perfwatch-n8n/` with these two files, and copy this repository's `n8n/` folder
   into `/opt/perfwatch-n8n/workflows/`.

`compose.yml`:

```yaml
services:
  n8n:
    # The version the workflows were tested with. Re-test before upgrading.
    image: docker.n8n.io/n8nio/n8n:2.50.8
    restart: unless-stopped
    environment:
      N8N_HOST: n8n.example.com
      N8N_PROTOCOL: https
      N8N_PORT: "5678"
      N8N_WEBHOOK_URL: https://n8n.example.com/
      N8N_PROXY_HOPS: "1"
      N8N_ENCRYPTION_KEY: ${N8N_ENCRYPTION_KEY}
      GENERIC_TIMEZONE: Asia/Kolkata
      N8N_DIAGNOSTICS_ENABLED: "false"
      EXECUTIONS_DATA_PRUNE: "true"
      EXECUTIONS_DATA_MAX_AGE: "168"
      NODE_ENV: production
    volumes:
      - n8n_data:/home/node/.n8n
      - ./workflows:/files/workflows:ro
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - n8n
volumes:
  n8n_data:
  caddy_data:
  caddy_config:
```

`Caddyfile` (Caddy obtains and renews the HTTPS certificate automatically):

```
n8n.example.com {
  reverse_proxy n8n:5678
}
```

3. Create `/opt/perfwatch-n8n/.env` with a long random `N8N_ENCRYPTION_KEY` (keep a copy: n8n
   needs it to decrypt saved credentials):

   ```sh
   echo "N8N_ENCRYPTION_KEY=$(openssl rand -hex 32)" > /opt/perfwatch-n8n/.env
   ```

4. Start it: `cd /opt/perfwatch-n8n && docker compose up -d`, then open
   `https://n8n.example.com` and create the owner account.

The PerfWatch workflows don't use Code nodes, so n8n's task-runner settings
(`N8N_RUNNERS_MODE`, `NODE_FUNCTION_ALLOW_BUILTIN`, `N8N_BLOCK_ENV_ACCESS_IN_NODE`) can stay at
their defaults.

## 6. Connect n8n and the app

Follow [n8n/README.md](../n8n/README.md): create the two credentials, import the four
workflows (the files are already mounted at `/files/workflows`), edit the `Settings` nodes,
publish them, then set in Vercel:

```
N8N_RUN_NOW_WEBHOOK_URL=https://n8n.example.com/webhook/perfwatch-run-now
```

and redeploy the app.

## 7. Test a scheduled check end to end

1. Sign in to the app and add a site (or seed the demo project).
2. Click **Run now** on the project. With n8n, **Executions** shows W3 then W2. The project page
   shows new runs within a minute or two.
3. In the project's **Settings**, set **Daily check time** to the next quarter hour in the
   project's time zone and save. Within 15 minutes (with n8n, Executions shows W1 → W2) new runs
   appear with trigger "Scheduled" in the page's run history.
4. Set the time back to your preferred hour.

## Updating

- **App**: push to `main`; Vercel redeploys. Run any new files in `supabase/migrations/` in the
  SQL editor first.
- **Workflows**: copy the new `n8n/*.json` to the server and re-import (same ids, so they
  replace the old versions), then publish again.
- **n8n**: change the image tag, `docker compose pull && docker compose up -d`, and run a Run now
  test.

## Troubleshooting

| Symptom                                            | Likely cause                                                                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| n8n executions fail with 401 on `/api/internal/*`  | `INTERNAL_API_SECRET` in the app differs from the n8n credential, or the server clocks differ by more than 5 minutes |
| Built-in scheduler: `net._http_response` shows 401 | The secret in Supabase Vault differs from `INTERNAL_API_SECRET` in Vercel. Re-run section 4, step 3                  |
| Built-in scheduler: no email                       | `RESEND_API_KEY` missing, or the test sender was used for someone other than the Resend account owner                |
| Run now returns "Couldn't start the check"         | `N8N_RUN_NOW_WEBHOOK_URL` is wrong, W3 isn't published, or n8n isn't reachable over HTTPS                            |
| Runs fail with "PageSpeed HTTP 429"                | `PAGESPEED_API_KEY` missing or over its quota                                                                        |
| Regressions say "AI explanation unavailable"       | `GEMINI_API_KEY` missing, the model is overloaded (try another `GEMINI_MODEL`), or the 50-per-day cap was reached    |
| Magic-link sign-in lands back on /login            | The redirect URLs in Supabase don't include your `APP_URL`                                                           |
