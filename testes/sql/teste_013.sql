-- Testes do supabase/013 no Postgres local (precisa do banco de teste com
-- 001–013 e de testes/sql/imitacoes_supabase.sql). Tudo numa transação
-- que é desfeita no fim: pode rodar quantas vezes quiser.
--   psql -h /tmp/pg -p 5499 -U postgres -v ON_ERROR_STOP=1 -f testes/sql/teste_013.sql
-- Pessoas: Cristiano (dono) 1111…, Evelyn (admin) 2222…, Raimundo (membro) 3333…, estranho 4444….
\set QUIET on
\set ON_ERROR_STOP 1
begin;

create function pg_temp.como(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
-- só o que vai para o celular (desde o 015, o resto fica "só no app")
create function pg_temp.avisos(p_user text) returns setof public.notificacoes language sql as $$
  select * from public.notificacoes where user_id = p_user::uuid and not so_app order by id;
$$;
-- relógio local da casa, para as preferências de horário
create function pg_temp.agora_local() returns timestamp language sql as $$
  select now() at time zone 'America/Sao_Paulo';
$$;
delete from public.notificacoes;
delete from privado.alertas;
delete from net.pedidos;
delete from privado.config where chave in ('vapid', 'preparar_avisos_em');

\echo '1. configurar_projetos: só o dono'
set local role authenticated;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
do $$ begin
  perform public.configurar_projetos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '[{"chave":"cacto","config":{"limiar_rega":15}}]');
  raise exception 'Evelyn não podia configurar';
exception when sqlstate '28000' then null;
end $$;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
declare n int;
begin
  n := public.configurar_projetos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532',
    '[{"chave":"cacto","config":{"limiar_rega":15,"nome_aviso":"o cacto"}},{"chave":"babosa","config":{"limiar_rega":20,"nome_aviso":"a babosa"}},{"chave":"nao_existe","config":{"x":1}},{"chave":"fora","config":"ruim"}]');
  assert n = 2, format('esperava 2 projetos mudados, veio %s', n);
  n := public.configurar_projetos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '[{"chave":"cacto","config":{"limiar_rega":15}}]');
  assert n = 0, 'repetir a mesma configuração não muda nada';
end $$;
reset role;
do $$ begin
  assert (select config ->> 'nome_aviso' from public.projetos where chave = 'cacto') = 'o cacto';
end $$;

\echo '2. sensores de saúde em toda placa (velha e nova)'
do $$
declare v jsonb;
begin
  assert (select count(*) from public.sensores where grandeza in ('sinal_wifi', 'latencia', 'sem_rede')) = 6;
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  v := public.criar_dispositivo('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'Placa nova', 'real', array['cacto'], false);
  assert (select count(*) from public.sensores where dispositivo_id = (v ->> 'id')::uuid) = 4,
    'placa nova: solo + 3 de saúde';
  delete from public.dispositivos where id = (v ->> 'id')::uuid;
end $$;

\echo '3. quem vê os sensores de ambiente e de rede'
do $$
declare
  temp uuid := (select s.id from public.sensores s join public.dispositivos d on d.id = s.dispositivo_id where d.origem = 'real' and s.chave = 'temp');
  wifi uuid := (select s.id from public.sensores s join public.dispositivos d on d.id = s.dispositivo_id where d.origem = 'real' and s.chave = 'sinal_wifi');
begin
  update public.projetos set estado = 'em_breve' where chave in ('cacto', 'estacao', 'internet');
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  assert not privado.ve_sensor(temp), 'Evelyn: estação em breve e plantas em breve: não vê';
  update public.projetos set estado = 'implementando' where chave = 'estacao';
  assert privado.ve_sensor(temp), 'Evelyn vê a estação implementando';
  assert not privado.ve_sensor(wifi), 'Wi-Fi é da Internet, que está em breve';
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  assert not privado.ve_sensor(temp), 'Raimundo não vê implementando';
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'estacao';
  assert privado.ve_sensor(temp), 'Raimundo vê a estação ativa e liberada';
  perform pg_temp.como('44444444-4444-4444-4444-444444444444');
  assert not privado.ve_sensor(temp), 'estranho nunca vê';
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  assert privado.ve_sensor(wifi), 'o dono vê tudo';
  update public.projetos set estado = 'implementando', liberado_membros = false where chave in ('cacto', 'estacao');
end $$;

\echo '4. aparelhos: inscrever, trocar de dono, validar'
set local role authenticated;
select pg_temp.como('33333333-3333-3333-3333-333333333333');
select public.inscrever_push('https://push.exemplo.com/abc', repeat('B', 87), repeat('a', 22), 'Android · Chrome') is not null as ok \gset
do $$ begin
  assert (select count(*) from public.inscricoes_push) = 1, 'Raimundo vê o aparelho dele';
end $$;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$ begin
  assert (select count(*) from public.inscricoes_push) = 0, 'Cristiano não vê o aparelho do Raimundo';
  perform public.inscrever_push('https://push.exemplo.com/abc', repeat('C', 87), repeat('b', 22), 'iPhone · Safari');
  assert (select count(*) from public.inscricoes_push) = 1, 'mesmo celular, outra conta: passa a ser do Cristiano';
  perform public.inscrever_push('https://web.push.apple.com/xyz', repeat('D', 87), repeat('c', 22), 'iPad');
  begin
    perform public.inscrever_push('http://inseguro.com/x', repeat('D', 87), repeat('c', 22), null);
    raise exception 'aceitou endereço sem https';
  exception when check_violation then null;
  end;
  begin
    perform public.inscrever_push('https://push.exemplo.com/y', 'curta', repeat('c', 22), null);
    raise exception 'aceitou chave inválida';
  exception when check_violation then null;
  end;
end $$;
select pg_temp.como('33333333-3333-3333-3333-333333333333');
select public.cancelar_push('https://push.exemplo.com/abc');
reset role;
do $$ begin
  assert (select user_id from public.inscricoes_push where endpoint = 'https://push.exemplo.com/abc') = '11111111-1111-1111-1111-111111111111',
    'Raimundo não apaga aparelho que agora é do Cristiano';
  assert public.chave_push() is null, 'sem chave até a função rodar';
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  delete from net.pedidos;
  assert public.preparar_avisos() is null;
  assert public.preparar_avisos() is null;
  assert (select count(*) from net.pedidos where corpo ->> 'motivo' = 'preparar') = 1, 'acorda uma vez a cada 30 s';
end $$;

\echo '5. avisar: preferências, fictício e não incomodar'
do $$
declare v_id bigint;
begin
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'internet', 'x', 'y');
  -- desde o 015: o que vem desligado não vai para o celular, mas fica na caixa do app
  assert (select so_app and enviada_em is not null from public.notificacoes where notificacoes.id = v_id),
    'internet vem desligada por padrão (só no app)';
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'rega', 'Hora de regar o cacto', 'z', '#/planta/cacto', true);
  assert (select titulo from public.notificacoes where notificacoes.id = v_id) = 'Fictício · Hora de regar o cacto';
  insert into public.preferencias_aviso (user_id, ficticios, silencio_inicio, silencio_fim)
  values ('11111111-1111-1111-1111-111111111111', false,
          (pg_temp.agora_local() - interval '1 hour')::time, (pg_temp.agora_local() + interval '1 hour')::time);
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'rega', 'x', 'y', null, true);
  assert (select so_app from public.notificacoes where notificacoes.id = v_id), 'avisos fictícios desligados (só no app)';
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'rega', 'Real', 'y');
  assert (select enviar_apos from public.notificacoes where notificacoes.id = v_id) > now() + interval '50 minutes',
    'no silêncio: espera o fim';
  assert (select enviar_apos from public.notificacoes where notificacoes.id = v_id) < now() + interval '70 minutes';
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'sos', 'SOS', 'y', null, false, true);
  assert (select enviar_apos from public.notificacoes where notificacoes.id = v_id) <= now(), 'SOS não espera';
  -- silêncio que atravessa a meia-noite
  assert privado.no_silencio('23:30', '23:00', '07:00') and privado.no_silencio('06:59', '23:00', '07:00');
  assert not privado.no_silencio('07:00', '23:00', '07:00') and not privado.no_silencio('12:00', '23:00', '07:00');
  delete from public.preferencias_aviso;
  delete from public.notificacoes;
end $$;

\echo '6. aviso de teste: limite de 5 em 10 minutos'
set local role authenticated;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
begin
  for i in 1..5 loop perform public.notificacao_teste(); end loop;
  begin
    perform public.notificacao_teste();
    raise exception 'passou do limite';
  exception when raise_exception then
    if sqlerrm not like 'Calma%' then raise; end if;
  end;
  assert (select count(*) from public.notificacoes) = 5, 'Cristiano vê os próprios avisos';
end $$;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
do $$ begin
  assert (select count(*) from public.notificacoes) = 0, 'Evelyn não vê avisos do Cristiano';
end $$;
reset role;
delete from public.notificacoes;

\echo '7. SOS: pedido, resposta e resolvido'
set local role authenticated;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
insert into public.pedidos_sos (casa_id, user_id, latitude, longitude)
values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', -23.7, -46.5);
reset role;
do $$
declare
  sos bigint := (select max(id) from public.pedidos_sos);
  n public.notificacoes;
begin
  -- Fora de casa ativo, não liberado: Cristiano (dono) e Evelyn (admin) veem; Raimundo não
  assert (select count(*) from public.notificacoes) = 1, 'só o Cristiano recebe (Evelyn pediu)';
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111');
  assert n.titulo = 'SOS de Evelyn' and n.urgente and n.tag = 'sos-' || sos and n.url = '#/fora';
  assert n.corpo like 'Evelyn pediu ajuda às %. Toque para ver onde.', n.corpo;
  assert n.corpo not like '%-23%', 'sem localização no aviso';
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  perform public.responder_sos(sos);
  select * into n from pg_temp.avisos('22222222-2222-2222-2222-222222222222');
  assert n.titulo = 'Cristiano está indo', n.titulo;
  perform public.resolver_sos(sos);
  assert (select count(*) from pg_temp.avisos('22222222-2222-2222-2222-222222222222') x where x.titulo = 'SOS resolvido' and x.tag = 'sos-' || sos) = 1;
  assert (select count(*) from pg_temp.avisos('11111111-1111-1111-1111-111111111111')) = 1, 'quem resolveu não recebe';
  assert (select count(*) from net.pedidos) >= 3, 'cada aviso acorda a função';
  assert (select cabecalhos ->> 'x-segredo' from net.pedidos limit 1) = privado.config_texto('segredo_notificador');
end $$;
delete from public.notificacoes;

\echo '8. banho: sua vez (e nada para quem liga o próprio chuveiro)'
set local role authenticated;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
select public.ligar_chuveiro('deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39') as banho_cris \gset
select pg_temp.como('33333333-3333-3333-3333-333333333333');
select public.entrar_fila_banho('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
select pg_temp.como('11111111-1111-1111-1111-111111111111');
select public.desligar_chuveiro(:banho_cris);
reset role;
do $$
declare n public.notificacoes;
begin
  select * into n from pg_temp.avisos('33333333-3333-3333-3333-333333333333');
  assert n.titulo = 'Sua vez no banho', coalesce(n.titulo, 'nenhum aviso');
  assert n.corpo like 'O chuveiro % ficou livre e está reservado para você. Seus 40 minutos já estão contando.', n.corpo;
  update public.banhos set desligado_em = now(), desligado_por = ligado_por where desligado_em is null;
  delete from public.notificacoes;
end $$;
-- chuveiro livre: entrar na fila já reserva para a própria pessoa (ela está no app): sem aviso
set local role authenticated;
select pg_temp.como('33333333-3333-3333-3333-333333333333');
select public.entrar_fila_banho('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
reset role;
do $$ begin
  assert (select ligado_por from public.banhos where desligado_em is null) = '33333333-3333-3333-3333-333333333333',
    'chuveiro livre: já é dele';
  assert (select count(*) from public.notificacoes) = 0, 'quem age não recebe aviso';
  update public.banhos set desligado_em = now(), desligado_por = ligado_por where desligado_em is null;
end $$;

\echo '9. vigia: hora de regar (fictício só para o dono; real para quem vê)'
do $$
declare
  solo_sim uuid := 'b338b324-04a9-44df-a4a1-67219bf23279';
  solo_real uuid := '531e0c11-d0cb-4ef9-ad93-7db1ce7edd8c';
  r jsonb;
begin
  insert into public.leituras (sensor_id, medido_em, valor, bruto, origem) values (solo_sim, now(), 12, 2600, 'simulado');
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'rega') = 1, 'simulado: só o dono';
  assert (select titulo from public.notificacoes where tipo = 'rega') = 'Fictício · Hora de regar o cacto';
  assert (select corpo from public.notificacoes where tipo = 'rega') = 'O solo está em 12% e a rega é abaixo de 15%.';
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'rega') = 1, 'não repete';
  insert into public.leituras (sensor_id, medido_em, valor, bruto, origem) values (solo_sim, now() + interval '1 minute', 20, 2400, 'simulado');
  r := privado.vigiar();
  assert exists (select 1 from privado.alertas where alvo = solo_sim), '20 < 15+8: ainda aceso';
  insert into public.leituras (sensor_id, medido_em, valor, bruto, origem) values (solo_sim, now() + interval '2 minutes', 85, 1500, 'simulado');
  r := privado.vigiar();
  assert not exists (select 1 from privado.alertas where alvo = solo_sim), 'regou: rearmou';
  -- real: Cristiano e Evelyn (cacto implementando), sem "Fictício"
  insert into public.leituras (sensor_id, medido_em, valor, bruto, origem) values (solo_real, now(), 9, 2650, 'real');
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'rega' and not ficticio) = 2, 'real: dono e admin';
  assert (select count(*) from public.notificacoes where tipo = 'rega' and not ficticio and titulo = 'Hora de regar o cacto') = 2;
  assert not exists (select 1 from public.notificacoes where user_id = '33333333-3333-3333-3333-333333333333');
  -- leitura velha (mais de 6 h) não avisa
  delete from public.leituras where sensor_id = solo_real;
  delete from privado.alertas;
  insert into public.leituras (sensor_id, medido_em, valor, bruto, origem) values (solo_real, now() - interval '7 hours', 5, 2700, 'real');
  delete from public.notificacoes;
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'rega' and not ficticio) = 0, 'dado velho não avisa';
  delete from public.leituras where sensor_id in (solo_sim, solo_real) and medido_em > now() - interval '8 hours' and valor in (5, 9, 12, 20, 85);
  delete from public.notificacoes;
  delete from privado.alertas;
end $$;

\echo '10. vigia: placa parou e voltou (internet x energia)'
do $$
declare
  real_id uuid := (select id from public.dispositivos where origem = 'real');
  temp uuid := '750998a2-4544-48bc-b153-46f6e360beca';
  wifi uuid := (select s.id from public.sensores s join public.dispositivos d on d.id = s.dispositivo_id where d.origem = 'real' and s.chave = 'sinal_wifi');
  semrede uuid := (select s.id from public.sensores s join public.dispositivos d on d.id = s.dispositivo_id where d.origem = 'real' and s.chave = 'sem_rede');
  t0 timestamptz := now() - interval '2 hours';
  r jsonb;
  n public.notificacoes;
begin
  -- a simulada em dia (o teste não depende de quando o simulador rodou pela última vez)
  update public.dispositivos set ultimo_contato_em = now() where origem = 'simulado';
  -- placa real calada há 2 h (limite automático: 30 min); só o dono vê o Vigia (em breve)
  update public.dispositivos set ultimo_contato_em = t0 where id = real_id;
  r := privado.vigiar();
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where tipo = 'placa';
  assert n.titulo = 'A placa “ESP32 de verdade” parou de enviar', coalesce(n.titulo, 'nenhum');
  assert n.corpo like 'Último contato %às __:__ (há 2 h%). Quando ela voltar%', n.corpo;
  assert (select count(*) from public.notificacoes where tipo = 'placa') = 1, 'Vigia em breve: só o dono';
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'placa') = 1, 'não repete';
  -- voltou: mediu o tempo todo no Wi-Fi, guardou e entregou agora → foi a internet
  insert into public.leituras (sensor_id, medido_em, valor, origem, recebido_em)
  select x.sensor, t0 + make_interval(mins => 10 * k), x.valor_base + (case when x.sensor = semrede then 600 * k else 0 end), 'real', now()
  from generate_series(1, 11) k
  cross join (values (temp, 22.0), (wifi, -61.0), (semrede, 0.0)) as x (sensor, valor_base);
  update public.dispositivos set ultimo_contato_em = now() where id = real_id;
  r := privado.vigiar();
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where tipo = 'placa' and titulo like '%voltou' order by id desc limit 1;
  assert n.titulo = 'A placa “ESP32 de verdade” voltou', coalesce(n.titulo, 'nenhum');
  assert n.corpo like 'Ficou 2 h sem enviar. Foi a internet: a placa seguiu no Wi-Fi%Guardou 11 leituras%', n.corpo;
  assert n.tag = 'placa-' || real_id;
  -- a queda de internet desse período não vira um segundo aviso
  update public.preferencias_aviso set internet = true where user_id = '11111111-1111-1111-1111-111111111111';
  insert into public.preferencias_aviso (user_id, internet) values ('11111111-1111-1111-1111-111111111111', true)
  on conflict (user_id) do update set internet = true;
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'internet') = 0, 'já contado no "voltou"';

  -- calada com a internet boa (sem_rede = 0): o app recusava (token trocado)
  delete from public.leituras where sensor_id in (temp, wifi, semrede);
  update public.dispositivos set ultimo_contato_em = now() - interval '2 hours' where id = real_id;
  delete from privado.alertas;
  r := privado.vigiar();
  insert into public.leituras (sensor_id, medido_em, valor, origem, recebido_em)
  select x.sensor, now() - interval '2 hours' + make_interval(mins => 10 * k), x.valor_base, 'real', now()
  from generate_series(1, 11) k
  cross join (values (temp, 22.0), (wifi, -61.0), (semrede, 0.0)) as x (sensor, valor_base);
  update public.dispositivos set ultimo_contato_em = now() where id = real_id;
  r := privado.vigiar();
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where tipo = 'placa' order by id desc limit 1;
  assert n.corpo like 'Ficou 2 h sem enviar. A placa seguiu conectada, mas o app recusou os envios%', n.corpo;

  -- de novo calada, e volta sem ter medido nada → energia
  delete from public.leituras where sensor_id in (temp, wifi, semrede);
  update public.dispositivos set ultimo_contato_em = now() - interval '90 minutes' where id = real_id;
  delete from privado.alertas;
  r := privado.vigiar();
  insert into public.leituras (sensor_id, medido_em, valor, origem, recebido_em) values (temp, now(), 21, 'real', now());
  update public.dispositivos set ultimo_contato_em = now() where id = real_id;
  r := privado.vigiar();
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where tipo = 'placa' order by id desc limit 1;
  assert n.corpo = 'Ficou 1 h 30 min sem enviar. A placa não mediu nada nesse tempo: deve ter faltado energia, ou ela travou e reiniciou.', n.corpo;

  -- pausada de propósito: não avisa
  delete from privado.alertas;
  delete from public.notificacoes;
  update public.dispositivos set ultimo_contato_em = now() - interval '5 hours', ativo = false where id = real_id;
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'placa' and not ficticio) = 0, 'pausada não avisa';
  update public.dispositivos set ativo = true, ultimo_contato_em = null where id = real_id;
  delete from public.leituras where sensor_id in (temp, wifi, semrede);
  delete from public.notificacoes;
  delete from privado.alertas;
end $$;

\echo '11. vigia: queda curta de internet (sem "placa parou")'
do $$
declare
  real_id uuid := (select id from public.dispositivos where origem = 'real');
  wifi uuid := (select s.id from public.sensores s join public.dispositivos d on d.id = s.dispositivo_id where d.origem = 'real' and s.chave = 'sinal_wifi');
  semrede uuid := (select s.id from public.sensores s join public.dispositivos d on d.id = s.dispositivo_id where d.origem = 'real' and s.chave = 'sem_rede');
  t0 timestamptz := date_trunc('minute', now()) - interval '55 minutes';
  r jsonb;
  n public.notificacoes;
begin
  insert into privado.alertas (tipo, alvo, dados) values ('internet', real_id, jsonb_build_object('ate', now() - interval '1 hour'));
  -- como o firmware: t0 entregue; t0+10 já falhou (ainda não sabia: 0); t0+20 e t0+30
  -- contam desde o envio bom de t0; em t0+40 a conexão volta e tudo é entregue
  insert into public.leituras (sensor_id, medido_em, valor, origem, recebido_em) values
    (semrede, t0, 0, 'real', t0 + interval '3 seconds'),
    (semrede, t0 + interval '10 minutes', 0, 'real', t0 + interval '40 minutes 3 seconds'),
    (semrede, t0 + interval '20 minutes', 1197, 'real', t0 + interval '40 minutes 3 seconds'),
    (semrede, t0 + interval '30 minutes', 1797, 'real', t0 + interval '40 minutes 3 seconds'),
    (semrede, t0 + interval '40 minutes', 2397, 'real', t0 + interval '40 minutes 3 seconds'),
    (semrede, t0 + interval '50 minutes', 0, 'real', t0 + interval '50 minutes 3 seconds');
  update public.dispositivos set ultimo_contato_em = now() where id = real_id;
  r := privado.vigiar();
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where tipo = 'internet';
  -- 3 tentativas falharam (t0+10, +20, +30): cerca de 30 min, entre t0+5 e t0+35
  assert n.titulo = 'A internet caiu por 30 min', coalesce(n.titulo, 'nenhum');
  assert n.corpo = format('Mais ou menos de %s até %s. A placa perdeu o Wi-Fi da casa. A placa “ESP32 de verdade” guardou 3 leituras e mandou depois.',
    to_char((t0 + interval '5 minutes 3 seconds') at time zone 'America/Sao_Paulo', 'HH24:MI'),
    to_char((t0 + interval '35 minutes') at time zone 'America/Sao_Paulo', 'HH24:MI')), n.corpo;
  r := privado.vigiar();
  assert (select count(*) from public.notificacoes where tipo = 'internet') = 1, 'não repete';
  assert (select count(*) from privado.quedas_internet(real_id, now() - interval '1 day')) = 1;
  -- a mesma queda com Wi-Fi ligado: "quem caiu foi a internet"
  insert into public.leituras (sensor_id, medido_em, valor, origem, recebido_em) values
    (wifi, t0 + interval '20 minutes', -70, 'real', t0 + interval '40 minutes 3 seconds'),
    (wifi, t0 + interval '30 minutes', -71, 'real', t0 + interval '40 minutes 3 seconds'),
    (wifi, t0 + interval '40 minutes', -69, 'real', t0 + interval '40 minutes 3 seconds');
  assert (select com_wifi from privado.quedas_internet(real_id, now() - interval '1 day')), 'com Wi-Fi';
end $$;

\echo '12. painéis: Vigia, Internet e Estação'
create temp table placas_teste as select id, origem from public.dispositivos;
grant select on placas_teste to authenticated;
update public.projetos set estado = 'em_breve' where chave in ('vigia', 'internet');
set local role authenticated;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
declare v jsonb; p jsonb;
begin
  v := public.painel_vigia('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 7);
  assert jsonb_array_length(v -> 'placas') = 2;
  p := (select x from jsonb_array_elements(v -> 'placas') x where x ->> 'origem' = 'simulado');
  assert jsonb_array_length(p -> 'horas') = 168, format('168 horas, veio %s', jsonb_array_length(p -> 'horas'));
  assert (p ->> 'limite_min')::int = 180, 'simulada: 3 h';
  assert (p ->> 'recebidas')::int > 0 and (p ->> 'esperadas')::int >= (p ->> 'recebidas')::int - 5;
  assert (v ->> 'pode_editar')::boolean;
  v := public.painel_internet('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 7);
  p := (select x from jsonb_array_elements(v -> 'placas') x where x ->> 'origem' = 'real');
  assert jsonb_array_length(p -> 'quedas') = 1 and (p -> 'quedas' -> 0 ->> 'duracao_s')::int = 1797, p::text;
  assert (p -> 'sensores' ->> 'sinal_wifi') is not null;
  v := public.painel_estacao('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
  assert jsonb_array_length(v -> 'sensores') = 8, 'temp, umid, press e luz das duas placas';
  perform public.definir_aviso_placa((select id from placas_teste where origem = 'simulado'), 360);
  v := public.painel_vigia('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 1);
  assert (v -> 'placas' -> 0 ->> 'origem') = 'real', 'placas reais primeiro';
  assert ((select x from jsonb_array_elements(v -> 'placas') x where x ->> 'origem' = 'simulado') ->> 'limite_min')::int = 360;
  assert jsonb_array_length(v -> 'placas' -> 0 -> 'horas') = 24;
end $$;
select pg_temp.como('33333333-3333-3333-3333-333333333333');
do $$ begin
  begin perform public.painel_vigia('65d5bf7b-99b3-4d2b-a0ac-cd187337f532'); raise exception 'Raimundo viu o Vigia';
  exception when sqlstate '28000' then null; end;
  begin perform public.painel_internet('65d5bf7b-99b3-4d2b-a0ac-cd187337f532'); raise exception 'Raimundo viu a Internet';
  exception when sqlstate '28000' then null; end;
  begin perform public.definir_aviso_placa((select id from placas_teste limit 1), 60); raise exception 'Raimundo mudou o aviso';
  exception when sqlstate '28000' then null; end;
end $$;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
do $$ begin
  begin perform public.painel_vigia('65d5bf7b-99b3-4d2b-a0ac-cd187337f532'); raise exception 'Evelyn viu o Vigia em breve';
  exception when sqlstate '28000' then null; end;
end $$;
reset role;
update public.projetos set estado = 'implementando' where chave = 'vigia';
set local role authenticated;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
do $$ begin
  assert jsonb_array_length(public.painel_vigia('65d5bf7b-99b3-4d2b-a0ac-cd187337f532') -> 'placas') = 2, 'implementando: Evelyn vê';
  assert not (public.painel_vigia('65d5bf7b-99b3-4d2b-a0ac-cd187337f532') ->> 'pode_editar')::boolean;
end $$;
reset role;

\echo '13. guarda-chuva: quem está na hora, e um aviso por dia'
do $$
declare pend record; avisou boolean;
begin
  update public.casas set latitude = -23.69, longitude = -46.56;
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'guarda_chuva';
  -- para o teste rodar a qualquer hora: um fuso em que agora é de manhã
  update privado.config set valor = (
    select z.name from pg_timezone_names z
    where (now() at time zone z.name)::time between '05:00' and '11:00' and z.name like '%/%'
    order by z.name limit 1) where chave = 'fuso';
  insert into public.preferencias_aviso (user_id, guarda_chuva, hora_guarda_chuva) values
    ('22222222-2222-2222-2222-222222222222', true, date_trunc('minute', (now() at time zone privado.config_texto('fuso'))::time - interval '5 minutes')),
    ('33333333-3333-3333-3333-333333333333', true, date_trunc('minute', (now() at time zone privado.config_texto('fuso'))::time + interval '30 minutes'))
  on conflict (user_id) do update set guarda_chuva = excluded.guarda_chuva, hora_guarda_chuva = excluded.hora_guarda_chuva;
  assert (select count(*) from privado.guarda_chuva_pendentes()) = 1, 'só a Evelyn está na hora';
  select * into pend from privado.guarda_chuva_pendentes();
  assert pend.user_id = '22222222-2222-2222-2222-222222222222' and pend.latitude = -23.69;
  avisou := privado.concluir_guarda_chuva(pend.user_id, pend.casa_id, pend.dia, 'nao', 'Sem chuva prevista hoje', 'x');
  assert not avisou, 'sem chuva: não avisa (a não ser que peça)';
  assert (select count(*) from privado.guarda_chuva_pendentes()) = 0, 'já cuidou de hoje';
  delete from public.guarda_chuva_avisos;
  avisou := privado.concluir_guarda_chuva(pend.user_id, pend.casa_id, pend.dia, 'leve', 'Leve o guarda-chuva', 'Chance de chuva de até 80%.');
  assert avisou;
  avisou := privado.concluir_guarda_chuva(pend.user_id, pend.casa_id, pend.dia, 'leve', 'Leve o guarda-chuva', 'de novo');
  assert not avisou, 'um por dia';
  assert (select count(*) from public.notificacoes where tipo = 'guarda_chuva' and url = '#/guarda-chuva') = 1;
  update privado.config set valor = 'America/Sao_Paulo' where chave = 'fuso';
end $$;

\echo '14. entrega: pegar, travar, registrar, tentar de novo, desistir'
do $$
declare
  lote jsonb[];
  v_id bigint;
begin
  delete from public.notificacoes;
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'teste', 'Teste', 'corpo');
  select array_agg(x) into lote from privado.pegar_notificacoes(10) x;
  assert array_length(lote, 1) = 1;
  assert jsonb_array_length(lote[1] -> 'aparelhos') = 2, 'os dois aparelhos do Cristiano';
  assert (select count(*) from privado.pegar_notificacoes(10)) = 0, 'travada: não pega de novo';
  perform privado.registrar_entrega(v_id, 0, 'HTTP 503', true);
  assert (select enviar_apos from public.notificacoes where notificacoes.id = v_id) > now(), 'espera antes de tentar de novo';
  update public.notificacoes set tentativas = 6, enviar_apos = now() where notificacoes.id = id;
  perform privado.registrar_entrega(v_id, 0, 'HTTP 503', true);
  assert (select enviada_em is not null and erro like '%desisti%' from public.notificacoes where notificacoes.id = v_id);
  v_id := privado.avisar('11111111-1111-1111-1111-111111111111', null, 'teste', 'Teste 2', 'corpo');
  perform privado.pegar_notificacoes(10);
  perform privado.registrar_entrega(v_id, 2, null, false);
  assert (select aparelhos from public.notificacoes where notificacoes.id = v_id) = 2;
  perform privado.remover_inscricao('https://web.push.apple.com/xyz');
  assert (select count(*) from public.inscricoes_push) = 1;
end $$;

\echo '15. minuto() e limpeza'
do $$
declare antes int;
begin
  delete from net.pedidos;
  perform privado.minuto();
  assert (select count(*) from net.pedidos) = 0 or public.chave_push() is null, 'nada pendente: não acorda (fora do minuto das chaves)';
  delete from net.pedidos;
  insert into privado.config (chave, valor) values ('vapid', '{"publica":"BEl...","privada":{}}') on conflict (chave) do update set valor = excluded.valor;
  perform privado.avisar('11111111-1111-1111-1111-111111111111', null, 'teste', 'pendente', 'x');
  antes := (select count(*) from net.pedidos);
  perform privado.minuto();
  assert (select count(*) from net.pedidos) = antes + 1, 'aviso pendente: acorda';
  assert public.chave_push() = 'BEl...';
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  assert public.preparar_avisos() = 'BEl...', 'com chave: devolve na hora';
  update public.notificacoes set criada_em = now() - interval '25 hours' where enviada_em is null;
  perform privado.limpar_avisos();
  assert not exists (select 1 from public.notificacoes where enviada_em is null), 'aviso velho dado como perdido';
end $$;

\echo '16. textos'
do $$ begin
  assert privado.duracao_texto(45) = '45 s';
  assert privado.duracao_texto(12 * 60) = '12 min';
  assert privado.duracao_texto(2 * 3600 + 5 * 60) = '2 h 5 min';
  assert privado.duracao_texto(2 * 3600) = '2 h';
  assert privado.duracao_texto(27 * 3600) = '1 dia e 3 h';
  assert privado.num(14.6) = '15' and privado.num(2.25, 1) = '2,3';
  assert privado.quando_texto(now()) like 'às __:__';
  assert privado.quando_texto(now() - interval '1 day') like 'ontem às __:__';
end $$;

\echo 'OK: todos os testes do 013 passaram.'
rollback;
