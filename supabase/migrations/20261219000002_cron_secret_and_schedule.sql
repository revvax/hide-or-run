create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Geheimnis nur im Vault; die Edge Function prüft es über cron_secret_matches().
select vault.create_secret(
  encode(extensions.gen_random_bytes(24), 'hex'),
  'hor_cron_secret',
  'Authentifiziert den Cron-Aufruf von game-resolve'
)
where not exists (select 1 from vault.secrets where name = 'hor_cron_secret');

create function public.cron_secret_matches(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from vault.decrypted_secrets ds
    where ds.name = 'hor_cron_secret' and ds.decrypted_secret = p_secret
  );
$$;
revoke all on function public.cron_secret_matches(text) from public, anon, authenticated;
grant execute on function public.cron_secret_matches(text) to service_role;

-- 12:00 und 20:00 Uhr Berlin = 10/11 bzw. 18/19 Uhr UTC (Sommer-/Winterzeit).
-- Die Funktion wertet nur Partien aus, deren next_resolve_at erreicht ist.
select cron.schedule(
  'hor-resolve-rounds',
  '0 10,11,18,19 * * *',
  $$select net.http_post(
      url := 'https://zdwxuzwfhqikltvnpzli.supabase.co/functions/v1/game-resolve',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'hor_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    )$$
);
-- Nachholen, falls ein Lauf ausgefallen ist.
select cron.schedule(
  'hor-resolve-catchup',
  '*/10 * * * *',
  $$select net.http_post(
      url := 'https://zdwxuzwfhqikltvnpzli.supabase.co/functions/v1/game-resolve',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'hor_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    )$$
);
