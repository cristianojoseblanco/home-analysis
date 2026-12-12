-- =====================================================================
-- 005 · Encomenda que chegou sem estar cadastrada
-- Depende do 004.
--
-- • O código passa a ser opcional no banco (continua obrigatório no
--   formulário de "Nova encomenda" do app).
-- • Nova coluna chegou_sem_aviso para marcar o que chegou de surpresa.
-- • Função registrar_encomenda_recebida: cria e já marca como recebida.
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================

alter table public.encomendas alter column codigo drop not null;
alter table public.encomendas drop constraint if exists encomendas_codigo_check;
alter table public.encomendas
  add constraint encomendas_codigo_check
  check (codigo is null or char_length(btrim(codigo)) between 1 and 40);

alter table public.encomendas add column chegou_sem_aviso boolean not null default false;

create function public.registrar_encomenda_recebida(p_casa uuid, p_descricao text default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Você não é morador dessa casa.';
  end if;
  insert into public.encomendas (casa_id, criado_por, descricao, codigo, chegou_sem_aviso, recebida_em, recebida_por)
  values (p_casa, (select auth.uid()), nullif(btrim(p_descricao), ''), null, true, now(), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.registrar_encomenda_recebida(uuid, text) from public, anon;
grant  execute on function public.registrar_encomenda_recebida(uuid, text) to authenticated;
