/**
 * pnpm n8n:generate
 *
 * Generates the importable n8n workflows in /n8n (PRD §8) for n8n 2.x. The
 * JSON is generated rather than hand-written so the ~50 nodes stay consistent
 * (every internal call is signed the same way) and reviewable as code.
 * Node parameter keys and versions come from n8n-nodes-base 2.50.8.
 *
 * Signing: n8n's Crypto node (HMAC-SHA256, hex) with an n8n "Crypto"
 * credential holding INTERNAL_API_SECRET, instead of a Code node. This needs
 * no NODE_FUNCTION_ALLOW_BUILTIN / env-access settings and keeps the secret in
 * n8n's encrypted credential store. String signed: `${timestamp}.${body}`,
 * matching lib/security/internal-auth.ts.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ------------------------------------------------------------------ ids

export const WORKFLOW_IDS = {
  w0: "PwW0ErrorHandler",
  w1: "PwW1Scheduler000",
  w2: "PwW2CheckProject",
  w3: "PwW3RunNowHook00",
} as const;

export const CREDENTIALS = {
  internalSecret: { id: "PwCryptoSecret01", name: "PerfWatch internal API secret" },
  resend: { id: "PwResendApiKey01", name: "Resend API key" },
} as const;

const RUN_NOW_PATH = "perfwatch-run-now";

/** Stable UUID-shaped id from a seed, so regenerating doesn't churn the files. */
function uuid(seed: string): string {
  const h = createHash("sha1").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ------------------------------------------------------------------ builders

type Node = {
  parameters: Record<string, unknown>;
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  credentials?: Record<string, { id: string; name: string }>;
  webhookId?: string;
  onError?: "continueRegularOutput";
  notes?: string;
  notesInFlow?: boolean;
};

class Workflow {
  nodes: Node[] = [];
  connections: Record<string, { main: { node: string; type: "main"; index: number }[][] }> = {};
  constructor(
    readonly id: string,
    readonly name: string,
  ) {}

  add(
    name: string,
    type: string,
    typeVersion: number,
    position: [number, number],
    parameters: Record<string, unknown>,
    extra: Partial<Node> = {},
  ): string {
    this.nodes.push({
      parameters,
      id: uuid(`${this.id}:${name}`),
      name,
      type,
      typeVersion,
      position,
      ...extra,
    });
    return name;
  }

  connect(from: string, to: string, output = 0) {
    const main = (this.connections[from] ??= { main: [] }).main;
    while (main.length <= output) main.push([]);
    main[output]!.push({ node: to, type: "main", index: 0 });
  }

  chain(...names: string[]) {
    for (let i = 1; i < names.length; i++) this.connect(names[i - 1]!, names[i]!);
  }

  toJSON(settings: Record<string, unknown>) {
    for (const [from, c] of Object.entries(this.connections)) {
      if (!this.nodes.some((n) => n.name === from))
        throw new Error(`${this.name}: unknown node ${from}`);
      for (const out of c.main) {
        for (const t of out) {
          if (!this.nodes.some((n) => n.name === t.node)) {
            throw new Error(`${this.name}: unknown node ${t.node}`);
          }
        }
      }
    }
    return {
      id: this.id,
      name: this.name,
      nodes: this.nodes,
      connections: this.connections,
      active: false,
      settings: { executionOrder: "v1", ...settings },
      pinData: {},
      meta: { templateCredsSetupCompleted: false },
      tags: [],
    };
  }
}

const expr = (js: string) => `={{ ${js} }}`;

function setNode(fields: Record<string, { value: string; type?: string }>, keepOthers: boolean) {
  return {
    mode: "manual",
    assignments: {
      assignments: Object.entries(fields).map(([name, f]) => ({
        id: uuid(`set:${name}:${f.value}`),
        name,
        value: f.value,
        type: f.type ?? "string",
      })),
    },
    includeOtherFields: keepOthers,
    options: {},
  };
}

function ifNode(conditionJs: string, seed: string) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [
        {
          id: uuid(`if:${seed}`),
          leftValue: expr(conditionJs),
          rightValue: "",
          operator: { type: "boolean", operation: "true", singleValue: true },
        },
      ],
      combinator: "and",
    },
    options: {},
  };
}

const NOW_SECONDS = "Math.floor(Date.now() / 1000)";

/**
 * Adds a signed call to the PerfWatch internal API: Set (body + string to
 * sign) → Crypto (HMAC) → HTTP Request. Returns [first, last] node names.
 * `bodyJs` is a JS expression producing the JSON *string* to send ("" for GET).
 */
function signedCall(
  wf: Workflow,
  label: string,
  x: number,
  y: number,
  opts: {
    method: "GET" | "POST";
    urlJs: string;
    bodyJs: string;
    timeoutMs: number;
    continueOnError?: boolean;
  },
): [string, string] {
  const build = wf.add(
    `${label}: sign`,
    "n8n-nodes-base.set",
    3.4,
    [x, y],
    setNode(
      {
        body: { value: expr(opts.bodyJs) },
        // `${timestamp}.${body}`; the timestamp is read back from before the first dot.
        to_sign: { value: expr(`${NOW_SECONDS} + '.' + (${opts.bodyJs})`) },
      },
      true,
    ),
  );
  const hmac = wf.add(
    `${label}: HMAC`,
    "n8n-nodes-base.crypto",
    2,
    [x + 220, y],
    {
      action: "hmac",
      type: "SHA256",
      value: expr("$json.to_sign"),
      dataPropertyName: "signature",
      encoding: "hex",
    },
    { credentials: { crypto: CREDENTIALS.internalSecret } },
  );
  const params: Record<string, unknown> = {
    method: opts.method,
    url: expr(opts.urlJs),
    sendHeaders: true,
    headerParameters: {
      parameters: [
        { name: "x-perfwatch-timestamp", value: expr("$json.to_sign.split('.')[0]") },
        { name: "x-perfwatch-signature", value: expr("$json.signature") },
      ],
    },
    options: { timeout: opts.timeoutMs },
  };
  if (opts.method === "POST") {
    Object.assign(params, {
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: expr("$json.body"),
    });
  }
  const call = wf.add(
    label,
    "n8n-nodes-base.httpRequest",
    4.2,
    [x + 440, y],
    params,
    opts.continueOnError ? { onError: "continueRegularOutput" } : {},
  );
  wf.chain(build, hmac, call);
  return [build, call];
}

/**
 * Resend's test sender: works without a verified domain, but Resend then only
 * delivers to the email address of the Resend account itself.
 */
const DEFAULT_EMAIL_FROM = "PerfWatch <onboarding@resend.dev>";

const SETTINGS_NOTE =
  "Edit after import: app_url is your PerfWatch URL (no trailing slash), e.g. https://perfwatch.example.com";

// ------------------------------------------------------------------ W0: error handler

function w0() {
  const wf = new Workflow(WORKFLOW_IDS.w0, "PerfWatch W0 - Error alerts");
  const trigger = wf.add("Error Trigger", "n8n-nodes-base.errorTrigger", 1, [0, 0], {});
  const settings = wf.add(
    "Settings",
    "n8n-nodes-base.set",
    3.4,
    [220, 0],
    setNode(
      {
        admin_slack_webhook_url: { value: "" },
        admin_email: { value: "" },
        email_from: { value: DEFAULT_EMAIL_FROM },
      },
      true,
    ),
    {
      notes:
        "Edit after import: fill in admin_slack_webhook_url (your own Slack incoming webhook), admin_email, or both. Empty ones are skipped. Email uses the Resend credential.",
      notesInFlow: true,
    },
  );
  const failure =
    "'PerfWatch n8n workflow \"' + ($json.workflow?.name ?? 'unknown') + '\" failed at node \"' + " +
    "($json.execution?.lastNodeExecuted ?? 'unknown') + '\": ' + ($json.execution?.error?.message ?? 'no message') + " +
    "($json.execution?.url ? '\\n' + $json.execution.url : '')";

  const slackOn = wf.add(
    "Slack set up?",
    "n8n-nodes-base.if",
    2.2,
    [440, -100],
    ifNode("Boolean($json.admin_slack_webhook_url)", "w0-slack-on"),
  );
  const post = wf.add("Post to admin Slack", "n8n-nodes-base.httpRequest", 4.2, [660, -100], {
    method: "POST",
    url: expr("$json.admin_slack_webhook_url"),
    sendBody: true,
    contentType: "json",
    specifyBody: "json",
    jsonBody: expr(`JSON.stringify({ text: ':warning: ' + ${failure} })`),
    options: { timeout: 15000 },
  });
  const emailOn = wf.add(
    "Email set up?",
    "n8n-nodes-base.if",
    2.2,
    [440, 100],
    ifNode("Boolean($json.admin_email)", "w0-email-on"),
  );
  const email = wf.add(
    "Email admin (Resend)",
    "n8n-nodes-base.httpRequest",
    4.2,
    [660, 100],
    {
      method: "POST",
      url: "https://api.resend.com/emails",
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendBody: true,
      contentType: "json",
      specifyBody: "json",
      jsonBody: expr(
        `JSON.stringify({ from: $json.email_from, to: [$json.admin_email], subject: 'PerfWatch: n8n workflow failed', text: ${failure} })`,
      ),
      options: { timeout: 15000 },
    },
    { credentials: { httpHeaderAuth: CREDENTIALS.resend } },
  );
  wf.connect(trigger, settings);
  wf.connect(settings, slackOn);
  wf.connect(settings, emailOn);
  wf.connect(slackOn, post, 0);
  wf.connect(emailOn, email, 0);
  return wf.toJSON({});
}

// ------------------------------------------------------------------ W1: scheduler

function w1() {
  const wf = new Workflow(WORKFLOW_IDS.w1, "PerfWatch W1 - Daily scheduler");
  const schedule = wf.add("Every 15 minutes", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 0], {
    rule: { interval: [{ field: "minutes", minutesInterval: 15 }] },
  });
  const settings = wf.add(
    "Settings",
    "n8n-nodes-base.set",
    3.4,
    [220, 0],
    setNode({ app_url: { value: "http://localhost:3000" } }, false),
    { notes: SETTINGS_NOTE, notesInFlow: true },
  );
  const [due0, due] = signedCall(wf, "Get due projects", 440, 0, {
    method: "GET",
    urlJs: "$('Settings').first().json.app_url + '/api/internal/due-projects?window=15'",
    bodyJs: "''",
    timeoutMs: 30000,
  });
  const input = wf.add(
    "Project input",
    "n8n-nodes-base.set",
    3.4,
    [1100, 0],
    setNode(
      { project_id: { value: expr("$json.project_id") }, trigger: { value: "schedule" } },
      false,
    ),
  );
  const run = wf.add("Check project (W2)", "n8n-nodes-base.executeWorkflow", 1.2, [1320, 0], {
    source: "database",
    workflowId: { __rl: true, value: WORKFLOW_IDS.w2, mode: "id" },
    mode: "each",
    options: { waitForSubWorkflow: false },
  });
  wf.chain(schedule, settings, due0);
  wf.chain(due, input, run);
  return wf.toJSON({ errorWorkflow: WORKFLOW_IDS.w0 });
}

// ------------------------------------------------------------------ W2: check project

function w2() {
  const wf = new Workflow(WORKFLOW_IDS.w2, "PerfWatch W2 - Check project");
  const S = "$('Settings').first().json";
  const trigger = wf.add(
    "When called by W1/W3",
    "n8n-nodes-base.executeWorkflowTrigger",
    1.1,
    [0, 300],
    {
      inputSource: "passthrough",
    },
  );
  const settings = wf.add(
    "Settings",
    "n8n-nodes-base.set",
    3.4,
    [220, 300],
    setNode(
      {
        app_url: { value: "http://localhost:3000" },
        email_from: { value: DEFAULT_EMAIL_FROM },
      },
      true,
    ),
    {
      notes: `${SETTINGS_NOTE}. email_from: the default Resend test sender only delivers to your own Resend account email; use a sender on a domain verified in Resend to email anyone else.`,
      notesInFlow: true,
    },
  );
  const [pages0, pages] = signedCall(wf, "Get project pages", 440, 300, {
    method: "GET",
    urlJs: `${S}.app_url + '/api/internal/project-pages?project_id=' + encodeURIComponent(${S}.project_id)`,
    bodyJs: "''",
    timeoutMs: 30000,
  });
  const loop = wf.add("For each page", "n8n-nodes-base.splitInBatches", 3, [1100, 300], {
    batchSize: 1,
    options: {},
  });
  const done = wf.add("Done", "n8n-nodes-base.noOp", 1, [1320, 120], {});

  const checkBody =
    `JSON.stringify(Object.assign({ page_id: $json.page_id, device: $json.device, trigger: ${S}.trigger || 'schedule' }, ` +
    `${S}.deploy_id ? { deploy_id: ${S}.deploy_id } : {}))`;
  const [check0, check] = signedCall(wf, "Check page", 1320, 300, {
    method: "POST",
    urlJs: `${S}.app_url + '/api/internal/check-page'`,
    bodyJs: checkBody,
    timeoutMs: 180000,
    continueOnError: true,
  });
  const wait = wf.add("Wait 1 s", "n8n-nodes-base.wait", 1.1, [1980, 300], {
    resume: "timeInterval",
    amount: 1,
    unit: "seconds",
  });
  wf.nodes.at(-1)!.webhookId = uuid(`${WORKFLOW_IDS.w2}:wait`);
  const hasAlert = wf.add(
    "Alert to send?",
    "n8n-nodes-base.if",
    2.2,
    [2200, 300],
    ifNode("Boolean($json.alert && $json.regression_id)", "has-alert"),
  );

  const alertRef = "$('Alert to send?').item.json";
  const [payload0, payload] = signedCall(wf, "Get alert payload", 2420, 200, {
    method: "POST",
    urlJs: `${S}.app_url + '/api/internal/alert-payload'`,
    bodyJs: `JSON.stringify({ regression_id: $json.regression_id, kind: $json.alert.kind })`,
    timeoutMs: 30000,
  });
  const P = "$('Get alert payload').item.json";

  // Slack
  const slackOn = wf.add(
    "Slack set up?",
    "n8n-nodes-base.if",
    2.2,
    [3080, 200],
    ifNode(`Boolean(${P}.to && ${P}.to.slack_webhook_url)`, "slack-on"),
  );
  const slack = wf.add(
    "Send Slack alert",
    "n8n-nodes-base.httpRequest",
    4.2,
    [3300, 100],
    {
      method: "POST",
      url: expr(`${P}.to.slack_webhook_url`),
      sendBody: true,
      contentType: "json",
      specifyBody: "json",
      jsonBody: expr(`JSON.stringify(${P}.slack)`),
      options: { timeout: 15000 },
    },
    { onError: "continueRegularOutput" },
  );
  const logBody = (channel: string) =>
    `JSON.stringify({ regression_id: ${alertRef}.regression_id, kind: ${alertRef}.alert.kind, channel: '${channel}', ok: !$json.error })`;
  const [logSlack0, logSlack] = signedCall(wf, "Log Slack delivery", 3520, 100, {
    method: "POST",
    urlJs: `${S}.app_url + '/api/internal/alert-log'`,
    bodyJs: logBody("slack"),
    timeoutMs: 30000,
    continueOnError: true,
  });

  // Email (Resend)
  const emailOn = wf.add(
    "Email set up?",
    "n8n-nodes-base.if",
    2.2,
    [4180, 300],
    ifNode(`Boolean(${P}.to && ${P}.to.email)`, "email-on"),
  );
  const email = wf.add(
    "Send email (Resend)",
    "n8n-nodes-base.httpRequest",
    4.2,
    [4400, 200],
    {
      method: "POST",
      url: "https://api.resend.com/emails",
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendBody: true,
      contentType: "json",
      specifyBody: "json",
      jsonBody: expr(
        `JSON.stringify({ from: ${S}.email_from, to: [${P}.to.email], subject: ${P}.email.subject, html: ${P}.email.html, text: ${P}.email.text })`,
      ),
      options: { timeout: 15000 },
    },
    { onError: "continueRegularOutput", credentials: { httpHeaderAuth: CREDENTIALS.resend } },
  );
  const [logEmail0, logEmail] = signedCall(wf, "Log email delivery", 4620, 200, {
    method: "POST",
    urlJs: `${S}.app_url + '/api/internal/alert-log'`,
    bodyJs: logBody("email"),
    timeoutMs: 30000,
    continueOnError: true,
  });

  wf.chain(trigger, settings, pages0);
  wf.connect(pages, loop);
  wf.connect(loop, done, 0); // "done" output
  wf.connect(loop, check0, 1); // "loop" output
  wf.chain(check, wait, hasAlert);
  wf.connect(hasAlert, payload0, 0);
  wf.connect(hasAlert, loop, 1);
  wf.connect(payload, slackOn);
  wf.connect(slackOn, slack, 0);
  wf.connect(slackOn, emailOn, 1);
  wf.connect(slack, logSlack0);
  wf.connect(logSlack, emailOn);
  wf.connect(emailOn, email, 0);
  wf.connect(emailOn, loop, 1);
  wf.connect(email, logEmail0);
  wf.connect(logEmail, loop);

  return wf.toJSON({ errorWorkflow: WORKFLOW_IDS.w0, callerPolicy: "workflowsFromSameOwner" });
}

// ------------------------------------------------------------------ W3: run-now webhook

function w3() {
  const wf = new Workflow(WORKFLOW_IDS.w3, "PerfWatch W3 - Run now webhook");
  const hook = wf.add(
    "Run now webhook",
    "n8n-nodes-base.webhook",
    2,
    [0, 0],
    { httpMethod: "POST", path: RUN_NOW_PATH, responseMode: "responseNode", options: {} },
    { webhookId: uuid(`${WORKFLOW_IDS.w3}:webhook`) },
  );
  // The app signs JSON.stringify({ project_id }); n8n parses the body, and
  // JSON.stringify of that one-key object reproduces the exact bytes.
  const toSign = wf.add(
    "String to sign",
    "n8n-nodes-base.set",
    3.4,
    [220, 0],
    setNode(
      {
        ts: { value: expr("String($json.headers['x-perfwatch-timestamp'] ?? '')") },
        received_signature: {
          value: expr("String($json.headers['x-perfwatch-signature'] ?? '').toLowerCase()"),
        },
        project_id: { value: expr("String($json.body?.project_id ?? '')") },
        to_sign: {
          value: expr(
            "String($json.headers['x-perfwatch-timestamp'] ?? '') + '.' + JSON.stringify($json.body)",
          ),
        },
      },
      false,
    ),
  );
  const hmac = wf.add(
    "Expected HMAC",
    "n8n-nodes-base.crypto",
    2,
    [440, 0],
    {
      action: "hmac",
      type: "SHA256",
      value: expr("$json.to_sign"),
      dataPropertyName: "expected",
      encoding: "hex",
    },
    { credentials: { crypto: CREDENTIALS.internalSecret } },
  );
  const valid = wf.add(
    "Valid and fresh?",
    "n8n-nodes-base.if",
    2.2,
    [660, 0],
    ifNode(
      `$json.received_signature.length === 64 && $json.expected === $json.received_signature && ` +
        `Math.abs(${NOW_SECONDS} - Number($json.ts)) <= 300 && /^[0-9a-f-]{36}$/i.test($json.project_id)`,
      "valid",
    ),
  );
  const ok = wf.add("Respond 202", "n8n-nodes-base.respondToWebhook", 1.1, [880, -100], {
    respondWith: "json",
    responseBody: '{\n  "accepted": true\n}',
    options: { responseCode: 202 },
  });
  const deny = wf.add("Respond 401", "n8n-nodes-base.respondToWebhook", 1.1, [880, 100], {
    respondWith: "json",
    responseBody: '{\n  "error": "Unauthorized"\n}',
    options: { responseCode: 401 },
  });
  const input = wf.add(
    "Project input",
    "n8n-nodes-base.set",
    3.4,
    [1100, -100],
    setNode(
      {
        project_id: { value: expr("$('Valid and fresh?').item.json.project_id") },
        trigger: { value: "manual" },
      },
      false,
    ),
  );
  const run = wf.add("Check project (W2)", "n8n-nodes-base.executeWorkflow", 1.2, [1320, -100], {
    source: "database",
    workflowId: { __rl: true, value: WORKFLOW_IDS.w2, mode: "id" },
    mode: "once",
    options: { waitForSubWorkflow: false },
  });
  wf.chain(hook, toSign, hmac, valid);
  wf.connect(valid, ok, 0);
  wf.connect(valid, deny, 1);
  wf.chain(ok, input, run);
  return wf.toJSON({ errorWorkflow: WORKFLOW_IDS.w0 });
}

// ------------------------------------------------------------------ write

export function buildWorkflows() {
  return {
    "w0-error-handler.json": w0(),
    "w1-daily-scheduler.json": w1(),
    "w2-check-project.json": w2(),
    "w3-run-now.json": w3(),
  };
}

if (process.argv[1]?.includes("generate-n8n-workflows")) {
  const dir = join(process.cwd(), "n8n");
  mkdirSync(dir, { recursive: true });
  for (const [file, wf] of Object.entries(buildWorkflows())) {
    writeFileSync(join(dir, file), JSON.stringify(wf, null, 2) + "\n");
    console.log(`wrote n8n/${file} (${wf.nodes.length} nodes)`);
  }
}
