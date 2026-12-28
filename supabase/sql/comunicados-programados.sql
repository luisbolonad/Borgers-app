-- Comunicados programados: marca los que todavía no se han avisado a los celulares.
-- Los comunicados existentes quedan como ya enviados.
alter table public.comunicados
  add column if not exists push_enviado boolean not null default true;
notify pgrst, 'reload schema';
