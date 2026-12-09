/**
 * Hand-written to match supabase/migrations. Regenerate with
 * `pnpm dlx supabase gen types typescript --local > lib/supabase/database.types.ts`
 * once a Supabase instance is running, and keep the exports below.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Device = "mobile" | "desktop";
export type RunTrigger = "schedule" | "deploy" | "manual" | "confirm";
export type RunStatus = "ok" | "failed";
export type Severity = "low" | "medium" | "high";
export type AiStatus = "pending" | "ok" | "failed";
export type AiFeedback = "up" | "down";
export type RegressionStatus = "open" | "fixed" | "ignored" | "auto_resolved";
export type AlertKind = "regression" | "recovered";
export type AlertChannel = "slack" | "email" | "telegram" | "github";

type Rel<Column extends string, Referenced extends string> = {
  foreignKeyName: `${string}_${Column}_fkey`;
  columns: [Column];
  isOneToOne: false;
  referencedRelation: Referenced;
  referencedColumns: ["id"];
};

type Table<Row, Insert, Relationships extends unknown[] = []> = {
  Row: Row;
  Insert: Insert;
  Update: Partial<Insert>;
  Relationships: Relationships;
};

export type ProjectRow = {
  id: string;
  owner_id: string;
  name: string;
  site_url: string;
  check_time: string;
  timezone: string;
  slack_webhook_url: string | null;
  alert_email: string | null;
  github_repo: string | null;
  created_at: string;
};

export type PageRow = {
  id: string;
  project_id: string;
  url: string;
  label: string | null;
  devices: Device[];
  active: boolean;
};

export type RunRow = {
  id: string;
  page_id: string;
  device: Device;
  trigger: RunTrigger;
  deploy_id: string | null;
  status: RunStatus;
  error: string | null;
  perf_score: number | null;
  lcp_ms: number | null;
  fcp_ms: number | null;
  tbt_ms: number | null;
  si_ms: number | null;
  cls: number | null;
  total_bytes: number | null;
  js_bytes: number | null;
  image_bytes: number | null;
  request_count: number | null;
  failing_audits: Json | null;
  lighthouse_version: string | null;
  created_at: string;
};

export type RunResourceRow = {
  run_id: string;
  url: string;
  type: string;
  bytes: number;
};

export type DeployRow = {
  id: string;
  project_id: string;
  commit_sha: string | null;
  commit_message: string | null;
  author: string | null;
  changed_files: string[] | null;
  deployed_at: string;
};

export type RegressionRow = {
  id: string;
  page_id: string;
  device: Device;
  baseline: Json;
  run_id: string | null;
  deploy_id: string | null;
  metrics: Json;
  severity: Severity;
  ai: Json | null;
  ai_status: AiStatus;
  ai_feedback: AiFeedback | null;
  status: RegressionStatus;
  created_at: string;
  resolved_at: string | null;
};

export type AlertRow = {
  id: string;
  regression_id: string;
  kind: AlertKind;
  channel: AlertChannel;
  ok: boolean;
  sent_at: string;
};

type WithDefaults<Row, Required extends keyof Row> = Pick<Row, Required> &
  Partial<Omit<Row, Required>>;

export type Database = {
  public: {
    Tables: {
      projects: Table<ProjectRow, WithDefaults<ProjectRow, "owner_id" | "name" | "site_url">>;
      pages: Table<
        PageRow,
        WithDefaults<PageRow, "project_id" | "url">,
        [Rel<"project_id", "projects">]
      >;
      runs: Table<
        RunRow,
        WithDefaults<RunRow, "page_id" | "device" | "trigger" | "status">,
        [Rel<"page_id", "pages">, Rel<"deploy_id", "deploys">]
      >;
      run_resources: Table<RunResourceRow, RunResourceRow, [Rel<"run_id", "runs">]>;
      deploys: Table<
        DeployRow,
        WithDefaults<DeployRow, "project_id" | "deployed_at">,
        [Rel<"project_id", "projects">]
      >;
      regressions: Table<
        RegressionRow,
        WithDefaults<RegressionRow, "page_id" | "device" | "baseline" | "metrics" | "severity">,
        [Rel<"page_id", "pages">, Rel<"run_id", "runs">, Rel<"deploy_id", "deploys">]
      >;
      alerts: Table<
        AlertRow,
        WithDefaults<AlertRow, "regression_id" | "kind" | "channel" | "ok">,
        [Rel<"regression_id", "regressions">]
      >;
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
