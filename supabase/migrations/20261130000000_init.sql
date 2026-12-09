-- PerfWatch initial schema (PRD §6).
-- Every table has row-level security. Users may only reach rows that belong to
-- projects where projects.owner_id = auth.uid(). Writes to runs, run_resources,
-- deploys, regressions (except status/feedback) and alerts are done by the
-- service role from /api/internal/*, which bypasses RLS.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  site_url text not null,
  check_time time not null default '03:00',
  timezone text not null default 'Asia/Kolkata',
  slack_webhook_url text,          -- write-only for users: see column grants below
  alert_email text,
  github_repo text,                -- 'owner/repo', v1.1
  created_at timestamptz not null default now()
);
create index projects_owner_id_idx on public.projects (owner_id);

create table public.pages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  url text not null,
  label text,
  devices text[] not null default '{mobile}',
  active boolean not null default true,
  unique (project_id, url),
  constraint pages_devices_valid check (
    cardinality(devices) > 0 and devices <@ array['mobile','desktop']::text[]
  )
);

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages(id) on delete cascade,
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
create index runs_page_device_created_idx on public.runs (page_id, device, created_at desc);

create table public.run_resources (
  run_id uuid not null references public.runs(id) on delete cascade,
  url text not null,
  type text not null,              -- script | image | font | stylesheet | document | other
  bytes int not null
);
create index run_resources_run_id_idx on public.run_resources (run_id);

create table public.deploys (      -- v1.1
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  commit_sha text, commit_message text, author text,
  changed_files text[],
  deployed_at timestamptz not null
);
create index deploys_project_deployed_idx on public.deploys (project_id, deployed_at desc);

alter table public.runs
  add constraint runs_deploy_id_fkey foreign key (deploy_id)
  references public.deploys(id) on delete set null;

create table public.regressions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages(id) on delete cascade,
  device text not null check (device in ('mobile','desktop')),
  baseline jsonb not null,         -- metric medians used as baseline
  run_id uuid references public.runs(id) on delete set null,
  deploy_id uuid references public.deploys(id) on delete set null,
  metrics jsonb not null,          -- [{metric, before, after, delta}]
  severity text not null check (severity in ('low','medium','high')),
  ai jsonb,                        -- AIExplanation or null
  ai_status text not null default 'pending' check (ai_status in ('pending','ok','failed')),
  ai_feedback text check (ai_feedback in ('up','down')),
  status text not null default 'open' check (status in ('open','fixed','ignored','auto_resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index regressions_page_device_created_idx
  on public.regressions (page_id, device, created_at desc);
-- Grouping rule (PRD §7.3): at most one open regression per page + device.
create unique index regressions_one_open_per_page_device
  on public.regressions (page_id, device) where status = 'open';

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  regression_id uuid not null references public.regressions(id) on delete cascade,
  kind text not null check (kind in ('regression','recovered')),
  channel text not null check (channel in ('slack','email','telegram','github')),
  ok boolean not null,
  sent_at timestamptz not null default now()
);
create index alerts_regression_id_idx on public.alerts (regression_id);

-- ---------------------------------------------------------------- ownership helpers
-- SECURITY DEFINER so policies on child tables don't re-run RLS on projects/pages
-- for every row. They only answer "does the caller own this?".

create or replace function public.is_project_owner(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.owner_id = (select auth.uid())
  );
$$;

create or replace function public.is_page_owner(p_page_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.pages pg
    join public.projects p on p.id = pg.project_id
    where pg.id = p_page_id and p.owner_id = (select auth.uid())
  );
$$;

create or replace function public.is_run_owner(p_run_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.runs r
    join public.pages pg on pg.id = r.page_id
    join public.projects p on p.id = pg.project_id
    where r.id = p_run_id and p.owner_id = (select auth.uid())
  );
$$;

create or replace function public.is_regression_owner(p_regression_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.regressions rg
    join public.pages pg on pg.id = rg.page_id
    join public.projects p on p.id = pg.project_id
    where rg.id = p_regression_id and p.owner_id = (select auth.uid())
  );
$$;

revoke all on function public.is_project_owner(uuid) from public;
revoke all on function public.is_page_owner(uuid) from public;
revoke all on function public.is_run_owner(uuid) from public;
revoke all on function public.is_regression_owner(uuid) from public;
grant execute on function public.is_project_owner(uuid) to authenticated;
grant execute on function public.is_page_owner(uuid) to authenticated;
grant execute on function public.is_run_owner(uuid) to authenticated;
grant execute on function public.is_regression_owner(uuid) to authenticated;

-- ---------------------------------------------------------------- RLS

alter table public.projects      enable row level security;
alter table public.pages         enable row level security;
alter table public.runs          enable row level security;
alter table public.run_resources enable row level security;
alter table public.deploys       enable row level security;
alter table public.regressions   enable row level security;
alter table public.alerts        enable row level security;

-- projects: full CRUD on own rows
create policy "projects: owner select" on public.projects
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "projects: owner insert" on public.projects
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "projects: owner update" on public.projects
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "projects: owner delete" on public.projects
  for delete to authenticated using (owner_id = (select auth.uid()));

-- pages: full CRUD within own projects
create policy "pages: owner select" on public.pages
  for select to authenticated using (public.is_project_owner(project_id));
create policy "pages: owner insert" on public.pages
  for insert to authenticated with check (public.is_project_owner(project_id));
create policy "pages: owner update" on public.pages
  for update to authenticated
  using (public.is_project_owner(project_id)) with check (public.is_project_owner(project_id));
create policy "pages: owner delete" on public.pages
  for delete to authenticated using (public.is_project_owner(project_id));

-- runs / run_resources / deploys / alerts: read-only for owners
create policy "runs: owner select" on public.runs
  for select to authenticated using (public.is_page_owner(page_id));
create policy "run_resources: owner select" on public.run_resources
  for select to authenticated using (public.is_run_owner(run_id));
create policy "deploys: owner select" on public.deploys
  for select to authenticated using (public.is_project_owner(project_id));
create policy "alerts: owner select" on public.alerts
  for select to authenticated using (public.is_regression_owner(regression_id));

-- regressions: owners read, and may update status / feedback only (column grants)
create policy "regressions: owner select" on public.regressions
  for select to authenticated using (public.is_page_owner(page_id));
create policy "regressions: owner update" on public.regressions
  for update to authenticated
  using (public.is_page_owner(page_id)) with check (public.is_page_owner(page_id));

-- ---------------------------------------------------------------- privileges
-- Supabase grants ALL on public tables to anon/authenticated by default; RLS
-- then filters rows. Tighten to what the dashboard actually needs.

revoke all on public.projects, public.pages, public.runs, public.run_resources,
  public.deploys, public.regressions, public.alerts from anon;

revoke all on public.projects, public.pages, public.runs, public.run_resources,
  public.deploys, public.regressions, public.alerts from authenticated;

-- projects: slack_webhook_url is write-only for users (PRD §10: secrets never
-- returned to the client in full). Read it with the service role and mask it.
-- Consequence: `select('*')` on projects fails for users; list columns.
grant select (id, owner_id, name, site_url, check_time, timezone, alert_email,
              github_repo, created_at)
  on public.projects to authenticated;
grant insert (owner_id, name, site_url, check_time, timezone, slack_webhook_url,
              alert_email, github_repo)
  on public.projects to authenticated;
grant update (name, site_url, check_time, timezone, slack_webhook_url,
              alert_email, github_repo)
  on public.projects to authenticated;
grant delete on public.projects to authenticated;

grant select, insert, update, delete on public.pages to authenticated;

grant select on public.runs, public.run_resources, public.deploys, public.alerts
  to authenticated;

grant select on public.regressions to authenticated;
grant update (status, ai_feedback, resolved_at) on public.regressions to authenticated;

-- service_role keeps its default full access (bypasses RLS).
