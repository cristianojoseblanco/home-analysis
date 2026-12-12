-- =====================================================================
-- 003 · Cômodos (Quarto da Evelyn e outros no futuro)
-- Depende do 001.
--
-- O que este arquivo cria:
--   • comodos        — cada cômodo com regras, status "não incomodar"
--   • regras_comodo  — itens editáveis (checklist, obrigatório, avisos)
--   • chamadas_ajuda — botão "chamar ajuda no quarto"
--
-- Quem pode o quê:
--   • Todos os moradores da casa veem cômodos, regras e status.
--   • Só admins (Cristiano, Evelyn) editam regras e "não incomodar".
--   • Qualquer morador chama ajuda e marca como atendida.
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------
create table public.comodos (
  id                    uuid primary key default gen_random_uuid(),
  casa_id               uuid not null references public.casas (id) on delete cascade,
  nome                  text not null,
  nao_incomodar         boolean not null default false,
  status_atualizado_por uuid references public.perfis (id) on delete set null,
  status_atualizado_em  timestamptz,
  criado_em             timestamptz not null default now()
);

create index comodos_casa_idx on public.comodos (casa_id);

-- confirmar   → item do checklist "Antes de entrar, certifique-se"
-- obrigatorio → caixa "Obrigatório" (ex.: esterilizar notebook, fones...)
-- aviso       → recado fixo (ex.: roupa suja no cesto de fora)
create type public.tipo_regra as enum ('confirmar', 'obrigatorio', 'aviso');

create table public.regras_comodo (
  id         bigint generated always as identity primary key,
  comodo_id  uuid not null references public.comodos (id) on delete cascade,
  tipo       public.tipo_regra not null default 'confirmar',
  ordem      smallint not null default 0,
  texto      text not null check (char_length(texto) between 1 and 200),
  criado_em  timestamptz not null default now()
);

create index regras_comodo_idx on public.regras_comodo (comodo_id, tipo, ordem);

create table public.chamadas_ajuda (
  id           bigint generated always as identity primary key,
  comodo_id    uuid not null references public.comodos (id) on delete cascade,
  user_id      uuid not null references public.perfis (id) on delete cascade default auth.uid(),
  criado_em    timestamptz not null default now(),
  atendida_por uuid references public.perfis (id) on delete set null,
  atendida_em  timestamptz
);

create index chamadas_ajuda_idx on public.chamadas_ajuda (comodo_id, criado_em desc);


-- ---------------------------------------------------------------------
-- 2. Apoio: de que casa é o cômodo?
-- ---------------------------------------------------------------------
create function privado.casa_do_comodo(p_comodo uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select c.casa_id from public.comodos c where c.id = p_comodo;
$$;
grant execute on function privado.casa_do_comodo(uuid) to authenticated;

-- Quem muda "não incomodar" fica registrado automaticamente.
create function privado.marcar_status_comodo()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.nao_incomodar is distinct from old.nao_incomodar then
    new.status_atualizado_por := (select auth.uid());
    new.status_atualizado_em  := now();
  end if;
  return new;
end;
$$;

create trigger ao_mudar_status_comodo
  before update on public.comodos
  for each row execute function privado.marcar_status_comodo();


-- ---------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------
alter table public.comodos        enable row level security;
alter table public.regras_comodo  enable row level security;
alter table public.chamadas_ajuda enable row level security;

-- comodos
create policy "moradores veem cômodos" on public.comodos
  for select to authenticated using (privado.eh_morador(casa_id));
create policy "admin cria cômodo" on public.comodos
  for insert to authenticated with check (privado.eh_admin(casa_id));
create policy "admin edita cômodo" on public.comodos
  for update to authenticated using (privado.eh_admin(casa_id)) with check (privado.eh_admin(casa_id));
create policy "admin apaga cômodo" on public.comodos
  for delete to authenticated using (privado.eh_admin(casa_id));

-- regras_comodo
create policy "moradores veem regras" on public.regras_comodo
  for select to authenticated using (privado.eh_morador(privado.casa_do_comodo(comodo_id)));
create policy "admin cria regra" on public.regras_comodo
  for insert to authenticated with check (privado.eh_admin(privado.casa_do_comodo(comodo_id)));
create policy "admin edita regra" on public.regras_comodo
  for update to authenticated
  using (privado.eh_admin(privado.casa_do_comodo(comodo_id)))
  with check (privado.eh_admin(privado.casa_do_comodo(comodo_id)));
create policy "admin apaga regra" on public.regras_comodo
  for delete to authenticated using (privado.eh_admin(privado.casa_do_comodo(comodo_id)));

-- chamadas_ajuda
create policy "moradores veem chamadas" on public.chamadas_ajuda
  for select to authenticated using (privado.eh_morador(privado.casa_do_comodo(comodo_id)));
create policy "morador chama ajuda" on public.chamadas_ajuda
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and privado.eh_morador(privado.casa_do_comodo(comodo_id))
    and atendida_em is null and atendida_por is null
  );
-- (atender: só pela função atender_chamada)


-- ---------------------------------------------------------------------
-- 4. Ação: marcar chamada como atendida (qualquer morador)
-- ---------------------------------------------------------------------
create function public.atender_chamada(p_chamada bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select privado.casa_do_comodo(ch.comodo_id) into v_casa
  from public.chamadas_ajuda ch
  where ch.id = p_chamada and ch.atendida_em is null;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'Chamada não encontrada ou já atendida.';
  end if;
  update public.chamadas_ajuda
  set atendida_em = now(), atendida_por = (select auth.uid())
  where id = p_chamada;
end;
$$;

revoke execute on function public.atender_chamada(bigint) from public, anon;
grant  execute on function public.atender_chamada(bigint) to authenticated;


-- ---------------------------------------------------------------------
-- 5. Acesso pela API e tempo real
-- ---------------------------------------------------------------------
grant select, insert, update, delete on public.comodos        to authenticated;
grant select, insert, update, delete on public.regras_comodo  to authenticated;
grant select, insert                 on public.chamadas_ajuda to authenticated;
revoke all on public.comodos, public.regras_comodo, public.chamadas_ajuda from anon;

alter publication supabase_realtime add table public.comodos, public.chamadas_ajuda;
