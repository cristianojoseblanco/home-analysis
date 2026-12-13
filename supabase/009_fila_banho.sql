-- =====================================================================
-- 009 · Fila do banho
-- Depende do 006 (banho) e do 008 (acesso por projeto).
--
-- • Com um chuveiro em uso, qualquer morador com acesso ao Banho entra
--   na fila (uma vez só). A fila é da casa: vale para qualquer chuveiro.
-- • Ao ligar um chuveiro, quem ligou sai da fila sozinho.
-- • Qualquer morador pode tirar alguém da fila; fica registrado quem
--   tirou e quando.
-- • Quem está na fila há mais de 6 horas sai sozinho (fila esquecida).
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================

create type public.saida_fila as enum ('tomou_banho', 'removido', 'expirou');

create table public.fila_banho (
  id           bigint generated always as identity primary key,
  casa_id      uuid not null references public.casas (id) on delete cascade,
  user_id      uuid not null references public.perfis (id) on delete cascade,
  entrou_em    timestamptz not null default now(),
  saiu_em      timestamptz,
  motivo_saida public.saida_fila,
  removido_por uuid references public.perfis (id) on delete set null,
  check ((saiu_em is null) = (motivo_saida is null))
);

-- Uma vaga por pessoa na fila de cada casa.
create unique index uma_vez_na_fila on public.fila_banho (casa_id, user_id) where saiu_em is null;
create index fila_banho_casa on public.fila_banho (casa_id, entrou_em desc);

alter table public.fila_banho enable row level security;
create policy "moradores veem a fila" on public.fila_banho
  for select to authenticated using (privado.eh_morador(casa_id));
create policy "projeto liberado" on public.fila_banho as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'banho'));
create trigger exigir_projeto before insert or update or delete on public.fila_banho
  for each row execute function privado.exigir_projeto('banho');

grant select on public.fila_banho to authenticated;
revoke all on public.fila_banho from anon;


-- Fila esquecida: quem entrou há mais de 6 horas sai sozinho.
create function privado.expirar_fila_banho(p_casa uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.fila_banho
  set saiu_em = now(), motivo_saida = 'expirou'
  where casa_id = p_casa and saiu_em is null and entrou_em < now() - interval '6 hours';
$$;


-- Entrar na fila
create function public.entrar_fila_banho(p_casa uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Casa não encontrada.';
  end if;
  perform privado.expirar_fila_banho(p_casa);
  begin
    insert into public.fila_banho (casa_id, user_id)
    values (p_casa, (select auth.uid()))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Você já está na fila.';
  end;
  return v_id;
end;
$$;


-- Tirar da fila (a própria pessoa ou qualquer morador), com registro
create function public.sair_fila_banho(p_fila bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select casa_id into v_casa from public.fila_banho where id = p_fila and saiu_em is null;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'Essa pessoa não está mais na fila.';
  end if;
  update public.fila_banho
  set saiu_em = now(), motivo_saida = 'removido', removido_por = (select auth.uid())
  where id = p_fila;
end;
$$;


-- Ligar chuveiro: igual ao 006 e, de quebra, tira quem ligou da fila.
create or replace function public.ligar_chuveiro(p_chuveiro uuid)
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

  update public.fila_banho
  set saiu_em = now(), motivo_saida = 'tomou_banho'
  where casa_id = v_casa and user_id = (select auth.uid()) and saiu_em is null;
  perform privado.expirar_fila_banho(v_casa);

  return v_id;
end;
$$;

revoke execute on function public.entrar_fila_banho(uuid) from public, anon;
revoke execute on function public.sair_fila_banho(bigint) from public, anon;
grant  execute on function public.entrar_fila_banho(uuid) to authenticated;
grant  execute on function public.sair_fila_banho(bigint) to authenticated;

alter publication supabase_realtime add table public.fila_banho;
