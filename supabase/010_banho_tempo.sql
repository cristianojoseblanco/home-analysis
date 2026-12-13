-- =====================================================================
-- 010 · Banho com tempo: 40 minutos e passa a vez
-- Depende do 006, 008 e 009.
--
-- • Todo banho termina sozinho depois de 40 minutos (campo
--   casas.minutos_banho, dá para mudar por casa).
-- • Quando um banho termina, sozinho ou porque alguém desligou, o
--   primeiro da fila já tem o chuveiro dele ligado no app e sai da fila.
--   Sem fila, fica tudo livre.
-- • A fila guarda em qual chuveiro a pessoa tocou "Entrar na fila";
--   é esse que liga na vez dela.
-- • Uma tarefa do banco roda a cada minuto, então funciona com o app
--   de todo mundo fechado.
--
-- Atenção: o app registra o banho; o chuveiro elétrico de verdade só
-- desliga sozinho com um relé no circuito (projeto futuro, com eletricista).
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================

alter table public.casas add column minutos_banho int not null default 40
  check (minutos_banho between 5 and 120);

alter table public.fila_banho add column chuveiro_id uuid references public.chuveiros (id) on delete set null;

-- Quem desligou: null quando foi o tempo que acabou.
alter table public.banhos add column encerrado_por_tempo boolean not null default false;


-- ---------------------------------------------------------------------
-- Passa a vez: se não houver banho em andamento, liga o chuveiro do
-- primeiro da fila. Devolve o id do banho novo (ou null).
-- ---------------------------------------------------------------------
create function privado.passar_vez_banho(p_casa uuid, p_chuveiro_livre uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_fila public.fila_banho;
  v_chuveiro uuid;
  v_id bigint;
begin
  perform privado.expirar_fila_banho(p_casa);
  if exists (select 1 from public.banhos where casa_id = p_casa and desligado_em is null) then
    return null;
  end if;

  select * into v_fila from public.fila_banho
  where casa_id = p_casa and saiu_em is null
  order by entrou_em
  limit 1
  for update skip locked;
  if v_fila.id is null then
    return null;
  end if;

  v_chuveiro := coalesce(v_fila.chuveiro_id, p_chuveiro_livre,
    (select id from public.chuveiros where casa_id = p_casa order by ordem limit 1));

  begin
    insert into public.banhos (casa_id, chuveiro_id, ligado_por)
    values (p_casa, v_chuveiro, v_fila.user_id)
    returning id into v_id;
  exception when unique_violation then
    return null;  -- alguém ligou no mesmo instante
  end;

  update public.fila_banho
  set saiu_em = now(), motivo_saida = 'tomou_banho'
  where id = v_fila.id;
  return v_id;
end;
$$;


-- ---------------------------------------------------------------------
-- Desligar (manual): igual ao 006 e passa a vez.
-- ---------------------------------------------------------------------
create or replace function public.desligar_chuveiro(p_banho bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
  v_chuveiro uuid;
begin
  select casa_id, chuveiro_id into v_casa, v_chuveiro
  from public.banhos where id = p_banho and desligado_em is null;
  if v_casa is null or not privado.eh_morador(v_casa) then
    raise exception 'Esse chuveiro já está desligado.';
  end if;
  update public.banhos
  set desligado_em = now(), desligado_por = (select auth.uid())
  where id = p_banho;
  perform privado.passar_vez_banho(v_casa, v_chuveiro);
end;
$$;


-- ---------------------------------------------------------------------
-- Tempo esgotado: roda a cada minuto.
-- ---------------------------------------------------------------------
create function privado.encerrar_banhos_vencidos()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_total int := 0;
begin
  for v in
    update public.banhos b
    set desligado_em = now(), encerrado_por_tempo = true
    from public.casas c
    where c.id = b.casa_id and b.desligado_em is null
      and b.ligado_em < now() - make_interval(mins => c.minutos_banho)
    returning b.casa_id, b.chuveiro_id
  loop
    perform privado.passar_vez_banho(v.casa_id, v.chuveiro_id);
    v_total := v_total + 1;
  end loop;
  return v_total;
end;
$$;


-- ---------------------------------------------------------------------
-- Fila: agora guarda o chuveiro escolhido (opcional).
-- ---------------------------------------------------------------------
drop function public.entrar_fila_banho(uuid);

create function public.entrar_fila_banho(p_casa uuid, p_chuveiro uuid default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Casa não encontrada.';
  end if;
  if p_chuveiro is not null and not exists (
    select 1 from public.chuveiros where id = p_chuveiro and casa_id = p_casa) then
    raise exception 'Chuveiro não encontrado.';
  end if;
  perform privado.expirar_fila_banho(p_casa);
  begin
    insert into public.fila_banho (casa_id, user_id, chuveiro_id)
    values (p_casa, (select auth.uid()), p_chuveiro)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Você já está na fila.';
  end;
  -- Se não tem ninguém no banho (corrida), já passa a vez.
  perform privado.passar_vez_banho(p_casa, p_chuveiro);
  return v_id;
end;
$$;

revoke execute on function public.entrar_fila_banho(uuid, uuid) from public, anon;
grant  execute on function public.entrar_fila_banho(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Agenda: a cada minuto.
-- ---------------------------------------------------------------------
select cron.schedule('encerrar-banhos-vencidos', '* * * * *', 'select privado.encerrar_banhos_vencidos()');
