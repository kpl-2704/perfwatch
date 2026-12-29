# PerfWatch n8n workflows

n8n schedules checks, loops over pages and delivers alerts. All the logic (PageSpeed, detection,
AI, alert formatting) lives in the PerfWatch app; these workflows only call its internal API.

| File                      | Trigger                    | What it does                                                                                                                                                        |
| ------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `w0-error-handler.json`   | Error Trigger              | Posts the failed workflow, node and error message to your admin Slack                                                                                               |
| `w1-daily-scheduler.json` | Schedule, every 15 minutes | `GET due-projects` → starts W2 for each due project                                                                                                                 |
| `w2-check-project.json`   | Called by W1 / W3          | `GET project-pages` → one page at a time: `POST check-page` → wait 1 s → if there's an alert: `POST alert-payload` → Slack and/or email (Resend) → `POST alert-log` |
| `w3-run-now.json`         | Webhook (POST)             | Verifies the app's HMAC and timestamp → responds 202 → starts W2 with `trigger: manual` (401 otherwise)                                                             |

Tested end to end on **n8n 2.50.8**: imported with n8n's own CLI, run by the real scheduler and
webhook, signatures accepted by the app's `verifySignature`, and a real PageSpeed run saved to
Supabase. Newer n8n versions keep older node versions working, but re-test after upgrading.

## How requests are signed

Every call to `/api/internal/*` sends `x-perfwatch-timestamp` (Unix seconds) and
`x-perfwatch-signature` = hex HMAC-SHA256 of `` `${timestamp}.${body}` `` (empty body for GET),
computed with n8n's **Crypto** node and a **Crypto** credential that holds `INTERNAL_API_SECRET`.

This uses the Crypto node rather than a Code node (PRD §8): it needs no
`NODE_FUNCTION_ALLOW_BUILTIN` or environment-variable access on n8n's task runners, and the
secret is stored encrypted in n8n's credential store instead of in workflow JSON.

## 1. Before you import

- The PerfWatch app is deployed and reachable from n8n (e.g. `https://perfwatch.example.com`).
- You know the app's `INTERNAL_API_SECRET` (at least 32 characters).
- For email alerts: a [Resend](https://resend.com) API key and a sender address on a domain you
  verified in Resend.
- n8n is running with HTTPS (see [docs/self-hosting.md](../docs/self-hosting.md)).

## 2. Create the credentials

In n8n: **Overview → Create → Credential**.

| Credential name (exact)         | Type                               | Value                                                                       |
| ------------------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `PerfWatch internal API secret` | **Crypto**                         | **Hmac Secret** = your `INTERNAL_API_SECRET`. Leave the other fields empty. |
| `Resend API key`                | **Header Auth** (HTTP Header Auth) | **Name** `Authorization`, **Value** `Bearer re_…` (your Resend API key)     |

Using the exact names lets n8n attach them automatically on import. If it doesn't, open each
node with a warning and pick the credential from the list.

## 3. Import the workflows

Import **in this order** (W2 must exist before W1 and W3 reference it):
`w0-error-handler.json`, `w2-check-project.json`, `w1-daily-scheduler.json`, `w3-run-now.json`.

Either in the UI: **Overview → Create → Workflow → ⋯ → Import from file**, or with the n8n CLI
inside the container (keeps the workflow ids, so the W1/W3 → W2 links work as-is):

```sh
docker compose exec n8n n8n import:workflow --separate --input=/files/workflows
```

> If you import through the UI and n8n assigns new ids, open **Check project (W2)** in W1 and in
> W3 and re-select "PerfWatch W2 - Check project" from the list.

## 4. Edit the settings nodes

| Workflow | Node       | Field                       | Set to                                                        |
| -------- | ---------- | --------------------------- | ------------------------------------------------------------- |
| W1       | `Settings` | `app_url`                   | Your app URL, no trailing slash                               |
| W2       | `Settings` | `app_url`                   | Same as above                                                 |
| W2       | `Settings` | `email_from`                | e.g. `PerfWatch <alerts@yourdomain.com>` (verified in Resend) |
| W0       | `Settings` | `admin_slack_webhook_url`   | Optional: an incoming-webhook URL for your own admin channel  |
| W0       | `Settings` | `admin_email`, `email_from` | Optional: get workflow errors by email through Resend         |

Then, in **W1, W2 and W3 → ⋯ → Settings → Error workflow**, check it is
"PerfWatch W0 - Error alerts" (set by the import; re-select it if the ids changed).

## 5. Publish (activate)

Publish **W0, W2, W3 and W1** (top-right toggle / **Publish**). Or with the CLI:

```sh
docker compose exec n8n n8n publish:workflow --id=PwW0ErrorHandler
docker compose exec n8n n8n publish:workflow --id=PwW2CheckProject
docker compose exec n8n n8n publish:workflow --id=PwW3RunNowHook00
docker compose exec n8n n8n publish:workflow --id=PwW1Scheduler000
```

A running n8n picks the change up within a few seconds.

## 6. Connect the app to the run-now webhook

W3's production URL is `https://<your-n8n-host>/webhook/perfwatch-run-now`. In the app's
environment (e.g. Vercel → Settings → Environment Variables) set:

```
N8N_RUN_NOW_WEBHOOK_URL=https://<your-n8n-host>/webhook/perfwatch-run-now
```

and redeploy. "Run now" in the dashboard then goes through n8n.

## 7. Check it works

1. In the dashboard, open a project and click **Run now**. In n8n → **Executions** you should
   see W3 then W2; the project page shows new runs within a minute or two.
2. Set a project's check time to the next quarter hour (Settings → Daily check time). Within 15
   minutes W1 runs and starts W2 for it.
3. Optional: break `app_url` in W2 temporarily and click Run now: W0 posts the error to your
   admin Slack. Put it back afterwards.

## Notes

- **Alert delivery targets** come from the app (`alert-payload` returns `to.slack_webhook_url`
  and `to.email`); nothing per-project is configured in n8n.
- **Execution data** stored by n8n includes request bodies and the project's Slack webhook URL.
  Keep n8n private, and prune old executions (`EXECUTIONS_DATA_PRUNE=true`,
  `EXECUTIONS_DATA_MAX_AGE=168`).
- **Timeouts:** `check-page` can take 1–2 minutes when confirmation runs happen; its HTTP node
  timeout is 180 s. A failed check doesn't stop the loop; the next page is still checked.
- **Regenerating:** the JSON is generated by `pnpm n8n:generate`
  ([scripts/generate-n8n-workflows.ts](../scripts/generate-n8n-workflows.ts)); a unit test
  fails if the files and the generator disagree. Edit the generator, not the JSON.
