-- FincaData · Resumen diario por email
-- Ejecuta este archivo una vez en Supabase → SQL Editor (se puede repetir sin problema).
-- Cada agente guarda aquí si quiere el resumen, a qué hora y su zona de captación.

create table if not exists public.digest_prefs (
  user_id       uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  enabled       boolean not null default false,
  hour          smallint not null default 8 check (hour between 6 and 12),
  zone_lat      double precision check (zone_lat between 26 and 45),
  zone_lng      double precision check (zone_lng between -19 and 5),
  zone_km       real not null default 2 check (zone_km between 0.3 and 15),
  zone_name     text not null default '' check (char_length(zone_name) <= 120),
  include_new   boolean not null default true,
  include_drops boolean not null default true,
  include_buyers boolean not null default true,
  include_agenda boolean not null default true,
  include_market boolean not null default true,
  sent_drops    text[] not null default '{}',
  last_sent_at  timestamptz,
  unsub_token   uuid not null default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.digest_prefs enable row level security;

drop policy if exists digest_prefs_own on public.digest_prefs;
create policy digest_prefs_own on public.digest_prefs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- sent_drops, last_sent_at y unsub_token solo los escribe la función del servidor (service_role)
create or replace function public.digest_prefs_guard()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.sent_drops := '{}'; new.last_sent_at := null; new.unsub_token := gen_random_uuid();
    else
      new.sent_drops := old.sent_drops; new.last_sent_at := old.last_sent_at; new.unsub_token := old.unsub_token;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists digest_prefs_guard on public.digest_prefs;
create trigger digest_prefs_guard before insert or update on public.digest_prefs
  for each row execute function public.digest_prefs_guard();

-- Baja desde el enlace del email (baja.html?d=...)
create or replace function public.unsubscribe_digest(p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update digest_prefs set enabled = false, updated_at = now() where unsub_token = p_token and enabled;
  get diagnostics n = row_count;
  return n > 0 or exists (select 1 from digest_prefs where unsub_token = p_token);
end $$;
revoke all on function public.unsubscribe_digest(uuid) from public;
grant execute on function public.unsubscribe_digest(uuid) to anon, authenticated;
