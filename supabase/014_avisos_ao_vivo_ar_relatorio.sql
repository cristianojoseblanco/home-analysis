-- =====================================================================
-- Home Analysis — 014: avisos dos projetos, chuva chegando, modo ao vivo
-- das placas (montagem, calibração e mapa do Wi-Fi), ar do quarto (CO₂),
-- plano grátis, relatório mensal e estações oficiais (INMET)
-- =====================================================================
-- Rode DEPOIS do 013, uma vez, no SQL Editor do Supabase.
--
-- O que entra:
--   1. Avisos novos no celular:
--      • Quarto: chamada de ajuda na hora, para todos (como o SOS), e
--        "fulano está indo" quando alguém atende.
--      • Encomendas: "sua encomenda chegou" (quando outra pessoa recebe),
--        "chegou uma encomenda fora da lista", o resumo da manhã das que
--        chegam hoje e o "encomenda atrasada?". O código de rastreio nunca
--        vai no aviso.
--      • Fora de casa: "fulano chegou em casa", "chegou bem" e "está a
--        caminho", só de quem compartilha os deslocamentos.
--      • Banho: "seu banho acaba em 5 minutos".
--      • Chuva chegando: a função de avisos olha a previsão a cada 15 min.
--      • Relatório do mês, no dia 1.
--      • CO₂ alto (quem quiser).
--   2. "Não incomodar" por tipo: SOS, chamada do quarto e banho passam (são
--      na hora ou foram pedidos); chuva chegando e CO₂ alto não vão (depois
--      perdem o sentido); o resto espera o horário acabar.
--   3. Modo ao vivo das placas: por 5 a 120 minutos a placa real manda uma
--      leitura a cada 5 segundos, para a montagem, a calibração do sensor de
--      solo e o mapa do Wi-Fi. Essas leituras ficam numa tabela à parte e
--      somem em 2 dias: não entram no histórico nem disparam avisos (o
--      sensor no ar, na calibração, não vira "hora de regar").
--   4. Mapa do Wi-Fi: planta da casa, posição do roteador e pontos medidos.
--   5. Ar do quarto: grandeza CO₂ e a placa com o SCD41.
--   6. Plano grátis: leituras com mais de 90 dias viram médias por hora; o
--      dono vê no Perfil quanto do plano está em uso.
--   7. Relatório mensal da casa.
--   8. Estações oficiais (INMET): guarda as leituras horárias da estação
--      escolhida, se houver um token do INMET (pedido por e-mail a eles).
--
-- Dados fictícios: continuam marcados. O modo ao vivo é só para placa real;
-- aviso que vem do simulador segue só para o dono, com "Fictício ·".
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tipos novos de aviso e as escolhas de cada pessoa
-- ---------------------------------------------------------------------
alter table public.notificacoes drop constraint notificacoes_tipo_check;
alter table public.notificacoes add constraint notificacoes_tipo_check check (tipo in (
  'rega', 'placa', 'internet', 'banho', 'sos', 'guarda_chuva', 'teste',
  'quarto', 'encomenda', 'chegada', 'chuva', 'relatorio', 'ar'));

alter table public.preferencias_aviso
  add column encomendas boolean not null default true,    -- chegou, chega hoje, atrasada
  add column chegadas   boolean not null default true,    -- "fulano chegou em casa"
  add column chuva      boolean not null default false,   -- chuva chegando nas próximas horas
  add column relatorio  boolean not null default true,    -- relatório do mês, no dia 1
  add column ar         boolean not null default false;   -- CO₂ alto

alter table privado.alertas drop constraint alertas_tipo_check;
alter table privado.alertas add constraint alertas_tipo_check
  check (tipo in ('rega', 'placa', 'internet', 'chuva', 'ar'));

insert into privado.config (chave, valor) values
  ('ao_vivo_intervalo_s', '5'),       -- modo ao vivo: uma leitura a cada 5 s
  ('guardar_leituras_dias', '90'),    -- depois disso, só a média de cada hora
  ('limite_banco_mb', '500'),         -- banco do plano grátis do Supabase
  ('limite_funcao_mes', '500000'),    -- chamadas de funções por mês no plano grátis
  ('co2_alto_ppm', '1400'),           -- avisa acima disso...
  ('co2_alto_min', '15'),             -- ...por pelo menos esse tempo
  ('co2_rearme_ppm', '1000')          -- e só avisa de novo depois de baixar disso
on conflict (chave) do nothing;

-- 1520 → "1.520" (o jeito brasileiro de escrever milhar)
create function privado.milhar(p double precision)
returns text
language sql immutable set search_path = ''
as $$
  select regexp_replace(round(p)::bigint::text, '(\d)(?=(\d{3})+$)', '\1.', 'g');
$$;


-- ---------------------------------------------------------------------
-- 2. Pôr um aviso na caixa de saída (tipos novos e o "não incomodar")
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
  if not v_quer then return null; end if;
  if p_ficticio and not coalesce(v_pref.ficticios, true) then return null; end if;

  -- não incomodar: passa (é na hora ou a pessoa pediu), descarta (depois
  -- não serve mais) ou espera o horário acabar
  v_silencio := case
    when p_tipo in ('sos', 'teste', 'quarto', 'banho') then 'passa'
    when p_tipo in ('chuva', 'ar') then 'descarta'
    else 'espera' end;
  if v_silencio <> 'passa' and v_pref.silencio_inicio is not null
     and privado.no_silencio(v_local::time, v_pref.silencio_inicio, v_pref.silencio_fim) then
    if v_silencio = 'descarta' then
      return null;
    end if;
    v_apos := (case when v_pref.silencio_fim > v_local::time then v_local::date else v_local::date + 1 end
               + v_pref.silencio_fim) at time zone v_fuso;
  end if;

  insert into public.notificacoes (user_id, casa_id, tipo, titulo, corpo, url, ficticio, urgente, tag, enviar_apos)
  values (p_user, p_casa, p_tipo,
          left(case when p_ficticio then 'Fictício · ' || p_titulo else p_titulo end, 120),
          left(coalesce(p_corpo, ''), 400), p_url, p_ficticio, p_urgente, left(p_tag, 80), v_apos)
  returning id into v_id;
  return v_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. Quarto: chamada de ajuda na hora
-- ---------------------------------------------------------------------
create function privado.avisar_chamada_ajuda()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa   uuid;
  v_comodo text;
  v_nome   text := privado.nome_de(new.user_id);
  v_u      uuid;
begin
  select c.casa_id, c.nome into v_casa, v_comodo from public.comodos c where c.id = new.comodo_id;
  if v_casa is null then return null; end if;
  for v_u in select privado.destinatarios(v_casa, 'quarto') loop
    if v_u <> new.user_id then
      perform privado.avisar(v_u, v_casa, 'quarto', 'Chamada de ajuda · ' || v_comodo,
        format('%s chamou ajuda %s. Toque para abrir e dizer que vai.', v_nome, privado.quando_texto(new.criado_em)),
        '#/quarto', false, true, 'quarto-' || new.id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger avisar_chamada_ajuda after insert on public.chamadas_ajuda
  for each row execute function privado.avisar_chamada_ajuda();

create function privado.avisar_chamada_atendida()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa   uuid;
  v_comodo text;
  v_quem   text := privado.nome_de(new.atendida_por);
  v_texto  text;
  v_u      uuid;
begin
  if old.atendida_em is not null or new.atendida_em is null then return null; end if;
  select c.casa_id, c.nome into v_casa, v_comodo from public.comodos c where c.id = new.comodo_id;
  if v_casa is null then return null; end if;
  if new.atendida_por is distinct from new.user_id then
    perform privado.avisar(new.user_id, v_casa, 'quarto', v_quem || ' está indo',
      format('Atendeu sua chamada de ajuda %s.', privado.quando_texto(new.atendida_em)),
      '#/quarto', false, false, 'quarto-' || new.id || '-resposta');
    v_texto := format('%s foi atender %s (%s).', v_quem, privado.nome_de(new.user_id), v_comodo);
  else
    v_texto := format('%s encerrou a própria chamada (%s).', v_quem, v_comodo);
  end if;
  -- mesma tag do alerta: no celular, este aviso toma o lugar da chamada
  for v_u in select privado.destinatarios(v_casa, 'quarto') loop
    if v_u is distinct from new.user_id and v_u is distinct from new.atendida_por then
      perform privado.avisar(v_u, v_casa, 'quarto', 'Chamada atendida', v_texto,
        '#/quarto', false, false, 'quarto-' || new.id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger avisar_chamada_atendida after update of atendida_em on public.chamadas_ajuda
  for each row execute function privado.avisar_chamada_atendida();


-- ---------------------------------------------------------------------
-- 4. Encomendas (o código de rastreio nunca vai no aviso)
-- ---------------------------------------------------------------------
create function privado.nome_encomenda(p_descricao text, p_padrao text default 'a encomenda')
returns text
language sql immutable set search_path = ''
as $$
  select coalesce('“' || nullif(btrim(p_descricao), '') || '”', p_padrao);
$$;

-- Outra pessoa marcou como recebida: avisa quem cadastrou.
create function privado.avisar_encomenda_recebida()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.recebida_em is not null or new.recebida_em is null then return null; end if;
  if new.recebida_por is not distinct from new.criado_por then return null; end if;
  if not privado.ve_projeto_de(new.criado_por, new.casa_id, 'encomendas') then return null; end if;
  perform privado.avisar(new.criado_por, new.casa_id, 'encomenda', 'Sua encomenda chegou',
    format('%s recebeu %s %s.', privado.nome_de(new.recebida_por), privado.nome_encomenda(new.descricao),
           privado.quando_texto(new.recebida_em)),
    '#/encomendas', false, false, 'encomenda-' || new.id);
  return null;
end;
$$;
create trigger avisar_encomenda_recebida after update of recebida_em on public.encomendas
  for each row execute function privado.avisar_encomenda_recebida();

-- Chegou uma encomenda que não estava na lista: avisa os outros.
create function privado.avisar_encomenda_sem_aviso()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_u uuid;
begin
  if not new.chegou_sem_aviso then return null; end if;
  for v_u in select privado.destinatarios(new.casa_id, 'encomendas') loop
    if v_u <> new.criado_por then
      perform privado.avisar(v_u, new.casa_id, 'encomenda', 'Chegou uma encomenda',
        format('%s recebeu %s %s, fora da lista. É sua? Veja no app.', privado.nome_de(new.criado_por),
               privado.nome_encomenda(new.descricao, 'uma encomenda'), privado.quando_texto(coalesce(new.recebida_em, new.criado_em))),
        '#/encomendas', false, false, 'encomenda-' || new.id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger avisar_encomenda_sem_aviso after insert on public.encomendas
  for each row execute function privado.avisar_encomenda_sem_aviso();

-- Resumo da manhã (rodado pelas rotinas, às 8h): as encomendas previstas
-- para hoje, para todos que veem o projeto (quem estiver em casa recebe), e
-- "atrasada?" para quem cadastrou, no dia seguinte ao fim da previsão.
create function privado.encomendas_do_dia(p_dia date default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_dia   date := coalesce(p_dia, (now() at time zone privado.config_texto('fuso', 'America/Sao_Paulo'))::date);
  r       record;
  v_u     uuid;
  v_n     int;
  v_itens text;
  v_total int := 0;
begin
  for r in
    select distinct e.casa_id
    from public.encomendas e
    where e.recebida_em is null and e.previsao_inicio is not null
      and (e.previsao_inicio = v_dia or coalesce(e.previsao_fim, e.previsao_inicio) = v_dia)
  loop
    for v_u in select privado.destinatarios(r.casa_id, 'encomendas') loop
      select count(*)::int,
             string_agg(x.txt, ' · ' order by x.rn) filter (where x.rn <= 3)
        into v_n, v_itens
      from (
        select row_number() over (order by (e.criado_por = v_u) desc, e.id) as rn,
               coalesce(nullif(btrim(e.descricao), ''), 'Encomenda sem descrição')
               || ' (' || case when e.criado_por = v_u then 'sua' else 'de ' || privado.nome_de(e.criado_por) end
               || case when coalesce(e.previsao_fim, e.previsao_inicio) > v_dia
                         then ', pode chegar até ' || to_char(e.previsao_fim, 'DD/MM')
                       when e.previsao_inicio < v_dia then ', último dia previsto'
                       else '' end
               || ')' as txt
        from public.encomendas e
        where e.casa_id = r.casa_id and e.recebida_em is null and e.previsao_inicio is not null
          and (e.previsao_inicio = v_dia or coalesce(e.previsao_fim, e.previsao_inicio) = v_dia)
      ) x;
      if v_n = 0 then continue; end if;
      if v_n > 3 then
        v_itens := v_itens || format(' · e mais %s', v_n - 3);
      end if;
      if privado.avisar(v_u, r.casa_id, 'encomenda',
           case when v_n = 1 then 'Encomenda prevista para hoje' else format('%s encomendas previstas para hoje', v_n) end,
           v_itens, '#/encomendas', false, false, 'encomendas-hoje') is not null then
        v_total := v_total + 1;
      end if;
    end loop;
  end loop;

  for r in
    select e.* from public.encomendas e
    where e.recebida_em is null and e.previsao_inicio is not null
      and coalesce(e.previsao_fim, e.previsao_inicio) = v_dia - 1
  loop
    if privado.ve_projeto_de(r.criado_por, r.casa_id, 'encomendas') then
      if privado.avisar(r.criado_por, r.casa_id, 'encomenda', 'Encomenda atrasada?',
           format('A previsão de %s terminou ontem e ela ainda não foi marcada como recebida. Se já chegou, marque no app.',
                  privado.nome_encomenda(r.descricao)),
           '#/encomendas', false, false, 'encomenda-' || r.id) is not null then
        v_total := v_total + 1;
      end if;
    end if;
  end loop;
  return v_total;
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Fora de casa: "chegou bem" (só de quem compartilha os deslocamentos)
-- ---------------------------------------------------------------------
create function privado.avisar_chegada()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_nome    text := privado.nome_de(new.user_id);
  v_destino text := nullif(btrim(new.destino), '');
  v_quando  text := privado.quando_texto(new.criado_em);
  v_titulo  text;
  v_corpo   text;
  v_u       uuid;
begin
  if new.tipo::text not in ('a_caminho', 'chegou_destino', 'chegou_casa') then return null; end if;
  if not privado.compartilha(new.casa_id, new.user_id) then return null; end if;
  if new.tipo::text = 'chegou_casa' then
    v_titulo := v_nome || ' chegou em casa';
    v_corpo := format('Chegou em segurança %s.', v_quando);
  elsif new.tipo::text = 'chegou_destino' then
    v_titulo := v_nome || ' chegou bem';
    v_corpo := case when v_destino is null then format('Chegou ao destino %s.', v_quando)
                    else format('Destino: %s. Chegou %s.', v_destino, v_quando) end;
  else
    v_titulo := v_nome || ' está a caminho';
    v_corpo := case when v_destino is null then format('Avisou %s.', v_quando)
                    else format('Destino: %s. Avisou %s.', v_destino, v_quando) end;
  end if;
  -- mesma tag por pessoa: o "chegou" toma o lugar do "a caminho" no celular
  for v_u in select privado.destinatarios(new.casa_id, 'fora') loop
    if v_u <> new.user_id then
      perform privado.avisar(v_u, new.casa_id, 'chegada', v_titulo, v_corpo, '#/fora', false, false,
                             'chegada-' || new.user_id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger avisar_chegada after insert on public.deslocamentos
  for each row execute function privado.avisar_chegada();


-- ---------------------------------------------------------------------
-- 6. Banho: "seu banho acaba em 5 minutos" (a cada minuto)
-- ---------------------------------------------------------------------
alter table public.banhos add column aviso_fim_em timestamptz;

create function privado.avisar_fim_banho()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r      record;
  v_fila int;
  v_n    int := 0;
  v_fuso text := privado.config_texto('fuso', 'America/Sao_Paulo');
begin
  for r in
    update public.banhos b
    set aviso_fim_em = now()
    from public.casas c, public.chuveiros ch
    where c.id = b.casa_id and ch.id = b.chuveiro_id
      and b.desligado_em is null and b.aviso_fim_em is null and b.ligado_por is not null
      and c.minutos_banho >= 10
      and now() >= b.ligado_em + make_interval(mins => c.minutos_banho - 5)
      and now() <  b.ligado_em + make_interval(mins => c.minutos_banho)
    returning b.id, b.casa_id, b.ligado_por, b.ligado_em, c.minutos_banho, ch.nome as chuveiro
  loop
    if not privado.ve_projeto_de(r.ligado_por, r.casa_id, 'banho') then continue; end if;
    select count(*) into v_fila from public.fila_banho f where f.casa_id = r.casa_id and f.saiu_em is null;
    if privado.avisar(r.ligado_por, r.casa_id, 'banho', 'Seu banho acaba em 5 minutos',
         format('O tempo no chuveiro %s termina às %s.%s', r.chuveiro,
                to_char((r.ligado_em + make_interval(mins => r.minutos_banho)) at time zone v_fuso, 'HH24:MI'),
                case when v_fila = 1 then ' Tem 1 pessoa esperando na fila.'
                     when v_fila > 1 then format(' Tem %s pessoas esperando na fila.', v_fila)
                     else '' end),
         '#/banho', false, false, 'banho-fim') is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;


-- ---------------------------------------------------------------------
-- 7. Chuva chegando
-- ---------------------------------------------------------------------
-- A cada 15 minutos o banco acorda a função de avisos, que olha a previsão
-- de hora em hora do Open-Meteo (modelo do tempo, não radar) para as casas
-- onde alguém quer o aviso, e conta aqui o que decidiu. Um aviso por chuva:
-- só avisa de novo depois que a chuva prevista acabou há mais de 3 horas.
create function privado.chuva_casas()
returns table (casa_id uuid, latitude numeric, longitude numeric)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.latitude, c.longitude
  from public.casas c
  where c.latitude is not null
    and exists (select 1 from privado.destinatarios(c.id, 'guarda_chuva') d (id)
                join public.preferencias_aviso p on p.user_id = d.id and p.chuva);
$$;

create function privado.concluir_chuva(p_casa uuid, p_inicio timestamptz, p_fim timestamptz, p_titulo text, p_corpo text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_alerta privado.alertas;
  v_u      uuid;
  v_n      int := 0;
begin
  select * into v_alerta from privado.alertas where tipo = 'chuva' and alvo = p_casa for update;
  if v_alerta.alvo is not null and (v_alerta.dados ->> 'fim')::timestamptz + interval '3 hours' > p_inicio then
    -- a mesma chuva (ou a previsão só mudou um pouco): não avisa de novo
    update privado.alertas
    set dados = jsonb_build_object('inicio', v_alerta.dados ->> 'inicio',
                                   'fim', greatest((v_alerta.dados ->> 'fim')::timestamptz, p_fim))
    where tipo = 'chuva' and alvo = p_casa;
    return 0;
  end if;
  insert into privado.alertas (tipo, alvo, dados)
  values ('chuva', p_casa, jsonb_build_object('inicio', p_inicio, 'fim', p_fim))
  on conflict (tipo, alvo) do update set desde = now(), dados = excluded.dados;
  for v_u in select privado.destinatarios(p_casa, 'guarda_chuva') loop
    if privado.avisar(v_u, p_casa, 'chuva', p_titulo, p_corpo, '#/guarda-chuva', false, false, 'chuva-' || p_casa) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;


-- ---------------------------------------------------------------------
-- 8. Modo ao vivo das placas (montagem, calibração e mapa do Wi-Fi)
-- ---------------------------------------------------------------------
-- Uma sessão por vez em cada placa. Enquanto ela vale, o que a placa mede
-- vai para leituras_ao_vivo (fora do histórico, apagado em 2 dias).
create table public.sessoes_ao_vivo (
  id             bigint generated always as identity primary key,
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  motivo         text not null check (motivo in ('montagem', 'wifi')),
  inicio         timestamptz not null default now(),
  fim            timestamptz not null,
  criado_por     uuid references public.perfis (id) on delete set null,
  check (fim > inicio)
);
create index sessoes_ao_vivo_disp on public.sessoes_ao_vivo (dispositivo_id, fim desc);

create table public.leituras_ao_vivo (
  sensor_id   uuid not null references public.sensores (id) on delete cascade,
  medido_em   timestamptz not null,
  valor       double precision not null,
  bruto       double precision,
  recebido_em timestamptz not null default now(),
  primary key (sensor_id, medido_em)
);
comment on table public.leituras_ao_vivo is 'Leituras do modo ao vivo (a cada 5 s). Fora do histórico; apagadas em 2 dias.';

alter table public.sessoes_ao_vivo  enable row level security;
alter table public.leituras_ao_vivo enable row level security;
revoke all on public.sessoes_ao_vivo, public.leituras_ao_vivo from anon, authenticated;

-- A sessão que vale agora (ou null), no formato que a placa lê.
create function privado.ao_vivo_da_placa(p_dispositivo uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'motivo', s.motivo, 'ate', s.fim,
    'restante_s', greatest(0, ceil(extract(epoch from s.fim - now())))::int,
    'intervalo_s', privado.config_numero('ao_vivo_intervalo_s', 5)::int)
  from public.sessoes_ao_vivo s
  where s.dispositivo_id = p_dispositivo and s.fim > now()
  order by s.fim desc
  limit 1;
$$;

create function public.iniciar_ao_vivo(p_dispositivo uuid, p_motivo text default 'montagem', p_minutos int default 30)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  d    public.dispositivos;
  v_id bigint;
begin
  select * into d from public.dispositivos where id = p_dispositivo;
  if d.id is null or not privado.eh_dono(d.casa_id) then
    raise exception 'Placa não encontrada.' using errcode = '28000';
  end if;
  if d.origem <> 'real' then
    raise exception 'O modo ao vivo é só para a placa real (a simulada não liga nem desliga). Use a demonstração com dados fictícios.';
  end if;
  if not d.ativo then
    raise exception 'A placa está pausada. Retome a placa antes.';
  end if;
  if p_motivo not in ('montagem', 'wifi') then
    raise exception 'Motivo inválido.';
  end if;
  if p_minutos is null or p_minutos < 5 or p_minutos > 120 then
    raise exception 'Escolha de 5 a 120 minutos.';
  end if;
  update public.sessoes_ao_vivo set fim = now()
  where dispositivo_id = p_dispositivo and fim > now() and inicio < now();
  delete from public.sessoes_ao_vivo where dispositivo_id = p_dispositivo and inicio >= now();
  insert into public.sessoes_ao_vivo (dispositivo_id, motivo, fim, criado_por)
  values (p_dispositivo, p_motivo, now() + make_interval(mins => p_minutos), (select auth.uid()))
  returning id into v_id;
  return jsonb_build_object('id', v_id) || privado.ao_vivo_da_placa(p_dispositivo);
end;
$$;

create function public.encerrar_ao_vivo(p_dispositivo uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.dispositivos d where d.id = p_dispositivo and privado.eh_dono(d.casa_id)) then
    raise exception 'Placa não encontrada.' using errcode = '28000';
  end if;
  delete from public.sessoes_ao_vivo where dispositivo_id = p_dispositivo and inicio >= now();
  update public.sessoes_ao_vivo set fim = now()
  where dispositivo_id = p_dispositivo and fim > now();
end;
$$;

-- O que a tela do modo ao vivo mostra: a placa, a sessão e as leituras dos
-- últimos segundos de cada sensor (do modo ao vivo; sem sessão, as últimas
-- do histórico). Só o dono.
create function public.ao_vivo(p_dispositivo uuid, p_segundos int default 120)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  d      public.dispositivos;
  v_seg  int := least(greatest(coalesce(p_segundos, 120), 10), 900);
begin
  select * into d from public.dispositivos where id = p_dispositivo;
  if d.id is null or not privado.eh_dono(d.casa_id) then
    raise exception 'Placa não encontrada.' using errcode = '28000';
  end if;
  return jsonb_build_object(
    'agora', now(),
    'dispositivo', jsonb_build_object(
      'id', d.id, 'nome', d.nome, 'origem', d.origem, 'ativo', d.ativo, 'modelo', d.modelo,
      'intervalo_s', d.intervalo_s, 'firmware', d.firmware, 'ultimo_contato_em', d.ultimo_contato_em),
    'sessao', privado.ao_vivo_da_placa(d.id),
    'ultima_sessao', (select jsonb_build_object('motivo', s.motivo, 'inicio', s.inicio, 'fim', s.fim)
                      from public.sessoes_ao_vivo s where s.dispositivo_id = d.id
                      order by s.fim desc limit 1),
    'sensores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'chave', s.chave, 'grandeza', s.grandeza, 'nome', g.nome, 'unidade', g.unidade,
               'projeto', s.projeto, 'modelo', s.modelo,
               'calibracao', case when s.grandeza = 'umidade_solo' then jsonb_build_object(
                   'seco', s.calib_seco, 'molhado', s.calib_molhado, 'padrao', s.calib_padrao,
                   'calibrado_em', s.calibrado_em) end,
               'ao_vivo', coalesce((
                 select jsonb_agg(jsonb_build_array(extract(epoch from v.medido_em), v.valor, v.bruto) order by v.medido_em)
                 from (select a.medido_em, a.valor, a.bruto from public.leituras_ao_vivo a
                       where a.sensor_id = s.id and a.medido_em > now() - make_interval(secs => v_seg)
                       order by a.medido_em desc limit 200) v), '[]'::jsonb),
               'ultima', (select jsonb_build_object('valor', l.valor, 'bruto', l.bruto, 'medido_em', l.medido_em)
                          from public.leituras l where l.sensor_id = s.id order by l.medido_em desc limit 1))
             order by s.projeto nulls first, s.chave)
      from public.sensores s join public.grandezas g on g.chave = s.grandeza
      where s.dispositivo_id = d.id), '[]'::jsonb));
end;
$$;

-- Sessões ao vivo das placas da casa (o Vigia marca esses períodos, que
-- não têm leituras no histórico).
create function public.sessoes_ao_vivo_casa(p_casa uuid, p_desde timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (privado.ve_projeto(p_casa, 'vigia') or privado.eh_dono(p_casa)) then
    raise exception 'Sem acesso.' using errcode = '28000';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('dispositivo_id', s.dispositivo_id, 'motivo', s.motivo,
                                        'inicio', s.inicio, 'fim', least(s.fim, now())) order by s.inicio)
    from public.sessoes_ao_vivo s
    join public.dispositivos d on d.id = s.dispositivo_id
    where d.casa_id = p_casa and s.fim > p_desde and s.inicio < now()), '[]'::jsonb);
end;
$$;

-- Configuração da placa: igual ao 011, mais o modo ao vivo.
create or replace function public.config_dispositivo(p_token text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_disp public.dispositivos;
begin
  if p_token is null or p_token !~ '^ha_[0-9a-f]{64}$' then
    raise exception 'Token inválido.' using errcode = '28000';
  end if;
  select * into v_disp from public.dispositivos where token_hash = privado.hash_token(p_token);
  if v_disp.id is null then
    raise exception 'Token inválido.' using errcode = '28000';
  end if;
  update public.dispositivos set ultimo_contato_em = now() where id = v_disp.id;
  return jsonb_build_object(
    'nome', v_disp.nome,
    'origem', v_disp.origem,
    'ativo', v_disp.ativo,
    'intervalo_s', v_disp.intervalo_s,
    'ao_vivo', privado.ao_vivo_da_placa(v_disp.id),
    'sensores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'chave', s.chave, 'grandeza', s.grandeza, 'unidade', g.unidade,
               'projeto', s.projeto, 'modelo', s.modelo, 'envia_bruto', g.usa_bruto)
             order by s.chave)
      from public.sensores s join public.grandezas g on g.chave = s.grandeza
      where s.dispositivo_id = v_disp.id), '[]'::jsonb));
end;
$$;

-- Recebe leituras: igual ao 011, mas o que foi medido durante uma sessão
-- ao vivo vai para leituras_ao_vivo. A resposta diz se há sessão (a placa
-- entra e sai do modo ao vivo por ela).
create or replace function public.registrar_leituras(
  p_token    text,
  p_leituras jsonb,
  p_firmware text default null,
  p_origem   public.origem_dado default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_disp       public.dispositivos;
  v_sensores   jsonb;
  v_quadro     jsonb;
  v_par        record;
  v_sensor     jsonb;
  v_instante   timestamptz;
  v_num        double precision;
  v_valor      double precision;
  v_bruto      double precision;
  v_vivo       boolean;
  v_janelas    jsonb;
  v_n          int;
  v_idx        int := 0;
  v_aceitas    int := 0;
  v_ao_vivo    int := 0;
  v_duplicadas int := 0;
  v_rejeitadas int := 0;
  v_erros      jsonb := '[]'::jsonb;
  v_min        timestamptz := now() - interval '62 days';
  v_max        timestamptz := now() + interval '10 minutes';
begin
  if p_token is null or p_token !~ '^ha_[0-9a-f]{64}$' then
    raise exception 'Token inválido.' using errcode = '28000';
  end if;
  select * into v_disp from public.dispositivos where token_hash = privado.hash_token(p_token);
  if v_disp.id is null then
    raise exception 'Token inválido.' using errcode = '28000';
  end if;
  if not v_disp.ativo then
    raise exception 'Esta placa está pausada no app.' using errcode = '28000';
  end if;
  if p_origem is not null and p_origem <> v_disp.origem then
    raise exception 'Origem declarada (%) não bate com a placa (%). Nada foi gravado.', p_origem, v_disp.origem
      using errcode = '28000';
  end if;
  if jsonb_typeof(p_leituras) is distinct from 'array' then
    raise exception 'p_leituras precisa ser uma lista de quadros.';
  end if;
  if jsonb_array_length(p_leituras) > 300 then
    raise exception 'No máximo 300 quadros por envio.';
  end if;

  select coalesce(jsonb_object_agg(s.chave, jsonb_build_object(
           'id', s.id, 'bruto', g.usa_bruto, 'min', g.minimo, 'max', g.maximo,
           'seco', s.calib_seco, 'molhado', s.calib_molhado)), '{}'::jsonb)
    into v_sensores
  from public.sensores s join public.grandezas g on g.chave = s.grandeza
  where s.dispositivo_id = v_disp.id;

  -- janelas das sessões ao vivo dos últimos 62 dias (com folga do relógio)
  select coalesce(jsonb_agg(jsonb_build_array(s.inicio - interval '10 seconds', s.fim + interval '2 minutes')), '[]'::jsonb)
    into v_janelas
  from public.sessoes_ao_vivo s
  where s.dispositivo_id = v_disp.id and s.fim > v_min;

  for v_quadro in select value from jsonb_array_elements(p_leituras) loop
    v_idx := v_idx + 1;

    if jsonb_typeof(v_quadro) <> 'object' or jsonb_typeof(v_quadro -> 'v') is distinct from 'object' then
      v_rejeitadas := v_rejeitadas + 1;
      if jsonb_array_length(v_erros) < 10 then
        v_erros := v_erros || jsonb_build_object('quadro', v_idx, 'motivo', 'quadro sem "v" (objeto sensor → valor)');
      end if;
      continue;
    end if;

    v_instante := privado.instante_quadro(v_quadro -> 't');
    if v_instante is null or v_instante < v_min or v_instante > v_max then
      select count(*) into v_n from jsonb_object_keys(v_quadro -> 'v');
      v_rejeitadas := v_rejeitadas + v_n;
      if jsonb_array_length(v_erros) < 10 then
        v_erros := v_erros || jsonb_build_object('quadro', v_idx,
          'motivo', 'instante inválido ou fora dos últimos 62 dias (use segundos desde 1970, UTC)');
      end if;
      continue;
    end if;

    v_vivo := jsonb_array_length(v_janelas) > 0 and exists (
      select 1 from jsonb_array_elements(v_janelas) j
      where v_instante between (j ->> 0)::timestamptz and (j ->> 1)::timestamptz);

    for v_par in select key, value from jsonb_each(v_quadro -> 'v') loop
      v_sensor := v_sensores -> v_par.key;
      if v_sensor is null then
        v_rejeitadas := v_rejeitadas + 1;
        if jsonb_array_length(v_erros) < 10 then
          v_erros := v_erros || jsonb_build_object('quadro', v_idx, 'sensor', v_par.key, 'motivo', 'sensor não existe nesta placa');
        end if;
        continue;
      end if;
      if jsonb_typeof(v_par.value) <> 'number' then
        v_rejeitadas := v_rejeitadas + 1;
        if jsonb_array_length(v_erros) < 10 then
          v_erros := v_erros || jsonb_build_object('quadro', v_idx, 'sensor', v_par.key, 'motivo', 'valor não é número');
        end if;
        continue;
      end if;

      v_num := (v_par.value #>> '{}')::double precision;
      if v_num < (v_sensor ->> 'min')::double precision or v_num > (v_sensor ->> 'max')::double precision then
        v_rejeitadas := v_rejeitadas + 1;
        if jsonb_array_length(v_erros) < 10 then
          v_erros := v_erros || jsonb_build_object('quadro', v_idx, 'sensor', v_par.key, 'motivo', 'valor fora da faixa possível');
        end if;
        continue;
      end if;

      if (v_sensor ->> 'bruto')::boolean then
        v_bruto := v_num;
        v_valor := privado.umidade_solo(v_num, (v_sensor ->> 'seco')::double precision, (v_sensor ->> 'molhado')::double precision);
      else
        v_bruto := null;
        v_valor := v_num;
      end if;

      if v_vivo then
        insert into public.leituras_ao_vivo (sensor_id, medido_em, valor, bruto)
        values ((v_sensor ->> 'id')::uuid, v_instante, v_valor, v_bruto)
        on conflict (sensor_id, medido_em) do nothing;
      else
        insert into public.leituras (sensor_id, medido_em, valor, bruto, origem)
        values ((v_sensor ->> 'id')::uuid, v_instante, v_valor, v_bruto, v_disp.origem)
        on conflict (sensor_id, medido_em) do nothing;
      end if;
      get diagnostics v_n = row_count;
      if v_n = 1 then
        v_aceitas := v_aceitas + 1;
        if v_vivo then v_ao_vivo := v_ao_vivo + 1; end if;
      else
        v_duplicadas := v_duplicadas + 1;
      end if;
    end loop;
  end loop;

  update public.dispositivos
  set ultimo_contato_em = now(), firmware = coalesce(left(p_firmware, 40), firmware)
  where id = v_disp.id;

  return jsonb_build_object(
    'aceitas', v_aceitas, 'duplicadas', v_duplicadas, 'rejeitadas', v_rejeitadas,
    'erros', v_erros, 'origem', v_disp.origem, 'intervalo_s', v_disp.intervalo_s,
    'ao_vivo', privado.ao_vivo_da_placa(v_disp.id), 'ao_vivo_aceitas', v_ao_vivo);
end;
$$;

-- Calibração: aceita o método "assistente" (a mediana das leituras ao vivo
-- que a tela de calibração juntou) e recalcula também as leituras ao vivo.
alter table public.calibracoes drop constraint calibracoes_metodo_check;
alter table public.calibracoes add constraint calibracoes_metodo_check
  check (metodo in ('ultima_leitura', 'manual', 'padrao', 'assistente'));

create or replace function public.calibrar_sensor(
  p_sensor uuid,
  p_tipo   text,
  p_bruto  double precision default null,
  p_metodo text default 'manual')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.sensores;
  v_n int;
begin
  select * into v_s from public.sensores where id = p_sensor;
  if v_s.id is null or not privado.eh_dono(v_s.casa_id) then
    raise exception 'Sensor não encontrado.';
  end if;
  if v_s.grandeza <> 'umidade_solo' then
    raise exception 'Só sensores de solo são calibrados.';
  end if;
  if p_tipo not in ('seco', 'molhado', 'padrao') then
    raise exception 'Tipo de calibração inválido.';
  end if;

  if p_tipo = 'padrao' then
    update public.sensores
    set calib_seco = 2800, calib_molhado = 1250, calib_padrao = true, calibrado_em = now()
    where id = p_sensor;
    insert into public.calibracoes (sensor_id, tipo, bruto, metodo, feito_por)
    values (p_sensor, 'padrao', null, 'padrao', (select auth.uid()));
  else
    if p_metodo not in ('ultima_leitura', 'manual', 'assistente') then
      raise exception 'Método de calibração inválido.';
    end if;
    if p_bruto is null or p_bruto < 0 or p_bruto > 4095 then
      raise exception 'A leitura bruta vai de 0 a 4095.';
    end if;
    if p_tipo = 'seco' then
      if p_bruto - v_s.calib_molhado < 300 then
        raise exception 'O valor seco (%) precisa ficar pelo menos 300 acima do molhado (%). O sensor estava mesmo no ar?',
          round(p_bruto::numeric), round(v_s.calib_molhado::numeric);
      end if;
      update public.sensores set calib_seco = p_bruto, calib_padrao = false, calibrado_em = now() where id = p_sensor;
    else
      if v_s.calib_seco - p_bruto < 300 then
        raise exception 'O valor molhado (%) precisa ficar pelo menos 300 abaixo do seco (%). O sensor estava mesmo na água?',
          round(p_bruto::numeric), round(v_s.calib_seco::numeric);
      end if;
      update public.sensores set calib_molhado = p_bruto, calib_padrao = false, calibrado_em = now() where id = p_sensor;
    end if;
    insert into public.calibracoes (sensor_id, tipo, bruto, metodo, feito_por)
    values (p_sensor, p_tipo, p_bruto, p_metodo, (select auth.uid()));
  end if;

  select * into v_s from public.sensores where id = p_sensor;
  update public.leituras
  set valor = privado.umidade_solo(bruto, v_s.calib_seco, v_s.calib_molhado)
  where sensor_id = p_sensor and bruto is not null;
  get diagnostics v_n = row_count;
  update public.leituras_ao_vivo
  set valor = privado.umidade_solo(bruto, v_s.calib_seco, v_s.calib_molhado)
  where sensor_id = p_sensor and bruto is not null;

  return jsonb_build_object('seco', v_s.calib_seco, 'molhado', v_s.calib_molhado,
    'padrao', v_s.calib_padrao, 'recalculadas', v_n);
end;
$$;


-- ---------------------------------------------------------------------
-- 9. Mapa do Wi-Fi
-- ---------------------------------------------------------------------
-- A planta é um retângulo em metros; o roteador e os pontos ficam em
-- metros a partir do canto de cima à esquerda. Quem vê o projeto Wi-Fi vê
-- o mapa; só o dono mexe (é projeto de ESP32).
create table public.mapas_wifi (
  id          uuid primary key default gen_random_uuid(),
  casa_id     uuid not null references public.casas (id) on delete cascade,
  nome        text not null check (char_length(btrim(nome)) between 1 and 40),
  largura_m   real not null check (largura_m between 2 and 100),
  altura_m    real not null check (altura_m between 2 and 100),
  roteador_x  real,
  roteador_y  real,
  criado_em   timestamptz not null default now(),
  check ((roteador_x is null) = (roteador_y is null)),
  check (roteador_x is null or (roteador_x between 0 and largura_m and roteador_y between 0 and altura_m))
);
create index mapas_wifi_casa on public.mapas_wifi (casa_id);

create table public.pontos_wifi (
  id             bigint generated always as identity primary key,
  mapa_id        uuid not null references public.mapas_wifi (id) on delete cascade,
  x              real not null check (x >= 0),
  y              real not null check (y >= 0),
  rssi           real not null check (rssi between -120 and 0),   -- mediana das leituras (dBm)
  n              int not null check (n between 1 and 200),
  desvio         real,                                             -- desvio padrão das leituras (dB)
  dispositivo_id uuid references public.dispositivos (id) on delete set null,
  origem         public.origem_dado not null,
  medido_em      timestamptz not null default now()
);
create index pontos_wifi_mapa on public.pontos_wifi (mapa_id);

create function privado.casa_do_mapa(p_mapa uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.casa_id from public.mapas_wifi m where m.id = p_mapa;
$$;

alter table public.mapas_wifi  enable row level security;
alter table public.pontos_wifi enable row level security;
create policy "vê o mapa do wi-fi" on public.mapas_wifi
  for select to authenticated using (privado.ve_projeto(casa_id, 'wifi'));
create policy "dono cria mapa" on public.mapas_wifi
  for insert to authenticated with check (privado.eh_dono(casa_id));
create policy "dono edita mapa" on public.mapas_wifi
  for update to authenticated using (privado.eh_dono(casa_id)) with check (privado.eh_dono(casa_id));
create policy "dono apaga mapa" on public.mapas_wifi
  for delete to authenticated using (privado.eh_dono(casa_id));
create policy "vê os pontos" on public.pontos_wifi
  for select to authenticated using (privado.ve_projeto(privado.casa_do_mapa(mapa_id), 'wifi'));
create policy "dono apaga ponto" on public.pontos_wifi
  for delete to authenticated using (privado.eh_dono(privado.casa_do_mapa(mapa_id)));
-- (pontos novos: pela função salvar_ponto_wifi, que mede no banco)
revoke all on public.mapas_wifi, public.pontos_wifi from anon;
grant select, insert, update, delete on public.mapas_wifi to authenticated;
grant select, delete on public.pontos_wifi to authenticated;

-- Grava um ponto com a mediana do sinal que a placa mandou no modo ao vivo
-- nos últimos segundos. A origem vem da placa (nunca da tela).
create function public.salvar_ponto_wifi(p_mapa uuid, p_x real, p_y real, p_dispositivo uuid, p_segundos int default 20)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  m       public.mapas_wifi;
  d       public.dispositivos;
  v_seg   int := least(greatest(coalesce(p_segundos, 20), 5), 120);
  v_med   double precision;
  v_n     int;
  v_desv  double precision;
  v_id    bigint;
begin
  select * into m from public.mapas_wifi where id = p_mapa;
  if m.id is null or not privado.eh_dono(m.casa_id) then
    raise exception 'Mapa não encontrado.' using errcode = '28000';
  end if;
  select * into d from public.dispositivos where id = p_dispositivo and casa_id = m.casa_id;
  if d.id is null then
    raise exception 'Placa não encontrada nesta casa.';
  end if;
  if p_x is null or p_y is null or p_x < 0 or p_y < 0 or p_x > m.largura_m or p_y > m.altura_m then
    raise exception 'O ponto fica fora da planta.';
  end if;
  select percentile_cont(0.5) within group (order by a.valor), count(*)::int, stddev_samp(a.valor)
    into v_med, v_n, v_desv
  from public.leituras_ao_vivo a
  join public.sensores s on s.id = a.sensor_id
  where s.dispositivo_id = d.id and s.grandeza = 'sinal_wifi'
    and a.medido_em > now() - make_interval(secs => v_seg);
  if coalesce(v_n, 0) < 2 then
    raise exception 'Ainda não chegaram leituras do sinal suficientes (precisa de 2 nos últimos % s). A placa está no modo ao vivo?', v_seg;
  end if;
  insert into public.pontos_wifi (mapa_id, x, y, rssi, n, desvio, dispositivo_id, origem)
  values (p_mapa, p_x, p_y, round(v_med::numeric, 1), v_n, round(coalesce(v_desv, 0)::numeric, 2), d.id, d.origem)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'rssi', round(v_med::numeric, 1), 'n', v_n,
                            'desvio', round(coalesce(v_desv, 0)::numeric, 2), 'origem', d.origem);
end;
$$;


-- ---------------------------------------------------------------------
-- 10. Ar do quarto (CO₂, com o sensor SCD41)
-- ---------------------------------------------------------------------
-- Os três sensores da placa do ar ficam no projeto "co2": a temperatura e a
-- umidade do quarto não se misturam com as da Estação do tempo.
insert into public.grandezas (chave, nome, unidade, minimo, maximo, usa_bruto, projeto) values
  ('co2', 'CO₂', 'ppm', 0, 40000, false, 'co2')
on conflict (chave) do nothing;

create function public.criar_dispositivo_ar(p_casa uuid, p_nome text, p_origem public.origem_dado)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_token text := privado.novo_token();
  v_id    uuid;
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono da casa cadastra placas.';
  end if;
  if p_origem is null then
    raise exception 'Diga se a placa é simulada ou real.';
  end if;
  if not exists (select 1 from public.projetos where casa_id = p_casa and chave = 'co2') then
    raise exception 'O projeto CO₂ ainda não existe nesta casa (abra o app uma vez como dono).';
  end if;
  -- de 5 em 5 minutos: o CO₂ do quarto muda rápido quando a porta abre
  insert into public.dispositivos (casa_id, nome, origem, modelo, intervalo_s, token_hash, token_fim, criado_por)
  values (p_casa, coalesce(nullif(btrim(p_nome), ''), 'Ar do quarto'), p_origem, 'ESP32 + SCD41', 300,
          privado.hash_token(v_token), right(v_token, 4), (select auth.uid()))
  returning id into v_id;
  insert into public.sensores (dispositivo_id, casa_id, chave, grandeza, projeto, modelo) values
    (v_id, p_casa, 'co2',  'co2',         'co2', 'SCD41'),
    (v_id, p_casa, 'temp', 'temperatura', 'co2', 'SCD41'),
    (v_id, p_casa, 'umid', 'umidade_ar',  'co2', 'SCD41');
  return jsonb_build_object('id', v_id, 'token', v_token, 'origem', p_origem);
end;
$$;

-- Painel do ar: placas com CO₂, os sensores e a última leitura.
create function public.painel_ar(p_casa uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not privado.ve_projeto(p_casa, 'co2') then
    raise exception 'Sem acesso ao CO₂ e qualidade do ar nesta casa.' using errcode = '28000';
  end if;
  return jsonb_build_object(
    'agora', now(),
    'config', (select p.config from public.projetos p where p.casa_id = p_casa and p.chave = 'co2'),
    'limites', jsonb_build_object('alto', privado.config_numero('co2_alto_ppm', 1400),
                                  'rearme', privado.config_numero('co2_rearme_ppm', 1000),
                                  'minutos', privado.config_numero('co2_alto_min', 15)),
    'placas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'nome', d.nome, 'origem', d.origem, 'ativo', d.ativo, 'modelo', d.modelo,
               'intervalo_s', d.intervalo_s, 'ultimo_contato_em', d.ultimo_contato_em, 'criado_em', d.criado_em,
               'alerta_desde', (select a.desde from privado.alertas a join public.sensores s2 on s2.id = a.alvo
                                where a.tipo = 'ar' and s2.dispositivo_id = d.id limit 1),
               'sensores', (select jsonb_object_agg(s.grandeza, jsonb_build_object(
                                'id', s.id, 'unidade', g.unidade, 'modelo', s.modelo,
                                'ultima', (select jsonb_build_object('valor', l.valor, 'medido_em', l.medido_em)
                                           from public.leituras l where l.sensor_id = s.id order by l.medido_em desc limit 1)))
                            from public.sensores s join public.grandezas g on g.chave = s.grandeza
                            where s.dispositivo_id = d.id and s.projeto = 'co2'))
             order by d.origem desc, d.criado_em)
      from public.dispositivos d
      where d.casa_id = p_casa
        and exists (select 1 from public.sensores s where s.dispositivo_id = d.id and s.grandeza = 'co2')), '[]'::jsonb));
end;
$$;

-- CO₂ alto por um tempo: avisa quem quer (a cada 5 min).
create function privado.vigiar_ar()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r         record;
  v_alerta  privado.alertas;
  v_u       uuid;
  v_n       int := 0;
  v_alto    double precision := privado.config_numero('co2_alto_ppm', 1400);
  v_rearme  double precision := privado.config_numero('co2_rearme_ppm', 1000);
  v_min     double precision := privado.config_numero('co2_alto_min', 15);
begin
  for r in
    select s.id as sensor, s.casa_id, d.nome, d.origem,
           j.n, j.minimo, u.valor as ultimo, u.medido_em as ultima_em
    from public.sensores s
    join public.dispositivos d on d.id = s.dispositivo_id and d.ativo
    cross join lateral (
      select l.valor, l.medido_em from public.leituras l
      where l.sensor_id = s.id order by l.medido_em desc limit 1) u
    cross join lateral (
      select count(*)::int as n, min(l.valor) as minimo from public.leituras l
      where l.sensor_id = s.id
        and l.medido_em > now() - make_interval(secs => greatest(v_min * 60, 2.5 * d.intervalo_s))) j
    where s.grandeza = 'co2' and u.medido_em > now() - interval '30 minutes'
  loop
    select * into v_alerta from privado.alertas where tipo = 'ar' and alvo = r.sensor;
    if v_alerta.alvo is null and r.n >= 2 and r.minimo >= v_alto then
      insert into privado.alertas (tipo, alvo, dados) values ('ar', r.sensor, jsonb_build_object('valor', r.ultimo));
      for v_u in select privado.destinatarios(r.casa_id, 'co2', r.origem = 'simulado') loop
        if privado.avisar(v_u, r.casa_id, 'ar', format('CO₂ alto: %s ppm', privado.milhar(r.ultimo)),
             format('A placa “%s” mede acima de %s ppm há pelo menos %s minutos. Abra a porta ou a janela por alguns minutos.',
                    r.nome, privado.milhar(v_alto), round(v_min)),
             '#/ar', r.origem = 'simulado', false, 'ar-' || r.sensor) is not null then
          v_n := v_n + 1;
        end if;
      end loop;
    elsif v_alerta.alvo is not null and r.ultimo < v_rearme then
      delete from privado.alertas where tipo = 'ar' and alvo = r.sensor;
    end if;
  end loop;
  return v_n;
end;
$$;


-- ---------------------------------------------------------------------
-- 11. Plano grátis: médias por hora depois de 90 dias, e o painel de uso
-- ---------------------------------------------------------------------
create table public.leituras_hora (
  sensor_id uuid not null references public.sensores (id) on delete cascade,
  hora      timestamptz not null,
  origem    public.origem_dado not null,
  media     double precision not null,
  minimo    double precision not null,
  maximo    double precision not null,
  n         int not null check (n > 0),
  primary key (sensor_id, hora)
);
comment on table public.leituras_hora is 'Média, mínimo e máximo de cada hora das leituras com mais de 90 dias.';
alter table public.leituras_hora enable row level security;
revoke all on public.leituras_hora from anon, authenticated;

-- Quantas vezes por dia o banco acordou a função de avisos (o plano grátis
-- conta as chamadas de funções por mês).
create table privado.uso_diario (
  dia   date not null,
  chave text not null,
  n     int not null default 0,
  primary key (dia, chave)
);
alter table privado.uso_diario enable row level security;
revoke all on privado.uso_diario from public, anon, authenticated;

create or replace function privado.acordar_notificador(p_motivo text default 'novo')
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url     text := privado.config_texto('url_notificador');
  v_segredo text := privado.config_texto('segredo_notificador');
begin
  if v_url is null or v_segredo is null
     or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    return null;
  end if;
  insert into privado.uso_diario (dia, chave, n) values (current_date, 'funcao', 1)
  on conflict (dia, chave) do update set n = privado.uso_diario.n + 1;
  return net.http_post(
    url := v_url,
    body := jsonb_build_object('motivo', p_motivo),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-segredo', v_segredo),
    timeout_milliseconds := 15000);
end;
$$;

-- Leva as leituras com mais de 90 dias para as médias por hora, em lotes
-- (uma hora partida entre dois lotes é somada, não duplicada).
create function privado.compactar_leituras(p_limite int default 200000)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_corte timestamptz := date_trunc('hour', now() - make_interval(days => privado.config_numero('guardar_leituras_dias', 90)::int));
  v_n     int;
begin
  with alvo as (
    select l.sensor_id, l.medido_em from public.leituras l
    where l.medido_em < v_corte
    order by l.medido_em
    limit greatest(1, p_limite)
  ), lote as (
    delete from public.leituras l
    using alvo
    where l.sensor_id = alvo.sensor_id and l.medido_em = alvo.medido_em
    returning l.sensor_id, l.medido_em, l.valor, l.origem
  ), agrupado as (
    select lote.sensor_id, date_trunc('hour', lote.medido_em) as hora, min(lote.origem::text)::public.origem_dado as origem,
           avg(lote.valor) as media, min(lote.valor) as minimo, max(lote.valor) as maximo, count(*)::int as n
    from lote
    group by 1, 2
  ), gravado as (
    insert into public.leituras_hora as h (sensor_id, hora, origem, media, minimo, maximo, n)
    select * from agrupado
    on conflict (sensor_id, hora) do update set
      media  = (h.media * h.n + excluded.media * excluded.n) / (h.n + excluded.n),
      minimo = least(h.minimo, excluded.minimo),
      maximo = greatest(h.maximo, excluded.maximo),
      n      = h.n + excluded.n
    returning h.n
  )
  select coalesce(sum(agrupado.n), 0)::int into v_n from agrupado;
  insert into privado.config (chave, valor, atualizado_em)
  values ('compactacao', jsonb_build_object('em', now(), 'leituras', v_n, 'corte', v_corte)::text, now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = excluded.atualizado_em;
  return jsonb_build_object('leituras', v_n, 'corte', v_corte);
end;
$$;

-- Série de um sensor: igual ao 011, juntando as médias por hora (leituras
-- antigas) com as leituras guardadas. Média ponderada pelo número de leituras.
create or replace function public.serie_leituras(
  p_sensor    uuid,
  p_desde     timestamptz,
  p_ate       timestamptz default null,
  p_passo_min int default 60)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ate    timestamptz := coalesce(p_ate, now() + interval '1 minute');
  v_pontos jsonb;
begin
  if not privado.ve_sensor(p_sensor) then
    raise exception 'Sensor não encontrado.';
  end if;
  if p_passo_min is null or p_passo_min < 1 or p_passo_min > 1440 then
    raise exception 'O passo vai de 1 a 1440 minutos.';
  end if;
  if p_desde is null or p_desde >= v_ate then
    raise exception 'Período inválido.';
  end if;
  if extract(epoch from (v_ate - p_desde)) / 60 / p_passo_min > 6000 then
    raise exception 'Período longo demais para esse passo (máximo de 6 000 pontos).';
  end if;

  select coalesce(jsonb_agg(jsonb_build_array(
           extract(epoch from b.instante)::bigint,
           round(b.media::numeric, 3), round(b.minimo::numeric, 3), round(b.maximo::numeric, 3),
           b.n, b.origem)
         order by b.instante, b.origem), '[]'::jsonb)
    into v_pontos
  from (
    select date_bin(make_interval(mins => p_passo_min), x.t, timestamptz '2000-01-01 03:00:00+00') as instante,
           x.origem,
           sum(x.media * x.n) / sum(x.n) as media, min(x.minimo) as minimo, max(x.maximo) as maximo,
           sum(x.n)::int as n
    from (
      select l.medido_em as t, l.origem, l.valor as media, l.valor as minimo, l.valor as maximo, 1 as n
      from public.leituras l
      where l.sensor_id = p_sensor and l.medido_em >= p_desde and l.medido_em < v_ate
      union all
      select h.hora, h.origem, h.media, h.minimo, h.maximo, h.n
      from public.leituras_hora h
      where h.sensor_id = p_sensor and h.hora >= p_desde and h.hora < v_ate
    ) x
    group by 1, 2
  ) b;

  return jsonb_build_object('sensor', p_sensor, 'passo_min', p_passo_min,
    'desde', p_desde, 'ate', v_ate, 'pontos', v_pontos);
end;
$$;

-- Painel do plano grátis (só o dono). O banco é um só para todas as casas.
create function public.uso_do_plano(p_casa uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_leituras bigint;
  v_hora     bigint;
  v_bytes_l  bigint := pg_total_relation_size('public.leituras');
  v_bytes_h  bigint := pg_total_relation_size('public.leituras_hora');
  v_fuso     text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_mes      date := date_trunc('month', now() at time zone v_fuso)::date;
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono vê o uso do plano.' using errcode = '28000';
  end if;
  select count(*) into v_leituras from public.leituras;
  select count(*) into v_hora from public.leituras_hora;
  return jsonb_build_object(
    'agora', now(),
    'banco_bytes', pg_database_size(current_database()),
    'limite_bytes', (privado.config_numero('limite_banco_mb', 500) * 1024 * 1024)::bigint,
    'guardar_dias', privado.config_numero('guardar_leituras_dias', 90)::int,
    'leituras', jsonb_build_object(
      'total', v_leituras, 'bytes', v_bytes_l,
      'bytes_por_linha', case when v_leituras > 0 then round(v_bytes_l::numeric / v_leituras) end,
      'por_dia', (select round(count(*) / 7.0) from public.leituras l where l.recebido_em > now() - interval '7 days'),
      'sensores_ativos', (select count(distinct l.sensor_id) from public.leituras l where l.medido_em > now() - interval '1 day'),
      'mais_antiga', (select min(l.medido_em) from public.leituras l)),
    'medias_hora', jsonb_build_object(
      'total', v_hora, 'bytes', v_bytes_h,
      'bytes_por_linha', case when v_hora > 0 then round(v_bytes_h::numeric / v_hora) end,
      'mais_antiga', (select min(h.hora) from public.leituras_hora h)),
    'tabelas', (
      select jsonb_agg(jsonb_build_object('nome', t.relname, 'bytes', t.bytes) order by t.bytes desc)
      from (select c.relname, pg_total_relation_size(c.oid) as bytes
            from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r'
            order by 2 desc limit 8) t),
    'compactacao', (select c.valor::jsonb from privado.config c where c.chave = 'compactacao'),
    'funcao', jsonb_build_object(
      'mes', coalesce((select sum(u.n) from privado.uso_diario u where u.chave = 'funcao' and u.dia >= v_mes), 0),
      'ultimos_7_dias', coalesce((select sum(u.n) from privado.uso_diario u where u.chave = 'funcao' and u.dia > current_date - 7), 0),
      'limite_mes', privado.config_numero('limite_funcao_mes', 500000)::int),
    'avisos_mes', (select count(*) from public.notificacoes n where n.criada_em >= v_mes::timestamp at time zone v_fuso));
end;
$$;


-- ---------------------------------------------------------------------
-- 12. Relatório do mês
-- ---------------------------------------------------------------------
create function privado.nome_mes(p date)
returns text
language sql immutable set search_path = ''
as $$
  select (array['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
                'setembro', 'outubro', 'novembro', 'dezembro'])[extract(month from p)::int];
$$;

-- Tudo o que a pessoa pode ver da casa naquele mês. Cada parte com
-- sensores diz a origem (simulado ou real); a placa real vence a simulada.
create function privado.relatorio(p_user uuid, p_casa uuid, p_mes date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fuso   text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_mes    date := date_trunc('month', p_mes)::date;
  v_ini    timestamptz := v_mes::timestamp at time zone v_fuso;
  v_fim    timestamptz := (v_mes + interval '1 month')::timestamp at time zone v_fuso;
  v_ate    timestamptz := least((v_mes + interval '1 month')::timestamp at time zone v_fuso, now());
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
  where g.user_id = p_user and g.casa_id = p_casa and g.dia >= v_mes and g.dia < (v_mes + interval '1 month')::date;
  if v_x is not null then v_s := v_s || jsonb_build_object('guarda_chuva', v_x); end if;

  -- Avisos que a pessoa recebeu
  select case when count(*) = 0 then null else jsonb_build_object(
    'total', count(*), 'entregues', count(*) filter (where n.aparelhos > 0),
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
    'mes', to_char(v_mes, 'YYYY-MM'), 'nome_mes', privado.nome_mes(v_mes),
    'ano', extract(year from v_mes)::int,
    'de', v_ini, 'ate', v_ate, 'completo', v_ate >= v_fim,
    'casa', (select c.nome from public.casas c where c.id = p_casa),
    'secoes', v_s);
end;
$$;

-- O que o app chama: o relatório de quem está logado.
create function public.relatorio_mes(p_casa uuid, p_mes date default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fuso text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_mes  date := date_trunc('month', coalesce(p_mes, (now() at time zone v_fuso)::date))::date;
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Casa não encontrada.' using errcode = '28000';
  end if;
  if v_mes < date_trunc('month', (now() at time zone v_fuso) - interval '12 months')::date then
    raise exception 'O relatório vai até 12 meses para trás.';
  end if;
  return privado.relatorio((select auth.uid()), p_casa, v_mes);
end;
$$;

-- Uma linha para o aviso do dia 1: só números de dados reais e do uso do app.
create function privado.resumo_relatorio(p_rel jsonb)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  s       jsonb := p_rel -> 'secoes';
  v_partes text[] := '{}';
  v_n     numeric;
  v_obs   numeric;
  v_fora  numeric;
begin
  select sum((x ->> 'regas')::int) into v_n from jsonb_array_elements(coalesce(s -> 'plantas', '[]'::jsonb)) x
  where x ->> 'origem' = 'real';
  if v_n is not null then
    v_partes := v_partes || (v_n || case when v_n = 1 then ' rega' else ' regas' end);
  end if;
  if s -> 'internet' ->> 'origem' = 'real' then
    v_obs := (s -> 'internet' ->> 'horas_observadas')::numeric;
    v_fora := (s -> 'internet' ->> 'horas_fora')::numeric;
    if v_obs > 0 then
      v_partes := v_partes || format('internet no ar %s%% (%s de %s horas)',
        replace(round(100 * (v_obs - v_fora) / v_obs, 1)::text, '.', ','),
        replace(round(v_obs - v_fora)::text, '.', ','), replace(round(v_obs)::text, '.', ','));
    end if;
  end if;
  select sum((x ->> 'buracos')::int) into v_n from jsonb_array_elements(coalesce(s -> 'vigia', '[]'::jsonb)) x
  where x ->> 'origem' = 'real';
  if v_n > 0 then
    v_partes := v_partes || (v_n || case when v_n = 1 then ' vez sem energia nas placas' else ' vezes sem energia nas placas' end);
  end if;
  if (s -> 'banho' ->> 'banhos') is not null then
    v_n := (s -> 'banho' ->> 'banhos')::numeric;
    v_partes := v_partes || (v_n || case when v_n = 1 then ' banho' else ' banhos' end);
  end if;
  if (s -> 'encomendas' ->> 'recebidas') is not null then
    v_n := (s -> 'encomendas' ->> 'recebidas')::numeric;
    v_partes := v_partes || (v_n || case when v_n = 1 then ' encomenda' else ' encomendas' end);
  end if;
  if coalesce((s -> 'fora' ->> 'sos')::int, 0) > 0 then
    v_n := (s -> 'fora' ->> 'sos')::numeric;
    v_partes := v_partes || (v_n || ' SOS');
  end if;
  if cardinality(v_partes) = 0 then
    return 'O resumo do mês está pronto no app.';
  end if;
  return 'Em ' || (p_rel ->> 'nome_mes') || ': '
    || case when cardinality(v_partes) = 1 then v_partes[1]
            else array_to_string(v_partes[1:cardinality(v_partes) - 1], ', ') || ' e ' || v_partes[cardinality(v_partes)] end
    || '.';
end;
$$;

-- Dia 1: um aviso por pessoa e por casa (rodado pelas rotinas, às 9h).
create function privado.enviar_relatorios(p_mes date)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r     record;
  v_rel jsonb;
  v_n   int := 0;
begin
  for r in
    select m.user_id, m.casa_id, c.nome from public.moradores m join public.casas c on c.id = m.casa_id
  loop
    v_rel := privado.relatorio(r.user_id, r.casa_id, p_mes);
    if v_rel is null or v_rel -> 'secoes' = '{}'::jsonb then continue; end if;
    if privado.avisar(r.user_id, r.casa_id, 'relatorio',
         format('Relatório de %s · %s', privado.nome_mes(p_mes), r.nome),
         privado.resumo_relatorio(v_rel), '#/relatorio/' || to_char(p_mes, 'YYYY-MM'),
         false, false, 'relatorio-' || r.casa_id) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;


-- ---------------------------------------------------------------------
-- 13. Estações oficiais (INMET)
-- ---------------------------------------------------------------------
-- O INMET exige um token pessoal (pedido por e-mail a cadastro.act@inmet.gov.br).
-- Ele fica em privado.config, fora do alcance do app; a função de avisos
-- busca as leituras horárias da estação escolhida uma vez por hora.
create table public.oficiais_leituras (
  estacao     text not null check (estacao ~ '^[A-Z][0-9]{3}$'),
  medido_em   timestamptz not null,
  temperatura real,      -- °C
  umidade     real,      -- %
  pressao     real,      -- hPa, na altitude da estação
  orvalho     real,      -- °C
  chuva       real,      -- mm na hora
  radiacao    real,      -- kJ/m² na hora
  vento       real,      -- m/s
  primary key (estacao, medido_em)
);
comment on table public.oficiais_leituras is 'Leituras horárias de estações oficiais do INMET (dado público, horário UTC).';
alter table public.oficiais_leituras enable row level security;
revoke all on public.oficiais_leituras from anon, authenticated;

-- Token: só o dono grava; o app nunca lê de volta (só os 4 últimos caracteres).
create function public.definir_token_inmet(p_casa uuid, p_token text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono configura o INMET.' using errcode = '28000';
  end if;
  if p_token is null or btrim(p_token) = '' then
    delete from privado.config where chave in ('inmet_token', 'inmet_erro');
    return;
  end if;
  if btrim(p_token) !~ '^[A-Za-z0-9_-]{8,200}$' then
    raise exception 'Esse token não parece um token do INMET (letras, números, - e _).';
  end if;
  insert into privado.config (chave, valor, atualizado_em) values ('inmet_token', btrim(p_token), now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = excluded.atualizado_em;
  delete from privado.config where chave = 'inmet_erro';
end;
$$;

-- Estações para buscar: as escolhidas nas casas (config do projeto Estação),
-- desde a última hora guardada (no máximo 30 dias para trás).
create function privado.inmet_pendentes()
returns table (estacao text, desde timestamptz)
language sql stable security definer set search_path = ''
as $$
  select e.estacao,
         greatest(coalesce((select max(o.medido_em) from public.oficiais_leituras o where o.estacao = e.estacao),
                           now() - interval '30 days'), now() - interval '30 days')
  from (select distinct p.config ->> 'inmet_estacao' as estacao
        from public.projetos p
        where p.chave = 'estacao' and p.config ->> 'inmet_estacao' ~ '^[A-Z][0-9]{3}$') e
  where exists (select 1 from privado.config c where c.chave = 'inmet_token');
$$;

create function privado.gravar_oficiais(p_estacao text, p_linhas jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  insert into public.oficiais_leituras (estacao, medido_em, temperatura, umidade, pressao, orvalho, chuva, radiacao, vento)
  select p_estacao, to_timestamp((x ->> 't')::double precision),
         (x ->> 'temperatura')::real, (x ->> 'umidade')::real, (x ->> 'pressao')::real, (x ->> 'orvalho')::real,
         (x ->> 'chuva')::real, (x ->> 'radiacao')::real, (x ->> 'vento')::real
  from jsonb_array_elements(p_linhas) x
  where (x ->> 't') is not null
  on conflict (estacao, medido_em) do update set
    temperatura = excluded.temperatura, umidade = excluded.umidade, pressao = excluded.pressao,
    orvalho = excluded.orvalho, chuva = excluded.chuva, radiacao = excluded.radiacao, vento = excluded.vento;
  get diagnostics v_n = row_count;
  insert into privado.config (chave, valor, atualizado_em) values ('inmet_coletado_em', now()::text, now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = excluded.atualizado_em;
  delete from privado.config where chave = 'inmet_erro';
  return v_n;
end;
$$;

create function privado.marcar_erro_inmet(p_erro text)
returns void
language sql security definer set search_path = ''
as $$
  insert into privado.config (chave, valor, atualizado_em) values ('inmet_erro', left(p_erro, 300), now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = excluded.atualizado_em;
$$;

-- Para a Estação do tempo: situação do INMET e as leituras da estação escolhida.
create function public.dados_oficiais(p_casa uuid, p_desde timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_est   text;
  v_desde timestamptz := greatest(coalesce(p_desde, now() - interval '30 days'), now() - interval '120 days');
begin
  if not privado.ve_projeto(p_casa, 'estacao') then
    raise exception 'Sem acesso à Estação do tempo nesta casa.' using errcode = '28000';
  end if;
  select p.config ->> 'inmet_estacao' into v_est from public.projetos p where p.casa_id = p_casa and p.chave = 'estacao';
  return jsonb_build_object(
    'estacao', v_est,
    'tem_token', exists (select 1 from privado.config c where c.chave = 'inmet_token'),
    'token_fim', case when privado.eh_dono(p_casa)
                      then (select right(c.valor, 4) from privado.config c where c.chave = 'inmet_token') end,
    'coletado_em', (select c.atualizado_em from privado.config c where c.chave = 'inmet_coletado_em'),
    'erro', (select jsonb_build_object('texto', c.valor, 'em', c.atualizado_em) from privado.config c where c.chave = 'inmet_erro'),
    'leituras', coalesce((
      select jsonb_agg(jsonb_build_array(extract(epoch from o.medido_em)::bigint, o.temperatura, o.umidade, o.pressao,
                                         o.orvalho, o.chuva) order by o.medido_em)
      from public.oficiais_leituras o
      where o.estacao = v_est and o.medido_em >= v_desde), '[]'::jsonb));
end;
$$;


-- ---------------------------------------------------------------------
-- 14. Rotinas e agendamentos
-- ---------------------------------------------------------------------
-- Cada rotina roda uma vez por período (dia ou mês), mesmo que o
-- agendamento passe duas vezes ou atrase.
create table privado.rotinas (
  nome     text primary key,
  chave    text not null,
  feito_em timestamptz not null default now(),
  resultado jsonb
);
alter table privado.rotinas enable row level security;
revoke all on privado.rotinas from public, anon, authenticated;

create function privado.rotina_pendente(p_nome text, p_chave text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_ok boolean;
begin
  insert into privado.rotinas (nome, chave) values (p_nome, p_chave)
  on conflict (nome) do update set chave = excluded.chave, feito_em = now(), resultado = null
  where privado.rotinas.chave is distinct from excluded.chave
  returning true into v_ok;
  return coalesce(v_ok, false);
end;
$$;

-- A cada hora, pelo horário de Brasília:
--   8h  resumo das encomendas do dia · 9h do dia 1  relatório do mês
--   3h  médias por hora das leituras antigas e limpeza
--   e, com o token do INMET, acorda a função para buscar a estação oficial.
-- Se uma rotina falhar, as outras seguem (e ela tenta de novo na hora seguinte).
create function privado.rotinas()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_local timestamp := now() at time zone privado.config_texto('fuso', 'America/Sao_Paulo');
  v_hora  int := extract(hour from v_local)::int;
  v_res   jsonb := '{}'::jsonb;
  v_x     jsonb;
begin
  if v_hora between 8 and 11 then
    begin
      if privado.rotina_pendente('encomendas_do_dia', v_local::date::text) then
        v_x := to_jsonb(privado.encomendas_do_dia(v_local::date));
        update privado.rotinas set resultado = v_x where nome = 'encomendas_do_dia';
        v_res := v_res || jsonb_build_object('encomendas', v_x);
      end if;
    exception when others then
      v_res := v_res || jsonb_build_object('encomendas_erro', sqlerrm);
    end;
  end if;

  if extract(day from v_local) = 1 and v_hora between 9 and 12 then
    begin
      if privado.rotina_pendente('relatorio', to_char(v_local - interval '1 month', 'YYYY-MM')) then
        v_x := to_jsonb(privado.enviar_relatorios((date_trunc('month', v_local) - interval '1 month')::date));
        update privado.rotinas set resultado = v_x where nome = 'relatorio';
        v_res := v_res || jsonb_build_object('relatorios', v_x);
      end if;
    exception when others then
      v_res := v_res || jsonb_build_object('relatorios_erro', sqlerrm);
    end;
  end if;

  if v_hora between 3 and 5 then
    begin
      if privado.rotina_pendente('limpeza', v_local::date::text) then
        v_x := privado.compactar_leituras();
        delete from public.leituras_ao_vivo where recebido_em < now() - interval '2 days';
        delete from public.sessoes_ao_vivo where fim < now() - interval '90 days';
        delete from public.oficiais_leituras where medido_em < now() - interval '400 days';
        delete from privado.uso_diario where dia < current_date - 400;
        update privado.rotinas set resultado = v_x where nome = 'limpeza';
        v_res := v_res || jsonb_build_object('limpeza', v_x);
      end if;
    exception when others then
      v_res := v_res || jsonb_build_object('limpeza_erro', sqlerrm);
    end;
  end if;

  if exists (select 1 from privado.inmet_pendentes()) then
    perform privado.acordar_notificador('hora');
  end if;
  return v_res;
end;
$$;

-- A cada minuto (troca a do 013): aviso de fim do banho; a cada 15 min, a
-- chuva chegando; e acorda a função se algo ficou para trás.
create or replace function privado.minuto()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform privado.avisar_fim_banho();
  if extract(minute from now())::int % 15 = 7 and exists (select 1 from privado.chuva_casas()) then
    perform privado.acordar_notificador('chuva');
  end if;
  if exists (select 1 from public.notificacoes n
             where n.enviada_em is null and n.enviar_apos <= now()
               and (n.travada_ate is null or n.travada_ate < now()))
     or exists (select 1 from privado.guarda_chuva_pendentes())
     or (public.chave_push() is null and extract(minute from now())::int % 10 = 0) then
    perform privado.acordar_notificador('minuto');
  end if;
end;
$$;

select cron.schedule('rotinas-hora', '23 * * * *', 'select privado.rotinas()');
select cron.schedule('vigiar-ar', '*/5 * * * *', 'select privado.vigiar_ar()');


-- ---------------------------------------------------------------------
-- 15. Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on function
  public.iniciar_ao_vivo(uuid, text, int),
  public.encerrar_ao_vivo(uuid),
  public.ao_vivo(uuid, int),
  public.sessoes_ao_vivo_casa(uuid, timestamptz),
  public.salvar_ponto_wifi(uuid, real, real, uuid, int),
  public.criar_dispositivo_ar(uuid, text, public.origem_dado),
  public.painel_ar(uuid),
  public.uso_do_plano(uuid),
  public.relatorio_mes(uuid, date),
  public.definir_token_inmet(uuid, text),
  public.dados_oficiais(uuid, timestamptz)
from public, anon;

grant execute on function
  public.iniciar_ao_vivo(uuid, text, int),
  public.encerrar_ao_vivo(uuid),
  public.ao_vivo(uuid, int),
  public.sessoes_ao_vivo_casa(uuid, timestamptz),
  public.salvar_ponto_wifi(uuid, real, real, uuid, int),
  public.criar_dispositivo_ar(uuid, text, public.origem_dado),
  public.painel_ar(uuid),
  public.uso_do_plano(uuid),
  public.relatorio_mes(uuid, date),
  public.definir_token_inmet(uuid, text),
  public.dados_oficiais(uuid, timestamptz)
to authenticated;

revoke execute on function
  privado.milhar(double precision),
  privado.avisar_chamada_ajuda(), privado.avisar_chamada_atendida(),
  privado.nome_encomenda(text, text), privado.avisar_encomenda_recebida(), privado.avisar_encomenda_sem_aviso(),
  privado.encomendas_do_dia(date), privado.avisar_chegada(), privado.avisar_fim_banho(),
  privado.chuva_casas(), privado.concluir_chuva(uuid, timestamptz, timestamptz, text, text),
  privado.ao_vivo_da_placa(uuid), privado.casa_do_mapa(uuid), privado.vigiar_ar(),
  privado.compactar_leituras(int), privado.nome_mes(date), privado.relatorio(uuid, uuid, date),
  privado.resumo_relatorio(jsonb), privado.enviar_relatorios(date),
  privado.inmet_pendentes(), privado.gravar_oficiais(text, jsonb), privado.marcar_erro_inmet(text),
  privado.rotina_pendente(text, text), privado.rotinas()
from public, anon, authenticated;
-- as políticas do mapa do Wi-Fi usam esta (como privado.casa_do_comodo)
grant execute on function privado.casa_do_mapa(uuid) to authenticated;
