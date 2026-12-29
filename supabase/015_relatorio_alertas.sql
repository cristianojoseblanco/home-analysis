-- =====================================================================
-- Home Analysis · 015: abas Relatório e Alertas
--
-- O que muda:
--   1. Todo aviso entra na caixa de Alertas do app. O que a pessoa desliga
--      no Perfil (ou o que cai no "não incomodar" e não serve mais depois)
--      não vai para o celular, mas aparece no app ("só no app").
--   2. Avisos lidos e não lidos (o número no sininho e na aba Alertas).
--   3. Cada pessoa escolhe que projetos entram no seu Relatório.
--   4. Relatório de qualquer período (hoje, 7 dias, mês), sempre com o
--      período anterior do mesmo tamanho para comparar.
--   5. O que está aberto agora: SOS, chamada no quarto, placa sem enviar,
--      hora de regar, CO₂ alto e chuva chegando.
--
-- Rode uma vez só, inteiro, no SQL Editor do Supabase, depois do 014.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Caixa de avisos: lidos e "só no app"
-- ---------------------------------------------------------------------
alter table public.notificacoes
  add column lida_em timestamptz,
  add column so_app  boolean not null default false;   -- não foi para o celular

create index notificacoes_nao_lidas on public.notificacoes (user_id) where lida_em is null;

-- o app atualiza o sininho na hora (cada um só recebe os próprios, pelo RLS)
alter publication supabase_realtime add table public.notificacoes;


-- ---------------------------------------------------------------------
-- 2. Pôr um aviso na caixa (agora tudo entra; só o celular é que escolhe)
-- ---------------------------------------------------------------------
create or replace function privado.avisar(
  p_user     uuid,
  p_casa     uuid,
  p_tipo     text,
  p_titulo   text,
  p_corpo    text,
  p_url      text default null,
  p_ficticio boolean default false,
  p_urgente  boolean default false,
  p_tag      text default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_pref     public.preferencias_aviso;
  v_fuso     text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_local    timestamp := now() at time zone v_fuso;
  v_apos     timestamptz := now();
  v_quer     boolean;
  v_silencio text;
  v_so_app   boolean := false;
  v_id       bigint;
begin
  select * into v_pref from public.preferencias_aviso where user_id = p_user;
  -- sem preferências salvas: valem os padrões da tabela
  v_quer := case p_tipo
    when 'sos'          then true
    when 'teste'        then true
    when 'quarto'       then true       -- chamada de ajuda: sempre, como o SOS
    when 'rega'         then coalesce(v_pref.rega, true)
    when 'placa'        then coalesce(v_pref.placa, true)
    when 'internet'     then coalesce(v_pref.internet, false)
    when 'banho'        then coalesce(v_pref.banho, true)
    when 'guarda_chuva' then coalesce(v_pref.guarda_chuva, false)
    when 'encomenda'    then coalesce(v_pref.encomendas, true)
    when 'chegada'      then coalesce(v_pref.chegadas, true)
    when 'chuva'        then coalesce(v_pref.chuva, false)
    when 'relatorio'    then coalesce(v_pref.relatorio, true)
    when 'ar'           then coalesce(v_pref.ar, false)
    else false end;
  if not v_quer or (p_ficticio and not coalesce(v_pref.ficticios, true)) then
    v_so_app := true;
  end if;

  -- não incomodar: passa (é na hora ou a pessoa pediu), fica só no app
  -- (depois não serve mais no celular) ou espera o horário acabar
  v_silencio := case
    when p_tipo in ('sos', 'teste', 'quarto', 'banho') then 'passa'
    when p_tipo in ('chuva', 'ar') then 'descarta'
    else 'espera' end;
  if not v_so_app and v_silencio <> 'passa' and v_pref.silencio_inicio is not null
     and privado.no_silencio(v_local::time, v_pref.silencio_inicio, v_pref.silencio_fim) then
    if v_silencio = 'descarta' then
      v_so_app := true;
    else
      v_apos := (case when v_pref.silencio_fim > v_local::time then v_local::date else v_local::date + 1 end
                 + v_pref.silencio_fim) at time zone v_fuso;
    end if;
  end if;

  insert into public.notificacoes (user_id, casa_id, tipo, titulo, corpo, url, ficticio, urgente, tag,
                                   enviar_apos, so_app, enviada_em, aparelhos)
  values (p_user, p_casa, p_tipo,
          left(case when p_ficticio then 'Fictício · ' || p_titulo else p_titulo end, 120),
          left(coalesce(p_corpo, ''), 400), p_url, p_ficticio, p_urgente, left(p_tag, 80),
          case when v_so_app then now() else v_apos end, v_so_app,
          case when v_so_app then now() end,          -- já "resolvido": a função de envio não pega
          case when v_so_app then 0 end)
  returning id into v_id;
  return v_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. Lidos e não lidos (da própria pessoa, nesta casa ou sem casa)
-- ---------------------------------------------------------------------
create function public.avisos_nao_lidos(p_casa uuid default null)
returns int
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.notificacoes n
  where n.user_id = (select auth.uid()) and n.lida_em is null
    and (p_casa is null or n.casa_id = p_casa or n.casa_id is null);
$$;

create function public.marcar_avisos_lidos(p_casa uuid default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  if (select auth.uid()) is null then
    raise exception 'Entre no app primeiro.' using errcode = '28000';
  end if;
  update public.notificacoes n set lida_em = now()
  where n.user_id = (select auth.uid()) and n.lida_em is null
    and (p_casa is null or n.casa_id = p_casa or n.casa_id is null);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. Que projetos entram no Relatório de cada pessoa (sem linha = todos)
-- ---------------------------------------------------------------------
create table public.preferencias_relatorio (
  user_id       uuid not null default auth.uid() references public.perfis (id) on delete cascade,
  casa_id       uuid not null references public.casas (id) on delete cascade,
  secoes        text[] not null check (secoes <@ array['plantas', 'estacao', 'internet', 'vigia', 'ar', 'banho',
                                                       'encomendas', 'fora', 'quarto', 'guarda_chuva', 'avisos']::text[]),
  atualizado_em timestamptz not null default now(),
  primary key (user_id, casa_id)
);
alter table public.preferencias_relatorio enable row level security;
create policy "vejo minhas escolhas do relatório" on public.preferencias_relatorio
  for select to authenticated using (user_id = (select auth.uid()));
create policy "salvo minhas escolhas do relatório" on public.preferencias_relatorio
  for insert to authenticated with check (user_id = (select auth.uid()) and privado.eh_morador(casa_id));
create policy "mudo minhas escolhas do relatório" on public.preferencias_relatorio
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and privado.eh_morador(casa_id));
create policy "apago minhas escolhas do relatório" on public.preferencias_relatorio
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.preferencias_relatorio from anon;
grant select, insert, update, delete on public.preferencias_relatorio to authenticated;


-- ---------------------------------------------------------------------
-- 5. Relatório de qualquer período
-- ---------------------------------------------------------------------
-- Tudo o que a pessoa pode ver da casa entre p_ini e p_fim (até agora, se o
-- fim ainda não chegou). Cada parte com sensores diz a origem (simulado ou
-- real); a placa real vence a simulada. É a mesma conta do relatório do mês
-- de antes, agora para qualquer intervalo.
create function privado.relatorio_periodo(p_user uuid, p_casa uuid, p_ini timestamptz, p_fim timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fuso   text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_ini    timestamptz := p_ini;
  v_fim    timestamptz := p_fim;
  v_ate    timestamptz := least(p_fim, now());
  -- dias do calendário da casa dentro do período (o último entra inteiro)
  v_dia_ini date := (p_ini at time zone v_fuso)::date;
  v_dia_lim date := ((least(p_fim, now()) - interval '1 microsecond') at time zone v_fuso)::date + 1;
  v_s      jsonb := '{}'::jsonb;
  v_x      jsonb;
  v_min_q  int := (privado.config_numero('internet_queda_min', 15) * 60)::int;
begin
  if v_ate <= v_ini then
    return null;
  end if;

  -- Plantas: regas (subidas de 8 pontos ou mais no solo), faixa e horas secas
  select jsonb_agg(z.item order by z.projeto) into v_x
  from (
    select pl.projeto, (
      with esc as (
        select s.id, d.origem, d.intervalo_s from public.sensores s
        join public.dispositivos d on d.id = s.dispositivo_id
        where s.casa_id = p_casa and s.projeto = pl.projeto and s.grandeza = 'umidade_solo'
          and exists (select 1 from public.leituras l where l.sensor_id = s.id and l.medido_em >= v_ini and l.medido_em < v_ate)
        order by (d.origem = 'real') desc, d.criado_em
        limit 1
      ), dif as (
        select l.medido_em, l.valor, l.valor - lag(l.valor) over (order by l.medido_em) as sobe,
               l.medido_em - lag(l.medido_em) over (order by l.medido_em) as passo
        from public.leituras l join esc on l.sensor_id = esc.id
        where l.medido_em >= v_ini and l.medido_em < v_ate
      ), marcadas as (
        select dif.*, (dif.sobe >= 8 and dif.passo <= interval '2 hours') as subida,
               lag(dif.sobe >= 8 and dif.passo <= interval '2 hours') over (order by dif.medido_em) as subia
        from dif
      )
      select jsonb_build_object(
        'projeto', pl.projeto, 'origem', (select esc.origem from esc),
        'regas', count(*) filter (where m.subida and coalesce(m.subia, false) = false),
        'media', round(avg(m.valor)::numeric, 1), 'minimo', round(min(m.valor)::numeric, 1),
        'maximo', round(max(m.valor)::numeric, 1), 'leituras', count(*),
        'limiar', (select (p.config ->> 'limiar_rega')::double precision from public.projetos p
                   where p.casa_id = p_casa and p.chave = pl.projeto),
        'horas_abaixo', round((count(*) filter (where m.valor < (select (p.config ->> 'limiar_rega')::double precision
                   from public.projetos p where p.casa_id = p_casa and p.chave = pl.projeto))
                   * (select esc.intervalo_s from esc) / 3600.0)::numeric, 1))
      from marcadas m
      having count(*) > 0
    ) as item
    from (select distinct s.projeto from public.sensores s
          where s.casa_id = p_casa and s.grandeza = 'umidade_solo' and s.projeto is not null
            and privado.ve_projeto_de(p_user, p_casa, s.projeto)) pl
  ) z
  where z.item is not null;
  if v_x is not null then v_s := v_s || jsonb_build_object('plantas', v_x); end if;

  -- Estação do tempo: temperatura, umidade e pressão (máximas e mínimas com a hora)
  if privado.ve_projeto_de(p_user, p_casa, 'estacao') then
    select jsonb_object_agg(z.grandeza, z.item) into v_x
    from (
      select gr.grandeza, (
        with esc as (
          select s.id, d.origem from public.sensores s
          join public.dispositivos d on d.id = s.dispositivo_id
          where s.casa_id = p_casa and s.projeto is null and s.grandeza = gr.grandeza
            and exists (select 1 from public.leituras l where l.sensor_id = s.id and l.medido_em >= v_ini and l.medido_em < v_ate)
          order by (d.origem = 'real') desc, d.criado_em
          limit 1
        ), l as (
          select l.valor, l.medido_em from public.leituras l join esc on l.sensor_id = esc.id
          where l.medido_em >= v_ini and l.medido_em < v_ate
        )
        select case when count(*) = 0 then null else jsonb_build_object(
          'origem', (select esc.origem from esc), 'media', round(avg(l.valor)::numeric, 1), 'leituras', count(*),
          'minimo', (select jsonb_build_object('valor', round(x.valor::numeric, 1), 'em', x.medido_em) from l x order by x.valor, x.medido_em limit 1),
          'maximo', (select jsonb_build_object('valor', round(x.valor::numeric, 1), 'em', x.medido_em) from l x order by x.valor desc, x.medido_em limit 1)) end
        from l
      ) as item
      from (values ('temperatura'), ('umidade_ar'), ('pressao')) gr (grandeza)
    ) z
    where z.item is not null;
    if v_x is not null then v_s := v_s || jsonb_build_object('estacao', v_x); end if;
  end if;

  -- Internet: tempo no ar e quedas (pelo que a placa contou)
  if privado.ve_projeto_de(p_user, p_casa, 'internet') then
    select z.item into v_x
    from (
      select d.origem, d.criado_em, (
        with q as (
          select * from privado.quedas_internet(d.id, v_ini - interval '1 day') q
          where q.inicio >= v_ini and q.inicio < v_ate
        ), obs as (
          select min(l.medido_em) as desde from public.leituras l join public.sensores s on s.id = l.sensor_id
          where s.dispositivo_id = d.id and s.grandeza = 'sem_rede' and l.medido_em >= v_ini and l.medido_em < v_ate
        )
        select case when (select obs.desde from obs) is null then null else jsonb_build_object(
          'origem', d.origem, 'placa', d.nome,
          'horas_observadas', round((extract(epoch from v_ate - (select obs.desde from obs)) / 3600.0)::numeric, 1),
          'horas_fora', round((coalesce((select sum(q.duracao_s) from q), 0) / 3600.0)::numeric, 1),
          'quedas', (select count(*) from q where q.duracao_s >= v_min_q),
          'curtas', (select count(*) from q where q.duracao_s < v_min_q),
          'maior_s', (select max(q.duracao_s) from q)) end
      ) as item
      from public.dispositivos d
      where d.casa_id = p_casa and exists (select 1 from public.sensores s where s.dispositivo_id = d.id and s.grandeza = 'sem_rede')
    ) z
    where z.item is not null
    order by (z.origem = 'real') desc, z.criado_em
    limit 1;
    if v_x is not null then v_s := v_s || jsonb_build_object('internet', v_x); end if;
  end if;

  -- Vigia: cada placa, leituras recebidas e os buracos (sem energia ou travada)
  if privado.ve_projeto_de(p_user, p_casa, 'vigia') then
    select jsonb_agg(z.item order by z.origem desc, z.criado_em) into v_x
    from (
      select d.origem, d.criado_em, (
        with q as (
          select distinct l.medido_em from public.leituras l join public.sensores s on s.id = l.sensor_id
          where s.dispositivo_id = d.id and l.medido_em >= v_ini and l.medido_em < v_ate
        ), o as (
          select q.medido_em, q.medido_em - lag(q.medido_em) over (order by q.medido_em) as salto from q
        )
        select case when count(*) = 0 then null else jsonb_build_object(
          'id', d.id, 'nome', d.nome, 'origem', d.origem,
          'recebidas', count(*),
          'esperadas', greatest(1, floor(extract(epoch from v_ate - greatest(v_ini, least(d.criado_em, min(o.medido_em)))) / d.intervalo_s))::int,
          'buracos', count(*) filter (where o.salto > make_interval(secs => greatest(2.5 * d.intervalo_s, 1500))),
          'minutos_sem_medir', coalesce(round(sum(extract(epoch from o.salto) / 60) filter (
              where o.salto > make_interval(secs => greatest(2.5 * d.intervalo_s, 1500)))), 0)) end
        from o
      ) as item
      from public.dispositivos d
      where d.casa_id = p_casa
    ) z
    where z.item is not null;
    if v_x is not null then v_s := v_s || jsonb_build_object('vigia', v_x); end if;
  end if;

  -- Ar do quarto
  if privado.ve_projeto_de(p_user, p_casa, 'co2') then
    select z.item into v_x
    from (
      select d.origem, d.criado_em, (
        with l as (
          select l.valor from public.leituras l join public.sensores s on s.id = l.sensor_id
          where s.dispositivo_id = d.id and s.grandeza = 'co2' and l.medido_em >= v_ini and l.medido_em < v_ate
        )
        select case when count(*) = 0 then null else jsonb_build_object(
          'origem', d.origem, 'placa', d.nome, 'leituras', count(*),
          'media', round(avg(l.valor)), 'maximo', round(max(l.valor)),
          'p95', round(percentile_cont(0.95) within group (order by l.valor)::numeric),
          'horas_acima_1000', round((count(*) filter (where l.valor > 1000) * d.intervalo_s / 3600.0)::numeric, 1),
          'horas_acima_1400', round((count(*) filter (where l.valor > 1400) * d.intervalo_s / 3600.0)::numeric, 1)) end
        from l
      ) as item
      from public.dispositivos d
      where d.casa_id = p_casa and exists (select 1 from public.sensores s where s.dispositivo_id = d.id and s.grandeza = 'co2')
    ) z
    where z.item is not null
    order by (z.origem = 'real') desc, z.criado_em
    limit 1;
    if v_x is not null then v_s := v_s || jsonb_build_object('ar', v_x); end if;
  end if;

  -- Banho: a casa toda (sem dizer quem) e a própria pessoa
  if privado.ve_projeto_de(p_user, p_casa, 'banho') then
    select case when count(*) = 0 then null else jsonb_build_object(
      'banhos', count(*),
      'minutos_medio', round(avg(extract(epoch from coalesce(b.desligado_em, now()) - b.ligado_em) / 60)::numeric, 1),
      'horas_total', round((sum(extract(epoch from coalesce(b.desligado_em, now()) - b.ligado_em)) / 3600)::numeric, 1),
      'por_tempo', count(*) filter (where b.encerrado_por_tempo),
      'voce', jsonb_build_object(
        'banhos', count(*) filter (where b.ligado_por = p_user),
        'minutos_medio', round((avg(extract(epoch from coalesce(b.desligado_em, now()) - b.ligado_em) / 60)
                                filter (where b.ligado_por = p_user))::numeric, 1))) end
      into v_x
    from public.banhos b
    where b.casa_id = p_casa and b.ligado_em >= v_ini and b.ligado_em < v_ate;
    if v_x is not null then v_s := v_s || jsonb_build_object('banho', v_x); end if;
  end if;

  -- Encomendas
  if privado.ve_projeto_de(p_user, p_casa, 'encomendas') then
    select case when count(*) = 0 then null else jsonb_build_object(
      'recebidas', count(*),
      'sem_aviso', count(*) filter (where e.chegou_sem_aviso),
      'no_prazo', count(*) filter (where e.previsao_inicio is not null
                    and (e.recebida_em at time zone v_fuso)::date <= coalesce(e.previsao_fim, e.previsao_inicio)),
      'atrasadas', count(*) filter (where e.previsao_inicio is not null
                    and (e.recebida_em at time zone v_fuso)::date > coalesce(e.previsao_fim, e.previsao_inicio)),
      'suas', count(*) filter (where e.criado_por = p_user)) end
      into v_x
    from public.encomendas e
    where e.casa_id = p_casa and e.recebida_em >= v_ini and e.recebida_em < v_ate;
    if v_x is not null then v_s := v_s || jsonb_build_object('encomendas', v_x); end if;
  end if;

  -- Fora de casa: SOS (só aparece se houve algum)
  if privado.ve_projeto_de(p_user, p_casa, 'fora') then
    select case when count(*) = 0 then null else
             jsonb_build_object('sos', count(*), 'resolvidos', count(*) filter (where s.resolvido_em is not null)) end
      into v_x
    from public.pedidos_sos s
    where s.casa_id = p_casa and s.criado_em >= v_ini and s.criado_em < v_ate;
    if v_x is not null then v_s := v_s || jsonb_build_object('fora', v_x); end if;
  end if;

  -- Quarto: chamadas de ajuda e quanto tempo até alguém ir
  if privado.ve_projeto_de(p_user, p_casa, 'quarto') then
    select case when count(*) = 0 then null else jsonb_build_object(
      'chamadas', count(*),
      'atendidas', count(*) filter (where ch.atendida_em is not null),
      'minutos_ate_atender', round((avg(extract(epoch from ch.atendida_em - ch.criado_em) / 60)
                                    filter (where ch.atendida_em is not null))::numeric, 1)) end
      into v_x
    from public.chamadas_ajuda ch join public.comodos c on c.id = ch.comodo_id
    where c.casa_id = p_casa and ch.criado_em >= v_ini and ch.criado_em < v_ate;
    if v_x is not null then v_s := v_s || jsonb_build_object('quarto', v_x); end if;
  end if;

  -- Guarda-chuva (da própria pessoa)
  select case when count(*) = 0 then null else jsonb_build_object(
    'dias', count(*), 'leve', count(*) filter (where g.nivel = 'leve'),
    'talvez', count(*) filter (where g.nivel = 'talvez')) end
    into v_x
  from public.guarda_chuva_avisos g
  where g.user_id = p_user and g.casa_id = p_casa and g.dia >= v_dia_ini and g.dia < v_dia_lim;
  if v_x is not null then v_s := v_s || jsonb_build_object('guarda_chuva', v_x); end if;

  -- Avisos que a pessoa recebeu
  select case when count(*) = 0 then null else jsonb_build_object(
    'total', count(*) filter (where not n.so_app),
    'entregues', count(*) filter (where n.aparelhos > 0 and not n.so_app),
    'so_app', count(*) filter (where n.so_app),
    'por_tipo', (select jsonb_object_agg(t.tipo, t.n) from (
                   select n2.tipo, count(*) as n from public.notificacoes n2
                   where n2.user_id = p_user and (n2.casa_id = p_casa or n2.casa_id is null)
                     and n2.criada_em >= v_ini and n2.criada_em < v_ate
                   group by n2.tipo) t)) end
    into v_x
  from public.notificacoes n
  where n.user_id = p_user and (n.casa_id = p_casa or n.casa_id is null)
    and n.criada_em >= v_ini and n.criada_em < v_ate;
  if v_x is not null then v_s := v_s || jsonb_build_object('avisos', v_x); end if;

  return jsonb_build_object(
    'de', v_ini, 'ate', v_ate, 'completo', v_ate >= v_fim,
    'casa', (select c.nome from public.casas c where c.id = p_casa),
    'secoes', v_s);
end;
$$;

-- O relatório do mês (aviso do dia 1) passa a ser um período como outro.
create or replace function privado.relatorio(p_user uuid, p_casa uuid, p_mes date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fuso text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_mes  date := date_trunc('month', p_mes)::date;
  v_r    jsonb;
begin
  v_r := privado.relatorio_periodo(p_user, p_casa, v_mes::timestamp at time zone v_fuso,
                                   (v_mes + interval '1 month')::timestamp at time zone v_fuso);
  if v_r is null then
    return null;
  end if;
  return v_r || jsonb_build_object('mes', to_char(v_mes, 'YYYY-MM'), 'nome_mes', privado.nome_mes(v_mes),
                                   'ano', extract(year from v_mes)::int);
end;
$$;

-- O que a aba Relatório chama. O período anterior tem o mesmo tamanho:
--   hoje → ontem até esta hora;  7d → os 7 dias antes;
--   mês → o mês anterior até o mesmo ponto (ou inteiro, se o mês já acabou).
create function public.resumo_periodo(p_casa uuid, p_periodo text default 'hoje', p_mes date default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fuso     text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_hoje     date := (now() at time zone v_fuso)::date;
  v_mes      date;
  v_ini      timestamptz;
  v_fim      timestamptz;
  v_ant_ini  timestamptz;
  v_ant_fim  timestamptz;
  v_rotulo   text;
  v_rot_ant  text;
  v_user     uuid := (select auth.uid());
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Casa não encontrada.' using errcode = '28000';
  end if;
  case p_periodo
    when 'hoje' then
      v_ini := v_hoje::timestamp at time zone v_fuso;
      v_fim := (v_hoje + 1)::timestamp at time zone v_fuso;
      v_ant_ini := v_ini - interval '1 day';
      v_ant_fim := now() - interval '1 day';
      v_rotulo := 'Hoje';
      v_rot_ant := 'ontem até esta hora';
    when '7d' then
      v_ini := now() - interval '7 days';
      v_fim := now();
      v_ant_ini := now() - interval '14 days';
      v_ant_fim := v_ini;
      v_rotulo := 'Últimos 7 dias';
      v_rot_ant := 'os 7 dias anteriores';
    when 'mes' then
      v_mes := date_trunc('month', coalesce(p_mes, v_hoje))::date;
      if v_mes < date_trunc('month', v_hoje - interval '12 months')::date then
        raise exception 'O relatório vai até 12 meses para trás.';
      end if;
      if v_mes > v_hoje then
        raise exception 'Esse mês ainda não começou.';
      end if;
      v_ini := v_mes::timestamp at time zone v_fuso;
      v_fim := (v_mes + interval '1 month')::timestamp at time zone v_fuso;
      v_ant_ini := (v_mes - interval '1 month')::timestamp at time zone v_fuso;
      -- mês já fechado: o anterior inteiro; em andamento: até o mesmo ponto
      v_ant_fim := case when now() >= v_fim then v_ini
                        else least(v_ant_ini + (now() - v_ini), v_ini) end;
      v_rotulo := initcap(privado.nome_mes(v_mes)) || case when now() < v_fim then ' (até agora)' else '' end;
      v_rot_ant := privado.nome_mes((v_mes - interval '1 month')::date)
                   || case when now() < v_fim then ' no mesmo período' else '' end;
    else
      raise exception 'Período desconhecido: use hoje, 7d ou mes.';
  end case;
  return jsonb_build_object(
    'periodo', p_periodo, 'rotulo', v_rotulo, 'rotulo_anterior', v_rot_ant,
    'mes', case when v_mes is not null then to_char(v_mes, 'YYYY-MM') end,
    'atual', privado.relatorio_periodo(v_user, p_casa, v_ini, v_fim),
    'anterior', privado.relatorio_periodo(v_user, p_casa, v_ant_ini, v_ant_fim));
end;
$$;


-- ---------------------------------------------------------------------
-- 6. O que está aberto agora (topo da aba Alertas)
-- ---------------------------------------------------------------------
-- Cada item: tipo, título, texto, desde, url, urgente, fictício. Só o que a
-- pessoa pode ver; o que vem de placa simulada só o dono vê, como os avisos.
-- Queda de internet só se sabe depois (a placa conta quando volta): aqui
-- aparece como placa sem enviar, que pode ser a energia ou a internet.
create function public.alertas_abertos(p_casa uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_dono  boolean := privado.eh_dono(p_casa);
  v_fuso  text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_itens jsonb := '[]'::jsonb;
  v_x     jsonb;
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Casa não encontrada.' using errcode = '28000';
  end if;

  -- SOS sem resolver
  if privado.ve_projeto(p_casa, 'fora') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'tipo', 'sos', 'titulo', 'SOS de ' || privado.nome_de(s.user_id),
             'texto', 'Pediu ajuda ' || privado.quando_texto(s.criado_em) || '. Toque para ver e dizer que vai.',
             'desde', s.criado_em, 'url', '#/fora', 'urgente', true, 'ficticio', false)), '[]'::jsonb)
      into v_x
    from public.pedidos_sos s
    where s.casa_id = p_casa and s.resolvido_em is null;
    v_itens := v_itens || v_x;
  end if;

  -- chamada de ajuda no quarto que ninguém atendeu (das últimas 24 horas)
  if privado.ve_projeto(p_casa, 'quarto') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'tipo', 'quarto', 'titulo', 'Chamada de ajuda · ' || c.nome,
             'texto', privado.nome_de(ch.user_id) || ' chamou ' || privado.quando_texto(ch.criado_em) || '.',
             'desde', ch.criado_em, 'url', '#/quarto', 'urgente', true, 'ficticio', false)), '[]'::jsonb)
      into v_x
    from public.chamadas_ajuda ch join public.comodos c on c.id = ch.comodo_id
    where c.casa_id = p_casa and ch.atendida_em is null and ch.criado_em > now() - interval '24 hours';
    v_itens := v_itens || v_x;
  end if;

  -- placas que pararam de enviar
  if privado.ve_projeto(p_casa, 'vigia') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'tipo', 'placa', 'titulo', format('Placa “%s” sem enviar', d.nome),
             'texto', format('Último contato %s (há %s). Pode ser a energia ou a internet.',
                             privado.quando_texto(coalesce(d.ultimo_contato_em, a.desde)),
                             privado.duracao_texto(extract(epoch from now() - coalesce(d.ultimo_contato_em, a.desde)))),
             'desde', coalesce(d.ultimo_contato_em, a.desde), 'url', '#/vigia', 'urgente', false,
             'ficticio', d.origem = 'simulado')), '[]'::jsonb)
      into v_x
    from privado.alertas a join public.dispositivos d on d.id = a.alvo
    where a.tipo = 'placa' and d.casa_id = p_casa and d.ativo and (d.origem = 'real' or v_dono);
    v_itens := v_itens || v_x;
  end if;

  -- planta pedindo água
  select coalesce(jsonb_agg(jsonb_build_object(
           'tipo', 'rega', 'titulo', 'Hora de regar ' || coalesce(p.config ->> 'nome_aviso', s.projeto),
           'texto', format('O solo está em %s%%; a rega é abaixo de %s%%.',
                           privado.num(u.valor), privado.num((p.config ->> 'limiar_rega')::double precision)),
           'desde', a.desde, 'url', '#/planta/' || s.projeto, 'urgente', false,
           'ficticio', d.origem = 'simulado')), '[]'::jsonb)
    into v_x
  from privado.alertas a
  join public.sensores s on s.id = a.alvo
  join public.dispositivos d on d.id = s.dispositivo_id
  join public.projetos p on p.casa_id = s.casa_id and p.chave = s.projeto
  cross join lateral (select l.valor from public.leituras l where l.sensor_id = s.id
                      order by l.medido_em desc limit 1) u
  where a.tipo = 'rega' and s.casa_id = p_casa and d.ativo and (d.origem = 'real' or v_dono)
    and privado.ve_projeto(p_casa, s.projeto);
  v_itens := v_itens || v_x;

  -- CO₂ alto no quarto
  if privado.ve_projeto(p_casa, 'co2') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'tipo', 'ar', 'titulo', format('CO₂ alto: %s ppm', privado.milhar(u.valor)),
             'texto', 'Desde ' || to_char(a.desde at time zone v_fuso, 'HH24:MI') || '. Abrir a porta ou a janela ajuda.',
             'desde', a.desde, 'url', '#/ar', 'urgente', false, 'ficticio', d.origem = 'simulado')), '[]'::jsonb)
      into v_x
    from privado.alertas a
    join public.sensores s on s.id = a.alvo
    join public.dispositivos d on d.id = s.dispositivo_id
    cross join lateral (select l.valor from public.leituras l where l.sensor_id = s.id
                        order by l.medido_em desc limit 1) u
    where a.tipo = 'ar' and s.casa_id = p_casa and d.ativo and (d.origem = 'real' or v_dono);
    v_itens := v_itens || v_x;
  end if;

  -- chuva chegando (previsão de modelo, hora a hora)
  if privado.ve_projeto(p_casa, 'guarda_chuva') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'tipo', 'chuva',
             'titulo', case when (a.dados ->> 'inicio')::timestamptz <= now() then 'Chuva prevista agora' else 'Chuva chegando' end,
             'texto', format('Previsão de chuva das %s às %s. É previsão do modelo, hora a hora.',
                             to_char((a.dados ->> 'inicio')::timestamptz at time zone v_fuso, 'HH24:MI'),
                             to_char((a.dados ->> 'fim')::timestamptz at time zone v_fuso, 'HH24:MI')),
             'desde', a.desde, 'url', '#/guarda-chuva', 'urgente', false, 'ficticio', false)), '[]'::jsonb)
      into v_x
    from privado.alertas a
    where a.tipo = 'chuva' and a.alvo = p_casa and (a.dados ->> 'fim')::timestamptz > now();
    v_itens := v_itens || v_x;
  end if;

  return coalesce((select jsonb_agg(i order by (i ->> 'urgente')::boolean desc, (i ->> 'desde')::timestamptz desc)
                   from jsonb_array_elements(v_itens) i), '[]'::jsonb);
end;
$$;


-- ---------------------------------------------------------------------
-- 7. Permissões
-- ---------------------------------------------------------------------
revoke all on function privado.relatorio_periodo(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.avisos_nao_lidos(uuid), public.marcar_avisos_lidos(uuid),
                       public.resumo_periodo(uuid, text, date), public.alertas_abertos(uuid) from public, anon;
grant execute on function public.avisos_nao_lidos(uuid), public.marcar_avisos_lidos(uuid),
                          public.resumo_periodo(uuid, text, date), public.alertas_abertos(uuid) to authenticated;
