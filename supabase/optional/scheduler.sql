-- Built-in scheduler (optional): Supabase calls the app every 15 minutes, so
-- daily checks and alerts work without n8n. Use this OR n8n W1, not both.
--
-- `node scripts/scheduler-sql.mjs https://your-app.vercel.app` copies this
-- script to the clipboard with both values filled in; paste it into the
-- Supabase SQL editor and run it. Never commit a filled-in copy. Safe to re-run.
--
-- To stop it: select cron.unschedule('perfwatch-scheduler');

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- The two values, encrypted in Supabase Vault.
do $$
declare
  v record;
  existing uuid;
begin
  for v in
    select * from (values
      ('perfwatch_app_url', '__APP_URL__'),
      ('perfwatch_internal_api_secret', '__INTERNAL_API_SECRET__')
    ) as t(name, value)
  loop
    if v.value like '\_\_%' then
      raise exception 'Fill in % first (see the top of this script)', v.name;
    end if;
    select id into existing from vault.secrets where name = v.name;
    if existing is null then
      perform vault.create_secret(v.value, v.name);
    else
      perform vault.update_secret(existing, v.value);
    end if;
  end loop;
end $$;

-- `private` isn't exposed by the Supabase API, and only the owner may call this.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Signs the request like lib/security/internal-auth.ts:
-- hex HMAC-SHA256 of `${timestamp}.${body}`.
create or replace function private.perfwatch_tick()
returns bigint
language plpgsql set search_path = ''
as $$
declare
  app_url text;
  secret text;
  body jsonb := '{}'::jsonb;
  ts text := floor(extract(epoch from clock_timestamp()))::bigint::text;
begin
  select decrypted_secret into app_url
    from vault.decrypted_secrets where name = 'perfwatch_app_url';
  select decrypted_secret into secret
    from vault.decrypted_secrets where name = 'perfwatch_internal_api_secret';
  return net.http_post(
    url := app_url || '/api/internal/scheduler-tick',
    body := body,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-perfwatch-timestamp', ts,
      'x-perfwatch-signature',
        encode(extensions.hmac(ts || '.' || body::text, secret, 'sha256'), 'hex')
    ),
    timeout_milliseconds := 30000
  );
end $$;
revoke all on function private.perfwatch_tick() from public, anon, authenticated;

-- Same name = replaced, so re-running doesn't create a second timer.
select cron.schedule('perfwatch-scheduler', '*/15 * * * *', 'select private.perfwatch_tick()');

-- One call now, as a test.
select private.perfwatch_tick() as test_request_id;
