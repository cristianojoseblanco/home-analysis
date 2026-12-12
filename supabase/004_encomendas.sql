-- =====================================================================
-- 004 · Encomendas
-- Depende do 001.
--
-- Cada encomenda tem:
--   • descrição (opcional)
--   • código para receber (obrigatório) — o que o entregador pede
--   • previsão (opcional): um dia só ou um intervalo de dias
--   • quem recebeu e quando
--
-- Quem pode o quê:
--   • Todos os moradores da casa veem as encomendas e o código
--     (assim quem estiver em casa consegue receber).
--   • Qualquer morador cria encomenda e marca como recebida.
--   • Editar ou apagar: quem criou ou um admin.
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================

create table public.encomendas (
  id            bigint generated always as identity primary key,
  casa_id       uuid not null references public.casas (id) on delete cascade,
  criado_por    uuid not null references public.perfis (id) on delete cascade default auth.uid(),
  descricao     text check (char_length(descricao) <= 120),
  codigo        text not null check (char_length(btrim(codigo)) between 1 and 40),
  -- previsão: nada = sem data; só inicio = um dia; inicio + fim = intervalo
  previsao_inicio date,
  previsao_fim    date,
  recebida_em   timestamptz,
  recebida_por  uuid references public.perfis (id) on delete set null,
  criado_em     timestamptz not null default now(),
  constraint previsao_coerente check (
    (previsao_fim is null) or (previsao_inicio is not null and previsao_fim >= previsao_inicio)
  )
);

create index encomendas_casa_idx on public.encomendas (casa_id, recebida_em, previsao_inicio);

alter table public.encomendas enable row level security;

create policy "moradores veem encomendas" on public.encomendas
  for select to authenticated using (privado.eh_morador(casa_id));

create policy "morador cria encomenda" on public.encomendas
  for insert to authenticated with check (
    criado_por = (select auth.uid()) and privado.eh_morador(casa_id)
    and recebida_em is null and recebida_por is null
  );

create policy "autor ou admin edita encomenda" on public.encomendas
  for update to authenticated
  using (criado_por = (select auth.uid()) or privado.eh_admin(casa_id))
  with check (privado.eh_morador(casa_id));

create policy "autor ou admin apaga encomenda" on public.encomendas
  for delete to authenticated
  using (criado_por = (select auth.uid()) or privado.eh_admin(casa_id));

-- Marcar como recebida (qualquer morador) — e desfazer, se tocou sem querer.
create function public.marcar_encomenda_recebida(p_encomenda bigint, p_recebida boolean default true)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select casa_id into v_casa from public.encomendas where id = p_encomenda;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'Encomenda não encontrada.';
  end if;
  update public.encomendas
  set recebida_em  = case when p_recebida then now() else null end,
      recebida_por = case when p_recebida then (select auth.uid()) else null end
  where id = p_encomenda;
end;
$$;

revoke execute on function public.marcar_encomenda_recebida(bigint, boolean) from public, anon;
grant  execute on function public.marcar_encomenda_recebida(bigint, boolean) to authenticated;

grant select, insert, update, delete on public.encomendas to authenticated;
revoke all on public.encomendas from anon;

alter publication supabase_realtime add table public.encomendas;
