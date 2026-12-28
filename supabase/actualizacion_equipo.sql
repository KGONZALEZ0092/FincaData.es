-- Actualización: caché compartida, notas y fotos, equipo, uso del piloto y datos del Catastro por zonas.
-- Ejecutar entero en Supabase → SQL Editor. Se puede repetir sin problema.
-- =============================================================================
-- Caché compartida de consultas al Catastro y otros servicios oficiales
-- Lo que consulta un agente sirve a los demás (datos públicos; solo usuarios con sesión).
-- =============================================================================
create table if not exists public.cat_cache (
  k          text primary key check (char_length(k) <= 600),
  body       text not null check (char_length(body) <= 300000),
  fetched_at timestamptz not null default now()
);
alter table public.cat_cache enable row level security;
drop policy if exists "cat_cache: leer" on public.cat_cache;
create policy "cat_cache: leer" on public.cat_cache for select to authenticated using (true);
drop policy if exists "cat_cache: guardar" on public.cat_cache;
create policy "cat_cache: guardar" on public.cat_cache for insert to authenticated with check (true);
drop policy if exists "cat_cache: actualizar" on public.cat_cache;
create policy "cat_cache: actualizar" on public.cat_cache for update to authenticated using (true) with check (true);
grant select, insert, update on public.cat_cache to authenticated;

-- =============================================================================
-- Notas, estado, recordatorio y fotos del agente por parcela; comentarios del equipo
-- Las notas se comparten con la agencia salvo que el agente las marque como privadas.
-- =============================================================================
create or replace function public.my_team_user_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct m2.user_id from agency_members m1 join agency_members m2 on m2.agency_id = m1.agency_id
  where m1.user_id = auth.uid()
$$;
revoke all on function public.my_team_user_ids() from public, anon;
grant execute on function public.my_team_user_ids() to authenticated;

create table if not exists public.parcel_notes (
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rc         text not null check (char_length(rc) between 14 and 20),
  title      text not null default '' check (char_length(title) <= 300),
  lat        double precision check (lat is null or lat between -90 and 90),
  lng        double precision check (lng is null or lng between -180 and 180),
  notes      text not null default '' check (char_length(notes) <= 20000),
  status     text not null default 'sin_contactar'
             check (status in ('sin_contactar', 'contactado', 'interesado', 'captado', 'descartado')),
  remind_on  date,
  photos     jsonb not null default '[]'::jsonb,
  shared     boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (owner_id, rc)
);
alter table public.parcel_notes enable row level security;
drop policy if exists "parcel_notes: ver propias o del equipo" on public.parcel_notes;
create policy "parcel_notes: ver propias o del equipo" on public.parcel_notes for select to authenticated
  using (owner_id = auth.uid() or (shared and owner_id in (select public.my_team_user_ids())));
drop policy if exists "parcel_notes: escribir propias" on public.parcel_notes;
create policy "parcel_notes: escribir propias" on public.parcel_notes for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on public.parcel_notes to authenticated;

create table if not exists public.parcel_comments (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rc         text not null check (char_length(rc) between 14 and 20),
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists parcel_comments_rc on public.parcel_comments (rc, created_at desc);
alter table public.parcel_comments enable row level security;
drop policy if exists "parcel_comments: ver del equipo" on public.parcel_comments;
create policy "parcel_comments: ver del equipo" on public.parcel_comments for select to authenticated
  using (owner_id = auth.uid() or owner_id in (select public.my_team_user_ids()));
drop policy if exists "parcel_comments: escribir propios" on public.parcel_comments;
create policy "parcel_comments: escribir propios" on public.parcel_comments for insert to authenticated
  with check (owner_id = auth.uid());
drop policy if exists "parcel_comments: borrar propios" on public.parcel_comments;
create policy "parcel_comments: borrar propios" on public.parcel_comments for delete to authenticated
  using (owner_id = auth.uid());
grant select, insert, delete on public.parcel_comments to authenticated;

-- Las fichas guardadas y el seguimiento también los ve el equipo
drop policy if exists "saved_fichas: ver del equipo" on public.saved_fichas;
create policy "saved_fichas: ver del equipo" on public.saved_fichas for select to authenticated
  using (owner_id in (select public.my_team_user_ids()));

-- Fotos de las visitas (privadas: el agente y su equipo)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('parcel-photos', 'parcel-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "parcel-photos: subir en carpeta propia" on storage.objects;
create policy "parcel-photos: subir en carpeta propia" on storage.objects for insert to authenticated
  with check (bucket_id = 'parcel-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "parcel-photos: ver propias o del equipo" on storage.objects;
create policy "parcel-photos: ver propias o del equipo" on storage.objects for select to authenticated
  using (bucket_id = 'parcel-photos' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (storage.foldername(name))[1] in (select u::text from public.my_team_user_ids() u)));
drop policy if exists "parcel-photos: borrar propias" on storage.objects;
create policy "parcel-photos: borrar propias" on storage.objects for delete to authenticated
  using (bucket_id = 'parcel-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Nombre de los compañeros (para firmar notas y comentarios)
create or replace function public.team_names()
returns table (user_id uuid, name text)
language sql stable security definer set search_path = public as $$
  select u, coalesce(nullif(p.name, ''), split_part(au.email, '@', 1))
  from public.my_team_user_ids() u
  left join agent_profiles p on p.user_id = u
  left join auth.users au on au.id = u
$$;
revoke all on function public.team_names() from public, anon;
grant execute on function public.team_names() to authenticated;

-- =============================================================================
-- Uso de la herramienta por las cuentas del piloto (solo lo ve el administrador de FincaData)
-- =============================================================================
create table if not exists public.usage_events (
  id      bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at      timestamptz not null default now(),
  name    text not null check (char_length(name) between 1 and 60),
  detail  text check (detail is null or char_length(detail) <= 80),
  device  text check (device in ('movil', 'tableta', 'escritorio'))
);
create index if not exists usage_events_at on public.usage_events (at desc);
alter table public.usage_events enable row level security;
drop policy if exists "usage_events: registrar el propio" on public.usage_events;
create policy "usage_events: registrar el propio" on public.usage_events for insert to authenticated
  with check (user_id = auth.uid());
grant insert on public.usage_events to authenticated;

create or replace function public.admin_usage_users(p_days int default 30)
returns table (user_id uuid, email text, name text, agency text, last_at timestamptz, days_active bigint,
               events bigint, fichas bigint, informes bigint, top text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_vv_admin() then raise exception 'Solo el administrador de FincaData'; end if;
  return query
  select au.id, au.email::text, coalesce(p.name, ''), coalesce(a.name, ''),
         max(e.at), count(distinct date_trunc('day', e.at)), count(e.id),
         count(e.id) filter (where e.name = 'ficha'), count(e.id) filter (where e.name like 'informe%'),
         (select string_agg(x.d, ', ') from (select coalesce(e2.detail, e2.name) d from usage_events e2
            where e2.user_id = au.id and e2.at > now() - make_interval(days => p_days) and e2.name = 'boton'
            group by 1 order by count(*) desc limit 4) x)
  from auth.users au
  left join usage_events e on e.user_id = au.id and e.at > now() - make_interval(days => p_days)
  left join agent_profiles p on p.user_id = au.id
  left join agency_members m on m.user_id = au.id
  left join agencies a on a.id = m.agency_id
  group by au.id, au.email, p.name, a.name
  order by max(e.at) desc nulls last;
end $$;

create or replace function public.admin_usage_features(p_days int default 30)
returns table (name text, detail text, events bigint, users bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_vv_admin() then raise exception 'Solo el administrador de FincaData'; end if;
  return query
  select e.name, coalesce(e.detail, ''), count(*), count(distinct e.user_id)
  from usage_events e where e.at > now() - make_interval(days => p_days)
  group by 1, 2 order by 3 desc limit 200;
end $$;
revoke all on function public.admin_usage_users(int) from public, anon;
revoke all on function public.admin_usage_features(int) from public, anon;
grant execute on function public.admin_usage_users(int) to authenticated;
grant execute on function public.admin_usage_features(int) to authenticated;

-- =============================================================================
-- Datos del Catastro por zonas (teselas de 0,01°): los descarga el administrador desde su navegador
-- (el Catastro solo acepta conexiones desde España) y los usan todos los agentes para abrir las fichas al instante.
-- =============================================================================
create table if not exists public.cat_tiles (
  k          text primary key check (k ~ '^-?[0-9]+_-?[0-9]+$'),
  data       text not null check (char_length(data) <= 4000000),
  updated_at timestamptz not null default now()
);
alter table public.cat_tiles enable row level security;
drop policy if exists "cat_tiles: leer" on public.cat_tiles;
create policy "cat_tiles: leer" on public.cat_tiles for select to authenticated using (true);
drop policy if exists "cat_tiles: el administrador guarda" on public.cat_tiles;
create policy "cat_tiles: el administrador guarda" on public.cat_tiles for all to authenticated
  using (public.is_vv_admin()) with check (public.is_vv_admin());
grant select, insert, update, delete on public.cat_tiles to authenticated;
