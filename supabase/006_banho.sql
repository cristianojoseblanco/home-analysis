-- =====================================================================
-- 006 · Banho (chuveiros)
-- Depende do 001.
--
-- • chuveiros — cada chuveiro da casa (ex.: 1º andar, 2º andar frente...)
-- • banhos    — cada vez que alguém liga e desliga
--
-- Regra principal: só UM chuveiro ligado por vez em cada casa.
-- Ela é garantida pelo próprio banco (índice único), não só pelo app:
-- mesmo que duas pessoas toquem "Ligar" no mesmo segundo, só uma consegue.
--
-- Quem pode o quê:
--   • Todos os moradores veem, ligam e desligam (inclusive o de outra
--     pessoa, para quando alguém esquecer de marcar).
--   • Só admins cadastram, renomeiam ou apagam chuveiros.
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================

create table public.chuveiros (
  id         uuid primary key default gen_random_uuid(),
  casa_id    uuid not null references public.casas (id) on delete cascade,
  nome       text not null check (char_length(nome) between 1 and 40),
  ordem      smallint not null default 0,
  criado_em  timestamptz not null default now()
);

create table public.banhos (
  id            bigint generated always as identity primary key,
  casa_id       uuid not null references public.casas (id) on delete cascade,
  chuveiro_id   uuid not null references public.chuveiros (id) on delete cascade,
  ligado_por    uuid references public.perfis (id) on delete set null,
  ligado_em     timestamptz not null default now(),
  desligado_por uuid references public.perfis (id) on delete set null,
  desligado_em  timestamptz,
  check (desligado_em is null or desligado_em >= ligado_em)
);

-- A trava: no máximo um banho em andamento por casa.
create unique index um_chuveiro_por_vez on public.banhos (casa_id) where desligado_em is null;
create index banhos_casa_data_idx on public.banhos (casa_id, ligado_em desc);

alter table public.chuveiros enable row level security;
alter table public.banhos    enable row level security;

create policy "moradores veem chuveiros" on public.chuveiros
  for select to authenticated using (privado.eh_morador(casa_id));
create policy "admin cria chuveiro" on public.chuveiros
  for insert to authenticated with check (privado.eh_admin(casa_id));
create policy "admin edita chuveiro" on public.chuveiros
  for update to authenticated using (privado.eh_admin(casa_id)) with check (privado.eh_admin(casa_id));
create policy "admin apaga chuveiro" on public.chuveiros
  for delete to authenticated using (privado.eh_admin(casa_id));

create policy "moradores veem banhos" on public.banhos
  for select to authenticated using (privado.eh_morador(casa_id));
-- (ligar e desligar: só pelas funções abaixo)


-- Ligar: falha com mensagem clara se outro chuveiro já estiver ligado.
create function public.ligar_chuveiro(p_chuveiro uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
  v_id bigint;
  v_outro text;
  v_quem text;
begin
  select casa_id into v_casa from public.chuveiros where id = p_chuveiro;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'Chuveiro não encontrado.';
  end if;

  select c.nome, p.nome into v_outro, v_quem
  from public.banhos b
  join public.chuveiros c on c.id = b.chuveiro_id
  left join public.perfis p on p.id = b.ligado_por
  where b.casa_id = v_casa and b.desligado_em is null;
  if v_outro is not null then
    raise exception 'O chuveiro % já está ligado (%). Só um por vez.', v_outro, coalesce(v_quem, 'alguém');
  end if;

  begin
    insert into public.banhos (casa_id, chuveiro_id, ligado_por)
    values (v_casa, p_chuveiro, (select auth.uid()))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Outro chuveiro acabou de ser ligado. Só um por vez.';
  end;
  return v_id;
end;
$$;

-- Desligar o banho em andamento da casa (qualquer morador).
create function public.desligar_chuveiro(p_banho bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select casa_id into v_casa from public.banhos where id = p_banho and desligado_em is null;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'Esse chuveiro já está desligado.';
  end if;
  update public.banhos
  set desligado_em = now(), desligado_por = (select auth.uid())
  where id = p_banho;
end;
$$;

revoke execute on function public.ligar_chuveiro(uuid)      from public, anon;
revoke execute on function public.desligar_chuveiro(bigint) from public, anon;
grant  execute on function public.ligar_chuveiro(uuid)      to authenticated;
grant  execute on function public.desligar_chuveiro(bigint) to authenticated;

grant select, insert, update, delete on public.chuveiros to authenticated;
grant select                         on public.banhos    to authenticated;
revoke all on public.chuveiros, public.banhos from anon;

alter publication supabase_realtime add table public.chuveiros, public.banhos;
