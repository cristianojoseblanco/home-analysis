-- =====================================================================
-- 002 · Fora de casa (saídas, chegadas e SOS)
-- Depende do 001.
--
-- O que este arquivo cria:
--   • deslocamentos — "Saí", "A caminho", "Cheguei bem no destino"
--                     (sem localização; destino opcional em texto)
--   • pedidos_sos   — SOS com localização enviada UMA vez
--   • respostas_sos — quem tocou "Estou indo"
--   • limpeza diária: apaga a localização do SOS 30 dias depois de resolvido
--
-- Quem vê o quê:
--   • Deslocamentos: cada um vê os próprios; os dos outros só se a pessoa
--     ligou "compartilhar minhas saídas e chegadas" naquela casa.
--   • SOS: todos os moradores da casa veem sempre.
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Deslocamentos
-- ---------------------------------------------------------------------
create type public.tipo_deslocamento as enum ('saiu', 'a_caminho', 'chegou_destino');

create table public.deslocamentos (
  id         bigint generated always as identity primary key,
  casa_id    uuid not null references public.casas (id) on delete cascade,
  user_id    uuid not null references public.perfis (id) on delete cascade default auth.uid(),
  tipo       public.tipo_deslocamento not null,
  destino    text check (char_length(destino) <= 80),
  criado_em  timestamptz not null default now()
);

create index deslocamentos_casa_data_idx on public.deslocamentos (casa_id, criado_em desc);

-- A pessoa compartilha os deslocamentos nessa casa?
create function privado.compartilha(p_casa uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select m.compartilha_deslocamentos from public.moradores m
    where m.casa_id = p_casa and m.user_id = p_user
  ), false);
$$;
grant execute on function privado.compartilha(uuid, uuid) to authenticated;

alter table public.deslocamentos enable row level security;

create policy "ver deslocamentos" on public.deslocamentos
  for select to authenticated using (
    user_id = (select auth.uid())
    or (privado.eh_morador(casa_id) and privado.compartilha(casa_id, user_id))
  );
create policy "registrar o próprio deslocamento" on public.deslocamentos
  for insert to authenticated with check (
    user_id = (select auth.uid()) and privado.eh_morador(casa_id)
  );
create policy "apagar o próprio deslocamento" on public.deslocamentos
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, delete on public.deslocamentos to authenticated;
revoke all on public.deslocamentos from anon;


-- ---------------------------------------------------------------------
-- 2. SOS
-- ---------------------------------------------------------------------
create table public.pedidos_sos (
  id              bigint generated always as identity primary key,
  casa_id         uuid not null references public.casas (id) on delete cascade,
  user_id         uuid not null references public.perfis (id) on delete cascade default auth.uid(),
  criado_em       timestamptz not null default now(),
  -- localização: enviada uma vez; apagada 30 dias depois de resolvido
  latitude        double precision check (latitude between -90 and 90),
  longitude       double precision check (longitude between -180 and 180),
  precisao_m      real check (precisao_m >= 0),
  resolvido_por   uuid references public.perfis (id) on delete set null,
  resolvido_em    timestamptz,
  localizacao_apagada_em timestamptz
);

create index pedidos_sos_casa_idx on public.pedidos_sos (casa_id, criado_em desc);
create index pedidos_sos_abertos_idx on public.pedidos_sos (casa_id) where resolvido_em is null;

create table public.respostas_sos (
  sos_id      bigint not null references public.pedidos_sos (id) on delete cascade,
  user_id     uuid not null references public.perfis (id) on delete cascade,
  respondido_em timestamptz not null default now(),
  primary key (sos_id, user_id)
);

alter table public.pedidos_sos   enable row level security;
alter table public.respostas_sos enable row level security;

-- Todos os moradores veem os SOS da casa.
create policy "moradores veem SOS" on public.pedidos_sos
  for select to authenticated using (privado.eh_morador(casa_id));
-- Qualquer morador pode pedir ajuda, sempre em nome de si mesmo.
create policy "morador pede SOS" on public.pedidos_sos
  for insert to authenticated with check (
    user_id = (select auth.uid()) and privado.eh_morador(casa_id)
    and resolvido_em is null and resolvido_por is null
  );
-- (resolver: só pela função resolver_sos)

create policy "moradores veem respostas" on public.respostas_sos
  for select to authenticated using (
    exists (select 1 from public.pedidos_sos s where s.id = sos_id and privado.eh_morador(s.casa_id))
  );
-- (responder: só pela função responder_sos)

grant select, insert on public.pedidos_sos   to authenticated;
grant select         on public.respostas_sos to authenticated;
revoke all on public.pedidos_sos, public.respostas_sos from anon;


-- "Estou indo"
create function public.responder_sos(p_sos bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select casa_id into v_casa from public.pedidos_sos where id = p_sos and resolvido_em is null;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'SOS não encontrado ou já resolvido.';
  end if;
  insert into public.respostas_sos (sos_id, user_id)
  values (p_sos, (select auth.uid()))
  on conflict do nothing;
end;
$$;

-- "Resolvido" (qualquer morador da casa)
create function public.resolver_sos(p_sos bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select casa_id into v_casa from public.pedidos_sos where id = p_sos and resolvido_em is null;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'SOS não encontrado ou já resolvido.';
  end if;
  update public.pedidos_sos
  set resolvido_em = now(), resolvido_por = (select auth.uid())
  where id = p_sos;
end;
$$;

revoke execute on function public.responder_sos(bigint) from public, anon;
revoke execute on function public.resolver_sos(bigint)  from public, anon;
grant  execute on function public.responder_sos(bigint) to authenticated;
grant  execute on function public.resolver_sos(bigint)  to authenticated;


-- ---------------------------------------------------------------------
-- 3. Limpeza da localização (prazo em dias como parâmetro)
-- ---------------------------------------------------------------------
create function privado.limpar_localizacao_sos(p_dias integer default 30)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_qtd integer;
begin
  update public.pedidos_sos
  set latitude = null, longitude = null, precisao_m = null, localizacao_apagada_em = now()
  where resolvido_em < now() - make_interval(days => p_dias)
    and localizacao_apagada_em is null;
  get diagnostics v_qtd = row_count;
  return v_qtd;
end;
$$;
revoke execute on function privado.limpar_localizacao_sos(integer) from public, authenticated;

-- Agenda diária às 03:15 de Brasília (06:15 UTC) com pg_cron.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule(
  'limpar-localizacao-sos',
  '15 6 * * *',
  $$ select privado.limpar_localizacao_sos(30) $$
);


-- ---------------------------------------------------------------------
-- 4. Tempo real: o app recebe SOS novos na hora, sem recarregar
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.pedidos_sos, public.respostas_sos, public.deslocamentos;
