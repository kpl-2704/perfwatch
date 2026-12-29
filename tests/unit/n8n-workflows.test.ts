import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CREDENTIALS, WORKFLOW_IDS, buildWorkflows } from "../../scripts/generate-n8n-workflows";

type Node = {
  name: string;
  type: string;
  parameters: Record<string, unknown>;
  credentials?: Record<string, { id: string; name: string }>;
  onError?: string;
};
type Wf = {
  id: string;
  name: string;
  nodes: Node[];
  connections: Record<string, { main: { node: string }[][] }>;
  settings: Record<string, unknown>;
};

const built = buildWorkflows() as unknown as Record<string, Wf>;
const onDisk = Object.fromEntries(
  Object.keys(built).map((f) => [
    f,
    JSON.parse(readFileSync(join(__dirname, "../../n8n", f), "utf8")) as Wf,
  ]),
);

describe("n8n workflow files", () => {
  it("match the generator (run `pnpm n8n:generate` after changing it)", () => {
    for (const [file, wf] of Object.entries(built)) {
      expect(onDisk[file], file).toEqual(JSON.parse(JSON.stringify(wf)));
    }
  });

  it("have the PRD's four workflows with stable ids", () => {
    expect(
      Object.values(onDisk)
        .map((w) => w.id)
        .sort(),
    ).toEqual(Object.values(WORKFLOW_IDS).sort());
  });

  it("only connect existing nodes", () => {
    for (const wf of Object.values(onDisk)) {
      const names = new Set(wf.nodes.map((n) => n.name));
      expect(names.size, `${wf.name}: duplicate node names`).toBe(wf.nodes.length);
      for (const [from, c] of Object.entries(wf.connections)) {
        expect(names.has(from), `${wf.name}: ${from}`).toBe(true);
        for (const t of c.main.flat())
          expect(names.has(t.node), `${wf.name}: ${t.node}`).toBe(true);
      }
    }
  });

  it("sign every call to the internal API with the shared-secret credential", () => {
    let calls = 0;
    for (const wf of Object.values(onDisk)) {
      for (const n of wf.nodes) {
        const url = String(n.parameters.url ?? "");
        if (!url.includes("/api/internal/")) continue;
        calls++;
        const headers = (
          n.parameters.headerParameters as { parameters: { name: string; value: string }[] }
        ).parameters;
        expect(headers.map((h) => h.name)).toEqual([
          "x-perfwatch-timestamp",
          "x-perfwatch-signature",
        ]);
        // The node feeding this call is a Crypto HMAC node using the credential.
        const feeder = Object.entries(wf.connections).find(([, c]) =>
          c.main.flat().some((t) => t.node === n.name),
        )?.[0];
        const hmac = wf.nodes.find((x) => x.name === feeder)!;
        expect(hmac.type).toBe("n8n-nodes-base.crypto");
        expect(hmac.parameters).toMatchObject({ action: "hmac", type: "SHA256", encoding: "hex" });
        expect(hmac.credentials).toEqual({ crypto: CREDENTIALS.internalSecret });
      }
    }
    // W1: due-projects; W2: project-pages, check-page, alert-payload, 2× alert-log.
    expect(calls).toBe(6);
  });

  it("verify the run-now webhook's HMAC and freshness before starting W2", () => {
    const w3 = onDisk["w3-run-now.json"]!;
    const hook = w3.nodes.find((n) => n.type === "n8n-nodes-base.webhook")!;
    expect(hook.parameters).toMatchObject({ httpMethod: "POST", responseMode: "responseNode" });
    const check = w3.nodes.find((n) => n.name === "Valid and fresh?")!;
    const cond = JSON.stringify(check.parameters);
    expect(cond).toContain("$json.expected === $json.received_signature");
    expect(cond).toContain("<= 300");
    // Only the "true" branch reaches W2.
    expect(w3.connections["Valid and fresh?"]!.main[0]!.map((t) => t.node)).toEqual([
      "Respond 202",
    ]);
    expect(w3.connections["Valid and fresh?"]!.main[1]!.map((t) => t.node)).toEqual([
      "Respond 401",
    ]);
  });

  it("send W0 error alerts to each admin channel only when it's filled in", () => {
    const w0 = onDisk["w0-error-handler.json"]!;
    const settings = w0.nodes.find((n) => n.name === "Settings")!;
    const fields = Object.fromEntries(
      (
        settings.parameters.assignments as { assignments: { name: string; value: string }[] }
      ).assignments.map((a) => [a.name, a.value]),
    );
    // No placeholder that would fail on every error: empty means "skip".
    expect(fields).toMatchObject({ admin_slack_webhook_url: "", admin_email: "" });
    expect(w0.connections["Settings"]!.main[0]!.map((t) => t.node).sort()).toEqual([
      "Email set up?",
      "Slack set up?",
    ]);
    expect(w0.connections["Slack set up?"]!.main).toEqual([
      [{ node: "Post to admin Slack", type: "main", index: 0 }],
    ]);
    expect(w0.connections["Email set up?"]!.main).toEqual([
      [{ node: "Email admin (Resend)", type: "main", index: 0 }],
    ]);
    const email = w0.nodes.find((n) => n.name === "Email admin (Resend)")!;
    expect(email.parameters.url).toBe("https://api.resend.com/emails");
    expect(email.credentials).toEqual({ httpHeaderAuth: CREDENTIALS.resend });
  });

  it("route errors in W1–W3 to W0", () => {
    for (const wf of Object.values(onDisk)) {
      if (wf.id === WORKFLOW_IDS.w0) continue;
      expect(wf.settings.errorWorkflow, wf.name).toBe(WORKFLOW_IDS.w0);
    }
  });

  it("contain no secrets and only ASCII", () => {
    for (const [file, wf] of Object.entries(onDisk)) {
      const text = readFileSync(join(__dirname, "../../n8n", file), "utf8");
      expect(text, file).not.toMatch(/hooks\.slack\.com\/services\/T[A-Z0-9]{6,}/);
      expect(text, file).not.toMatch(/re_[A-Za-z0-9]{10,}|sb_secret_|AIza/);
      expect(/[^\x00-\x7F]/.test(text), `${file} has non-ASCII`).toBe(false);
      expect(wf.nodes.every((n) => !("hmacSecret" in n.parameters))).toBe(true);
    }
  });
});
