-- Testes do supabase/015 no Postgres local (precisa do banco de teste com
-- 001–015 e de testes/sql/imitacoes_supabase.sql). Tudo numa transação
-- que é desfeita no fim: pode rodar quantas vezes quiser.
--   psql -h /tmp/pg -p 5499 -U postgres -v ON_ERROR_STOP=1 -f testes/sql/teste_015.sql
-- Pessoas: Cristiano (dono) 1111…, Evelyn (admin) 2222…, Raimundo (membro) 3333…, estranho 4444….
\set QUIET on
\set ON_ERROR_STOP 1
begin;

create function pg_temp.como(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.ninguem() returns void language sql as $$
  select set_config('request.jwt.claims', '', true);
$$;
create function pg_temp.agora_local() returns timestamp language sql as $$
  select now() at time zone 'America/Sao_Paulo';
$$;
create function pg_temp.tem(p_lista jsonb, p_tipo text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(p_lista) i where i ->> 'tipo' = p_tipo);
$$;
delete from public.notificacoes;
delete from privado.alertas;
delete from public.preferencias_aviso;
delete from public.pedidos_sos;
delete from public.chamadas_ajuda;

\echo '1. avisar: tudo entra na caixa; o celular só recebe o que a pessoa quer'
do $$
declare
  c uuid := '11111111-1111-1111-1111-111111111111';
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  agora time := pg_temp.agora_local()::time;
  v bigint;
  n public.notificacoes;
  pegos jsonb;
begin
  -- internet vem desligada: entra só no app, já resolvido para a função de envio
  v := privado.avisar(c, casa, 'internet', 'A internet caiu', 'x');
  select * into n from public.notificacoes where id = v;
  assert n.so_app and n.enviada_em is not null and n.aparelhos = 0 and n.lida_em is null, 'internet: só no app';
  -- encomenda vem ligada: vai para o celular
  v := privado.avisar(c, casa, 'encomenda', 'Sua encomenda chegou', 'x');
  select * into n from public.notificacoes where id = v;
  assert not n.so_app and n.enviada_em is null, 'encomenda: celular';
  -- a função de envio só pega o que vai para o celular
  select jsonb_agg(a) into pegos from privado.pegar_notificacoes(50) a;
  assert jsonb_array_length(pegos) = 1 and (pegos -> 0 ->> 'tipo') = 'encomenda', 'a função não pega o que é só do app';
  -- fictício com "fictícios" desligado: só no app, ainda com o selo
  insert into public.preferencias_aviso (user_id, ficticios) values (c, false);
  v := privado.avisar(c, casa, 'rega', 'Hora de regar o cacto', 'x', '#/planta/cacto', true);
  select * into n from public.notificacoes where id = v;
  assert n.so_app and n.ficticio and n.titulo = 'Fictício · Hora de regar o cacto', 'fictício desligado: só no app';
  -- não incomodar: chuva e CO₂ ficam só no app; encomenda espera; SOS passa
  update public.preferencias_aviso set chuva = true, ar = true,
    silencio_inicio = (agora - interval '1 hour')::time, silencio_fim = (agora + interval '1 hour')::time where user_id = c;
  v := privado.avisar(c, casa, 'chuva', 'Chuva chegando', 'x');
  assert (select so_app from public.notificacoes where id = v), 'chuva no silêncio: só no app';
  v := privado.avisar(c, casa, 'encomenda', 'x', 'y');
  assert (select not so_app and enviar_apos > now() from public.notificacoes where id = v), 'encomenda no silêncio: espera';
  v := privado.avisar(c, casa, 'sos', 'SOS', 'y', '#/fora', false, true);
  assert (select not so_app and enviar_apos <= now() from public.notificacoes where id = v), 'SOS passa';
  delete from public.preferencias_aviso;
end $$;

\echo '2. não lidos e marcar como lidos (cada um os seus)'
do $$
declare
  c uuid := '11111111-1111-1111-1111-111111111111';
  e uuid := '22222222-2222-2222-2222-222222222222';
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  outra uuid := gen_random_uuid();
  antes_c int;
begin
  perform privado.avisar(e, casa, 'encomenda', 'Para a Evelyn', 'x');
  perform privado.avisar(c, null, 'teste', 'Sem casa', 'x');
  perform pg_temp.como(c::text);
  antes_c := public.avisos_nao_lidos(casa);
  assert antes_c = (select count(*) from public.notificacoes where user_id = c), 'conta os do Cristiano (da casa e sem casa)';
  assert public.avisos_nao_lidos(outra) = (select count(*) from public.notificacoes where user_id = c and casa_id is null),
    'outra casa: só os sem casa';
  assert public.marcar_avisos_lidos(casa) = antes_c, 'marca todos';
  assert public.avisos_nao_lidos(casa) = 0;
  perform pg_temp.como(e::text);
  assert public.avisos_nao_lidos(casa) = 1, 'os da Evelyn continuam não lidos';
  perform pg_temp.ninguem();
  assert public.avisos_nao_lidos(casa) = 0, 'sem login: zero';
  begin
    perform public.marcar_avisos_lidos(casa);
    raise exception 'marcou sem login';
  exception when sqlstate '28000' then null;
  end;
end $$;

\echo '3. escolhas do relatório: cada um as suas, só seções conhecidas'
set local role authenticated;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
insert into public.preferencias_relatorio (casa_id, secoes) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', array['internet', 'banho']);
update public.preferencias_relatorio set secoes = array['banho'] where casa_id = '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
do $$
begin
  assert (select secoes from public.preferencias_relatorio) = array['banho'], 'Evelyn vê e muda as dela';
  begin
    insert into public.preferencias_relatorio (user_id, casa_id, secoes)
    values ('11111111-1111-1111-1111-111111111111', '65d5bf7b-99b3-4d2b-a0ac-cd187337f532', array['banho']);
    raise exception 'Evelyn salvou escolhas do Cristiano';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.preferencias_relatorio set secoes = array['camera'];
    raise exception 'seção desconhecida passou';
  exception when check_violation then null;
  end;
end $$;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
begin
  assert not exists (select 1 from public.preferencias_relatorio), 'Cristiano não vê as da Evelyn';
end $$;
select pg_temp.como('44444444-4444-4444-4444-444444444444');
do $$
begin
  insert into public.preferencias_relatorio (casa_id, secoes) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', array['banho']);
  raise exception 'estranho salvou escolhas numa casa que não é dele';
exception when insufficient_privilege then null;
end $$;
reset role;
select pg_temp.ninguem();

\echo '4. relatório de período: o do mês é o mesmo período de antes'
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  c uuid := '11111111-1111-1111-1111-111111111111';
  mes date := date_trunc('month', pg_temp.agora_local())::date;
  ini timestamptz := mes::timestamp at time zone 'America/Sao_Paulo';
  r jsonb;
  p jsonb;
begin
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'banho';
  insert into public.banhos (casa_id, chuveiro_id, ligado_por, ligado_em, desligado_em) values
    (casa, 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '33333333-3333-3333-3333-333333333333', now() - interval '30 minutes', now() - interval '20 minutes');
  r := privado.relatorio(c, casa, mes);
  p := privado.relatorio_periodo(c, casa, ini, (mes + interval '1 month')::timestamp at time zone 'America/Sao_Paulo');
  assert r -> 'secoes' = p -> 'secoes', 'mesmas seções';
  assert r ->> 'mes' = to_char(mes, 'YYYY-MM') and r ? 'nome_mes' and not (p ? 'mes'), 'o do mês tem o nome do mês';
  assert (r ->> 'de')::timestamptz = ini and not (r ->> 'completo')::boolean, 'mês em andamento';
  assert (p -> 'secoes' -> 'banho' ->> 'banhos')::int >= 1, 'banho de agora conta';
  -- avisos: os "só no app" à parte
  perform privado.avisar(c, casa, 'internet', 'x', 'y');
  -- dentro da transação now() não anda: o que foi criado agora fica um minuto para trás
  update public.notificacoes set criada_em = now() - interval '1 minute' where user_id = c and criada_em = now();
  p := privado.relatorio_periodo(c, casa, now() - interval '1 hour', now() + interval '1 hour');
  assert (p -> 'secoes' -> 'avisos' ->> 'so_app')::int >= 1, 'conta os só no app';
  assert (p -> 'secoes' -> 'avisos' ->> 'total')::int
       = (select count(*) from public.notificacoes where user_id = c and not so_app and criada_em > now() - interval '1 hour'),
    'total: só os do celular';
  assert privado.relatorio_periodo(c, casa, now() + interval '1 hour', now() + interval '2 hours') is null, 'período no futuro: nada';
end $$;

\echo '5. resumo_periodo: hoje, 7 dias e mês, sempre com o período anterior'
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  hoje date := pg_temp.agora_local()::date;
  meia_noite timestamptz := hoje::timestamp at time zone 'America/Sao_Paulo';
  mes date := date_trunc('month', pg_temp.agora_local())::date;
  r jsonb;
begin
  -- um banho ontem há 25 horas (entra em "ontem até esta hora") e um agora
  insert into public.banhos (casa_id, chuveiro_id, ligado_por, ligado_em, desligado_em) values
    (casa, 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '22222222-2222-2222-2222-222222222222', now() - interval '25 hours', now() - interval '24 hours 50 minutes');
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  r := public.resumo_periodo(casa, 'hoje');
  assert r ->> 'rotulo' = 'Hoje' and r ->> 'rotulo_anterior' = 'ontem até esta hora', r::text;
  assert (r -> 'atual' ->> 'de')::timestamptz = meia_noite, 'hoje começa à meia-noite da casa';
  assert (r -> 'anterior' ->> 'de')::timestamptz = meia_noite - interval '1 day', 'ontem à meia-noite';
  assert abs(extract(epoch from (r -> 'anterior' ->> 'ate')::timestamptz - (now() - interval '1 day'))) < 1, 'ontem até esta hora';
  if now() - interval '25 hours' >= meia_noite - interval '1 day' then
    assert (r -> 'anterior' -> 'secoes' -> 'banho' ->> 'banhos')::int = 1, 'banho de ontem no anterior';
  end if;
  if now() - interval '30 minutes' >= meia_noite then
    assert (r -> 'atual' -> 'secoes' -> 'banho' ->> 'banhos')::int = 1, 'banho de agora no atual';
  end if;
  r := public.resumo_periodo(casa, '7d');
  assert abs(extract(epoch from (r -> 'atual' ->> 'de')::timestamptz - (now() - interval '7 days'))) < 1, '7 dias';
  assert (r -> 'anterior' ->> 'ate')::timestamptz = (r -> 'atual' ->> 'de')::timestamptz, 'anterior encosta no atual';
  assert (r -> 'atual' -> 'secoes' -> 'banho' ->> 'banhos')::int = 2, 'os dois banhos nos 7 dias';
  r := public.resumo_periodo(casa, 'mes');
  assert r ->> 'mes' = to_char(mes, 'YYYY-MM') and r ->> 'rotulo' like initcap(privado.nome_mes(mes)) || '%', r ->> 'rotulo';
  assert (r -> 'anterior' ->> 'de')::timestamptz = (mes - interval '1 month')::timestamp at time zone 'America/Sao_Paulo', 'mês anterior';
  assert (r -> 'anterior' ->> 'ate')::timestamptz <= (r -> 'atual' ->> 'de')::timestamptz, 'anterior até o mesmo ponto';
  r := public.resumo_periodo(casa, 'mes', (mes - interval '1 month')::date);
  assert (r -> 'atual' ->> 'completo')::boolean and r ->> 'rotulo' = initcap(privado.nome_mes((mes - interval '1 month')::date)),
    'mês passado: inteiro';
  assert (r -> 'anterior' ->> 'ate')::timestamptz = (r -> 'atual' ->> 'de')::timestamptz, 'e o anterior inteiro também';
  begin
    perform public.resumo_periodo(casa, 'ano');
    raise exception 'período desconhecido passou';
  exception when raise_exception then
    if sqlerrm not like 'Período desconhecido%' then raise; end if;
  end;
  begin
    perform public.resumo_periodo(casa, 'mes', (mes - interval '14 months')::date);
    raise exception 'mês velho demais passou';
  exception when raise_exception then
    if sqlerrm not like 'O relatório vai até 12 meses%' then raise; end if;
  end;
  begin
    perform public.resumo_periodo(casa, 'mes', (mes + interval '1 month')::date);
    raise exception 'mês que não começou passou';
  exception when raise_exception then
    if sqlerrm not like 'Esse mês ainda não começou%' then raise; end if;
  end;
  perform pg_temp.como('44444444-4444-4444-4444-444444444444');
  begin
    perform public.resumo_periodo(casa, 'hoje');
    raise exception 'estranho viu o resumo';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.ninguem();
end $$;

\echo '6. alertas abertos: cada um vê o que pode; o fictício só o dono'
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  c text := '11111111-1111-1111-1111-111111111111';
  e text := '22222222-2222-2222-2222-222222222222';
  r text := '33333333-3333-3333-3333-333333333333';
  sim uuid := '457c1568-1be3-41d3-87e8-43efeb9b38b5';
  real_ uuid := '5f477ace-291d-43dd-8ee5-0eed82cadc78';
  solo_sim uuid := 'b338b324-04a9-44df-a4a1-67219bf23279';
  lista jsonb;
  sos_resolvido bigint;
begin
  update public.projetos set config = config || '{"limiar_rega": 30}' where chave = 'cacto';
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'fora';
  update public.projetos set estado = 'implementando', liberado_membros = false where chave in ('vigia', 'co2', 'cacto', 'guarda_chuva');
  update public.dispositivos set ativo = true, ultimo_contato_em = now() - interval '2 hours' where id in (sim, real_);
  -- um SOS aberto, um resolvido, uma chamada no quarto
  insert into public.pedidos_sos (casa_id, user_id) values (casa, e::uuid);
  insert into public.pedidos_sos (casa_id, user_id, resolvido_em, resolvido_por) values (casa, r::uuid, now(), c::uuid)
    returning id into sos_resolvido;
  insert into public.chamadas_ajuda (comodo_id, user_id) values ('e31763fa-18bd-45e5-adcd-ee984a086f34', e::uuid);
  -- placa simulada e real sem enviar, cacto (simulado) pedindo água, chuva chegando
  insert into privado.alertas (tipo, alvo, dados) values
    ('placa', sim, jsonb_build_object('ultimo_contato', now() - interval '2 hours')),
    ('placa', real_, jsonb_build_object('ultimo_contato', now() - interval '2 hours')),
    ('rega', solo_sim, '{"valor": 20}'),
    ('chuva', casa, jsonb_build_object('inicio', now() + interval '40 minutes', 'fim', now() + interval '3 hours'));
  insert into public.leituras (sensor_id, medido_em, valor, origem) values (solo_sim, now() - interval '5 minutes', 21.5, 'simulado');

  perform pg_temp.como(c);
  lista := public.alertas_abertos(casa);
  assert (lista -> 0 ->> 'urgente')::boolean, 'urgentes primeiro';
  assert (select count(*) from jsonb_array_elements(lista) i where i ->> 'tipo' = 'sos') = 1, 'só o SOS aberto';
  assert pg_temp.tem(lista, 'quarto') and pg_temp.tem(lista, 'rega') and pg_temp.tem(lista, 'chuva'), lista::text;
  assert (select count(*) from jsonb_array_elements(lista) i where i ->> 'tipo' = 'placa') = 2, 'dono vê as duas placas';
  assert exists (select 1 from jsonb_array_elements(lista) i where i ->> 'tipo' = 'placa' and (i ->> 'ficticio')::boolean),
    'a simulada vem marcada';
  assert exists (select 1 from jsonb_array_elements(lista) i where i ->> 'tipo' = 'rega'
                 and i ->> 'texto' like 'O solo está em 22%' and (i ->> 'ficticio')::boolean), 'rega com a leitura atual';

  perform pg_temp.como(e);
  lista := public.alertas_abertos(casa);
  assert (select count(*) from jsonb_array_elements(lista) i where i ->> 'tipo' = 'placa') = 1
     and not exists (select 1 from jsonb_array_elements(lista) i where (i ->> 'ficticio')::boolean), 'Evelyn: só o real';
  assert not pg_temp.tem(lista, 'rega'), 'rega fictícia: só o dono';

  perform pg_temp.como(r);
  lista := public.alertas_abertos(casa);
  assert pg_temp.tem(lista, 'sos') = privado.ve_projeto_de(r::uuid, casa, 'fora'), 'Raimundo: SOS conforme o Fora de casa';
  assert not pg_temp.tem(lista, 'placa') and not pg_temp.tem(lista, 'chuva'), 'Raimundo não vê o que não foi liberado';

  -- resolvidos somem
  perform pg_temp.como(c);
  update public.pedidos_sos set resolvido_em = now(), resolvido_por = c::uuid where resolvido_em is null;
  update public.chamadas_ajuda set atendida_em = now(), atendida_por = c::uuid where atendida_em is null;
  update privado.alertas set dados = jsonb_build_object('inicio', now() - interval '3 hours', 'fim', now() - interval '1 minute')
  where tipo = 'chuva';
  lista := public.alertas_abertos(casa);
  assert not pg_temp.tem(lista, 'sos') and not pg_temp.tem(lista, 'quarto') and not pg_temp.tem(lista, 'chuva'), lista::text;

  perform pg_temp.como('44444444-4444-4444-4444-444444444444');
  begin
    perform public.alertas_abertos(casa);
    raise exception 'estranho viu os alertas';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.ninguem();
end $$;

\echo '7. permissões'
do $$
begin
  assert not has_function_privilege('anon', 'public.alertas_abertos(uuid)', 'execute'), 'anon: alertas';
  assert not has_function_privilege('anon', 'public.resumo_periodo(uuid, text, date)', 'execute'), 'anon: resumo';
  assert not has_function_privilege('authenticated', 'privado.relatorio_periodo(uuid, uuid, timestamptz, timestamptz)', 'execute'),
    'relatório de período só por dentro';
  assert has_function_privilege('authenticated', 'public.marcar_avisos_lidos(uuid)', 'execute');
end $$;

\echo 'OK: todos os testes do 015 passaram.'
rollback;
