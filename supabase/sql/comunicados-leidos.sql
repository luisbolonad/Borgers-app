-- Qué comunicados ha leído cada usuario. Así se conserva al cambiar de celular o volver a entrar.
create table if not exists public.comunicados_leidos (
  user_id bigint not null,
  comunicado_id bigint not null,
  leido_at timestamptz not null default now(),
  primary key (user_id, comunicado_id)
);
alter table public.comunicados_leidos enable row level security;
drop policy if exists "app comunicados_leidos" on public.comunicados_leidos;
create policy "app comunicados_leidos" on public.comunicados_leidos
  for all to anon, authenticated using (true) with check (true);
grant select, insert, update on public.comunicados_leidos to anon, authenticated, service_role;
notify pgrst, 'reload schema';
