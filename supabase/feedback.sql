-- =====================================================================
-- Comentarios de los usuarios (botón «Enviar comentario» de la web)
-- Cualquiera puede enviar uno; solo las cuentas de vv_admins pueden leerlos y borrarlos.
-- Ejecuta este archivo en Supabase → SQL Editor (también está al final de schema_pro.sql).
-- Para verlos: Table Editor → feedback, o: select * from public.feedback order by created_at desc;
-- =====================================================================
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null default auth.uid(),
  kind text not null default 'otro' check (kind in ('error', 'sugerencia', 'dato', 'otro')),
  message text not null check (char_length(message) between 3 and 4000),
  email text check (email is null or char_length(email) <= 200),
  rc text check (rc is null or char_length(rc) <= 40),
  page text check (page is null or char_length(page) <= 500),
  device text check (device is null or char_length(device) <= 400),
  status text not null default 'nuevo' check (status in ('nuevo', 'visto', 'resuelto'))
);
alter table public.feedback enable row level security;
drop policy if exists "feedback: enviar" on public.feedback;
create policy "feedback: enviar" on public.feedback for insert to anon, authenticated
  with check (status = 'nuevo' and (user_id is null or user_id = auth.uid()));
drop policy if exists "feedback: admins leen" on public.feedback;
create policy "feedback: admins leen" on public.feedback for select to authenticated using (public.is_vv_admin());
drop policy if exists "feedback: admins actualizan" on public.feedback;
create policy "feedback: admins actualizan" on public.feedback for update to authenticated using (public.is_vv_admin()) with check (public.is_vv_admin());
drop policy if exists "feedback: admins borran" on public.feedback;
create policy "feedback: admins borran" on public.feedback for delete to authenticated using (public.is_vv_admin());
grant insert on public.feedback to anon, authenticated;
grant select, update, delete on public.feedback to authenticated;
