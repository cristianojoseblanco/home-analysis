-- Testes do supabase/014 no Postgres local (precisa do banco de teste com
-- 001–014 e de testes/sql/imitacoes_supabase.sql). Tudo numa transação
-- que é desfeita no fim: pode rodar quantas vezes quiser.
--   psql -h /tmp/pg -p 5499 -U postgres -v ON_ERROR_STOP=1 -f testes/sql/teste_014.sql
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
-- só o que vai para o celular (desde o 015, o resto fica "só no app")
create function pg_temp.avisos(p_user text, p_tipo text default null) returns setof public.notificacoes language sql as $$
  select * from public.notificacoes where user_id = p_user::uuid and not so_app and (p_tipo is null or tipo = p_tipo) order by id;
$$;
create function pg_temp.celular(p_id bigint) returns boolean language sql as $$
  select p_id is not null and not (select so_app from public.notificacoes where id = p_id);
$$;
create function pg_temp.agora_local() returns timestamp language sql as $$
  select now() at time zone 'America/Sao_Paulo';
$$;
-- token conhecido para a placa real (o banco só guarda o hash)
update public.dispositivos set token_hash = privado.hash_token('ha_' || repeat('a', 64)) where id = '5f477ace-291d-43dd-8ee5-0eed82cadc78';
update public.dispositivos set token_hash = privado.hash_token('ha_' || repeat('b', 64)) where id = '457c1568-1be3-41d3-87e8-43efeb9b38b5';
update public.casas set latitude = -23.69, longitude = -46.56 where id = '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
delete from public.notificacoes;
delete from privado.alertas;
delete from net.pedidos;
delete from public.preferencias_aviso;

\echo '1. avisar: tipos novos e o não incomodar de cada tipo'
do $$
declare
  c uuid := '11111111-1111-1111-1111-111111111111';
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  agora time := pg_temp.agora_local()::time;
  v bigint;
begin
  -- padrões sem preferências salvas
  assert pg_temp.celular(privado.avisar(c, casa, 'encomenda', 't', 'c')), 'encomendas: ligado por padrão';
  assert pg_temp.celular(privado.avisar(c, casa, 'chegada', 't', 'c')), 'chegadas: ligado por padrão';
  assert pg_temp.celular(privado.avisar(c, casa, 'relatorio', 't', 'c')), 'relatório: ligado por padrão';
  assert not pg_temp.celular(privado.avisar(c, casa, 'chuva', 't', 'c')), 'chuva: desligado por padrão';
  assert not pg_temp.celular(privado.avisar(c, casa, 'ar', 't', 'c')), 'CO₂: desligado por padrão';
  assert pg_temp.celular(privado.avisar(c, casa, 'quarto', 't', 'c')), 'quarto: sempre';
  -- não incomodar agora (cobre a hora atual)
  insert into public.preferencias_aviso (user_id, chuva, ar, silencio_inicio, silencio_fim)
  values (c, true, true, (agora - interval '1 hour')::time, (agora + interval '1 hour')::time);
  assert not pg_temp.celular(privado.avisar(c, casa, 'chuva', 't', 'c')), 'chuva no não incomodar: não vai para o celular';
  assert not pg_temp.celular(privado.avisar(c, casa, 'ar', 't', 'c')), 'CO₂ no não incomodar: não vai para o celular';
  v := privado.avisar(c, casa, 'quarto', 't', 'c');
  assert (select enviar_apos <= now() from public.notificacoes where id = v), 'quarto passa na hora';
  v := privado.avisar(c, casa, 'banho', 't', 'c');
  assert (select enviar_apos <= now() from public.notificacoes where id = v), 'banho passa na hora';
  v := privado.avisar(c, casa, 'encomenda', 't', 'c');
  assert (select enviar_apos > now() from public.notificacoes where id = v), 'encomenda espera';
  update public.preferencias_aviso set silencio_inicio = null, silencio_fim = null where user_id = c;
  assert pg_temp.celular(privado.avisar(c, casa, 'chuva', 't', 'c')), 'chuva fora do não incomodar: vai';
  assert privado.milhar(1520) = '1.520' and privado.milhar(999) = '999' and privado.milhar(1234567) = '1.234.567', 'milhar';
  delete from public.notificacoes;
  delete from public.preferencias_aviso;
end $$;

\echo '2. quarto: chamada de ajuda na hora e "está indo"'
do $$
declare
  ch bigint;
  n public.notificacoes;
begin
  update public.projetos set estado = 'ativo', liberado_membros = false where chave = 'quarto';
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  insert into public.chamadas_ajuda (comodo_id, user_id) values ('e31763fa-18bd-45e5-adcd-ee984a086f34', '22222222-2222-2222-2222-222222222222')
  returning id into ch;
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'quarto');
  assert n.id is not null and n.urgente and n.tag = 'quarto-' || ch, 'Cristiano recebe urgente';
  assert n.titulo = 'Chamada de ajuda · Quarto da Evelyn', n.titulo;
  assert n.corpo like 'Evelyn chamou ajuda às %', n.corpo;
  assert not exists (select 1 from pg_temp.avisos('22222222-2222-2222-2222-222222222222')), 'quem chamou não recebe';
  assert not exists (select 1 from pg_temp.avisos('33333333-3333-3333-3333-333333333333')), 'Raimundo não vê o quarto (não liberado)';
  -- Cristiano atende
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  perform public.atender_chamada(ch);
  assert (select titulo from pg_temp.avisos('22222222-2222-2222-2222-222222222222') limit 1) = 'Cristiano está indo', 'Evelyn sabe quem vem';
  assert (select count(*) from pg_temp.avisos('11111111-1111-1111-1111-111111111111')) = 1, 'quem atendeu não recebe outro';
  -- liberado para a casa: Raimundo também
  update public.projetos set liberado_membros = true where chave = 'quarto';
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  insert into public.chamadas_ajuda (comodo_id, user_id) values ('e31763fa-18bd-45e5-adcd-ee984a086f34', '22222222-2222-2222-2222-222222222222')
  returning id into ch;
  assert exists (select 1 from pg_temp.avisos('33333333-3333-3333-3333-333333333333', 'quarto') where urgente), 'liberado: Raimundo recebe';
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  perform public.atender_chamada(ch);
  assert exists (select 1 from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'quarto')
                 where titulo = 'Chamada atendida' and tag = 'quarto-' || ch and corpo = 'raimundo foi atender Evelyn (Quarto da Evelyn).'),
    'os outros: atendida, com a mesma tag (substitui no celular)';
  perform pg_temp.ninguem();
  update public.projetos set liberado_membros = false where chave = 'quarto';
  delete from public.notificacoes;
end $$;

\echo '3. encomendas: chegou, fora da lista, resumo da manhã e atrasada'
do $$
declare
  e bigint;
  hoje date := pg_temp.agora_local()::date;
  n public.notificacoes;
begin
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'encomendas';
  insert into public.encomendas (casa_id, criado_por, descricao, codigo, previsao_inicio, previsao_fim)
  values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '11111111-1111-1111-1111-111111111111', 'Fone de ouvido', 'QQ123456789BR', hoje, hoje)
  returning id into e;
  -- Evelyn recebe a encomenda do Cristiano
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  perform public.marcar_encomenda_recebida(e, true);
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'encomenda');
  assert n.titulo = 'Sua encomenda chegou' and n.corpo like 'Evelyn recebeu “Fone de ouvido” às %', n.corpo;
  assert position('QQ123' in n.corpo) = 0 and position('QQ123' in n.titulo) = 0, 'o código nunca vai no aviso';
  -- o próprio dono marca: nada
  delete from public.notificacoes;
  perform public.marcar_encomenda_recebida(e, false);
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  perform public.marcar_encomenda_recebida(e, true);
  assert not exists (select 1 from public.notificacoes), 'quem cadastrou e recebeu não precisa de aviso';
  -- chegou fora da lista (Raimundo registra): os outros recebem
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  perform public.registrar_encomenda_recebida('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'Caixa grande');
  assert (select count(*) from public.notificacoes where tipo = 'encomenda' and titulo = 'Chegou uma encomenda') = 2, 'Cristiano e Evelyn';
  assert not exists (select 1 from pg_temp.avisos('33333333-3333-3333-3333-333333333333')), 'quem registrou não recebe';
  assert (select corpo from pg_temp.avisos('22222222-2222-2222-2222-222222222222') limit 1) like 'raimundo recebeu “Caixa grande” às %, fora da lista. É sua? Veja no app.';
  perform pg_temp.ninguem();
  delete from public.notificacoes;
  -- resumo da manhã
  delete from public.encomendas;
  insert into public.encomendas (casa_id, criado_por, descricao, previsao_inicio, previsao_fim) values
    ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '11111111-1111-1111-1111-111111111111', 'Livro', hoje, hoje),
    ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', 'Tapete', hoje, hoje + 3),
    ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', null, hoje - 2, hoje),
    ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '11111111-1111-1111-1111-111111111111', 'Cabo', hoje - 5, hoje - 1),
    ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '11111111-1111-1111-1111-111111111111', 'Futuro', hoje + 1, hoje + 2);
  assert privado.encomendas_do_dia(hoje) = 4, 'três pessoas com resumo e um atrasado';
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where titulo like '%previstas%';
  assert n.titulo = '3 encomendas previstas para hoje', n.titulo;
  assert n.corpo = 'Livro (sua) · Tapete (de Evelyn, pode chegar até ' || to_char(hoje + 3, 'DD/MM') || ') · Encomenda sem descrição (de Evelyn, último dia previsto)', n.corpo;
  assert (select corpo from pg_temp.avisos('22222222-2222-2222-2222-222222222222') limit 1) like 'Tapete (sua, pode chegar até %) · Encomenda sem descrição (sua, último dia previsto) · Livro (de Cristiano)', 'Evelyn: as dela primeiro';
  assert exists (select 1 from pg_temp.avisos('11111111-1111-1111-1111-111111111111') where titulo = 'Encomenda atrasada?' and corpo like 'A previsão de “Cabo” terminou ontem%'), 'atrasada só para quem cadastrou';
  assert not exists (select 1 from pg_temp.avisos('22222222-2222-2222-2222-222222222222') where titulo = 'Encomenda atrasada?');
  delete from public.notificacoes;
  delete from public.encomendas;
end $$;

\echo '4. fora de casa: chegou bem (só de quem compartilha)'
do $$
declare
  n public.notificacoes;
begin
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'fora';
  update public.moradores set compartilha_deslocamentos = false where user_id = '22222222-2222-2222-2222-222222222222';
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  insert into public.deslocamentos (casa_id, user_id, tipo) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', 'chegou_casa');
  assert not exists (select 1 from public.notificacoes), 'sem compartilhar: nada';
  update public.moradores set compartilha_deslocamentos = true where user_id = '22222222-2222-2222-2222-222222222222';
  insert into public.deslocamentos (casa_id, user_id, tipo) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', 'saiu');
  assert not exists (select 1 from public.notificacoes), '"saiu" não avisa';
  insert into public.deslocamentos (casa_id, user_id, tipo, destino) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', 'a_caminho', 'Faculdade');
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'chegada');
  assert n.titulo = 'Evelyn está a caminho' and n.corpo like 'Destino: Faculdade. Avisou às %' and n.tag = 'chegada-22222222-2222-2222-2222-222222222222', n.corpo;
  insert into public.deslocamentos (casa_id, user_id, tipo) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', 'chegou_casa');
  assert exists (select 1 from pg_temp.avisos('33333333-3333-3333-3333-333333333333', 'chegada') where titulo = 'Evelyn chegou em casa' and corpo like 'Chegou em segurança às %'), 'Raimundo (fora liberado) recebe';
  assert not exists (select 1 from pg_temp.avisos('22222222-2222-2222-2222-222222222222')), 'quem chegou não recebe';
  -- quem desligou "chegadas" não recebe
  insert into public.preferencias_aviso (user_id, chegadas) values ('33333333-3333-3333-3333-333333333333', false);
  delete from public.notificacoes;
  insert into public.deslocamentos (casa_id, user_id, tipo, destino) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '22222222-2222-2222-2222-222222222222', 'chegou_destino', 'Mercado');
  assert (select corpo from pg_temp.avisos('11111111-1111-1111-1111-111111111111') limit 1) like 'Destino: Mercado. Chegou às %';
  assert not exists (select 1 from pg_temp.avisos('33333333-3333-3333-3333-333333333333'));
  perform pg_temp.ninguem();
  delete from public.preferencias_aviso;
  delete from public.notificacoes;
  update public.projetos set liberado_membros = false where chave = 'fora';
  update public.moradores set compartilha_deslocamentos = false where user_id = '22222222-2222-2222-2222-222222222222';
end $$;

\echo '5. banho: acaba em 5 minutos (uma vez, com a fila)'
do $$
declare
  b bigint;
  n public.notificacoes;
begin
  update public.casas set minutos_banho = 40 where id = '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  update public.banhos set desligado_em = now() where desligado_em is null;
  update public.fila_banho set saiu_em = now(), motivo_saida = 'removido' where saiu_em is null;
  insert into public.banhos (casa_id, chuveiro_id, ligado_por, ligado_em)
  values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '22222222-2222-2222-2222-222222222222', now() - interval '30 minutes')
  returning id into b;
  assert privado.avisar_fim_banho() = 0, 'com 10 minutos ainda: nada';
  update public.banhos set ligado_em = now() - interval '36 minutes' where id = b;
  insert into public.fila_banho (casa_id, user_id) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', '33333333-3333-3333-3333-333333333333');
  assert privado.avisar_fim_banho() = 1;
  select * into n from pg_temp.avisos('22222222-2222-2222-2222-222222222222', 'banho');
  assert n.titulo = 'Seu banho acaba em 5 minutos' and n.corpo like 'O tempo no chuveiro 1º andar termina às __:__. Tem 1 pessoa esperando na fila.', n.corpo;
  assert to_char((now() - interval '36 minutes' + interval '40 minutes') at time zone 'America/Sao_Paulo', 'HH24:MI') = substring(n.corpo from 'às (\d\d:\d\d)'), 'hora do fim certa';
  assert privado.avisar_fim_banho() = 0, 'uma vez só';
  -- tempo já acabou: o banco encerra, não avisa
  update public.banhos set desligado_em = now() where id = b;
  insert into public.banhos (casa_id, chuveiro_id, ligado_por, ligado_em)
  values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '11111111-1111-1111-1111-111111111111', now() - interval '41 minutes');
  assert privado.avisar_fim_banho() = 0, 'passou do tempo: nada';
  update public.banhos set desligado_em = now() where desligado_em is null;
  update public.fila_banho set saiu_em = now(), motivo_saida = 'removido' where saiu_em is null;
  delete from public.notificacoes;
end $$;

\echo '6. chuva chegando: quem quer, uma vez por chuva'
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  t0 timestamptz := date_trunc('hour', now()) + interval '1 hour';
begin
  update public.projetos set estado = 'ativo', liberado_membros = true where chave = 'guarda_chuva';
  assert not exists (select 1 from privado.chuva_casas()), 'ninguém quer o aviso de chuva';
  insert into public.preferencias_aviso (user_id, chuva) values ('33333333-3333-3333-3333-333333333333', true);
  assert (select count(*) from privado.chuva_casas()) = 1, 'Raimundo quer';
  assert privado.concluir_chuva(casa, t0, t0 + interval '2 hours', 'Chuva chegando', 'A previsão indica chuva a partir das 15h.') >= 1, 'avisa';
  assert (select count(*) from pg_temp.avisos('33333333-3333-3333-3333-333333333333', 'chuva')) = 1
     and (select count(*) from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'chuva')) = 0,
    'no celular, só Raimundo (os outros não ligaram)';
  assert exists (select 1 from public.notificacoes where tipo = 'chuva' and so_app
                 and user_id = '11111111-1111-1111-1111-111111111111'), 'os outros veem na caixa do app (015)';
  assert (select url from pg_temp.avisos('33333333-3333-3333-3333-333333333333', 'chuva') limit 1) = '#/guarda-chuva';
  assert privado.concluir_chuva(casa, t0 + interval '1 hour', t0 + interval '4 hours', 'x', 'y') = 0, 'mesma chuva: não repete';
  assert privado.concluir_chuva(casa, t0 + interval '6 hours', t0 + interval '7 hours', 'x', 'y') = 0, 'até 3 h depois do fim (4h + 3h): ainda a mesma, e o fim vai para 7h';
  assert privado.concluir_chuva(casa, t0 + interval '9 hours', t0 + interval '10 hours', 'x', 'y') = 0, '7h + 3h = 10h: ainda a mesma';
  assert privado.concluir_chuva(casa, t0 + interval '14 hours', t0 + interval '15 hours', 'Chuva chegando', 'outra') >= 1, 'mais de 3 h sem chuva: chuva nova, avisa';
  update public.casas set latitude = null, longitude = null where id = casa;
  assert not exists (select 1 from privado.chuva_casas()), 'casa sem localização: não dá para olhar a previsão';
  update public.casas set latitude = -23.69, longitude = -46.56 where id = casa;
  delete from public.preferencias_aviso;
  delete from privado.alertas;
  delete from public.notificacoes;
end $$;

\echo '7. modo ao vivo: só o dono, só placa real, leituras à parte'
do $$
declare
  real_ uuid := '5f477ace-291d-43dd-8ee5-0eed82cadc78';
  sim uuid := '457c1568-1be3-41d3-87e8-43efeb9b38b5';
  tok text := 'ha_' || repeat('a', 64);
  r jsonb;
  v jsonb;
  antes bigint;
  t_agora bigint := extract(epoch from now())::bigint;
  solo uuid;
begin
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  begin
    perform public.iniciar_ao_vivo(real_, 'montagem', 30);
    raise exception 'Evelyn não podia ligar o modo ao vivo';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  begin
    perform public.iniciar_ao_vivo(sim, 'montagem', 30);
    raise exception 'placa simulada não tem modo ao vivo';
  exception when raise_exception then
    assert sqlerrm like 'O modo ao vivo é só para a placa real%', sqlerrm;
  end;
  begin
    perform public.iniciar_ao_vivo(real_, 'montagem', 500);
    raise exception 'aceitou 500 minutos';
  exception when raise_exception then
    assert sqlerrm like 'Escolha de 5 a 120 minutos%', sqlerrm;
  end;
  assert (public.config_dispositivo(tok) -> 'ao_vivo') = 'null'::jsonb, 'sem sessão: ao_vivo nulo';
  r := public.iniciar_ao_vivo(real_, 'montagem', 30);
  assert (r ->> 'motivo') = 'montagem' and (r ->> 'restante_s')::int between 1795 and 1800 and (r ->> 'intervalo_s')::int = 5, r::text;
  assert (public.config_dispositivo(tok) -> 'ao_vivo' ->> 'motivo') = 'montagem', 'a placa vê a sessão no config';
  -- leituras: uma de antes da sessão (fila) e duas durante
  antes := (select count(*) from public.leituras);
  perform pg_temp.ninguem();
  v := public.registrar_leituras(tok, jsonb_build_array(
         jsonb_build_object('t', t_agora - 3600, 'v', jsonb_build_object('temp', 22.0, 'solo_cacto', 2100)),
         jsonb_build_object('t', t_agora - 5,    'v', jsonb_build_object('temp', 24.1, 'solo_cacto', 2790, 'sinal_wifi', -61)),
         jsonb_build_object('t', t_agora,        'v', jsonb_build_object('temp', 24.2, 'solo_cacto', 2805, 'sinal_wifi', -63))),
       'teste', 'real');
  assert (v ->> 'aceitas')::int = 8 and (v ->> 'ao_vivo_aceitas')::int = 6, v::text;
  assert (v -> 'ao_vivo' ->> 'motivo') = 'montagem', 'a resposta do envio também diz que é ao vivo';
  assert (select count(*) from public.leituras) = antes + 2, 'a de antes da sessão vai para o histórico';
  assert (select count(*) from public.leituras_ao_vivo) = 6, 'as do modo ao vivo ficam à parte';
  -- a tela
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  v := public.ao_vivo(real_, 120);
  assert (v -> 'sessao' ->> 'motivo') = 'montagem';
  select s -> 'ao_vivo' into r from jsonb_array_elements(v -> 'sensores') s where s ->> 'chave' = 'solo_cacto';
  assert jsonb_array_length(r) = 2 and (r -> 1 ->> 2)::numeric = 2805, r::text;
  -- calibração pelo assistente: recalcula também o ao vivo
  solo := (select id from public.sensores where dispositivo_id = real_ and chave = 'solo_cacto');
  perform public.calibrar_sensor(solo, 'seco', 2800, 'assistente');
  assert (select round(valor::numeric, 1) from public.leituras_ao_vivo where sensor_id = solo and bruto = 2805) = round(((2800 - 2805.0) / (2800 - 1250) * 100)::numeric, 1),
    'leitura ao vivo recalculada com o seco novo';
  assert (select metodo from public.calibracoes where sensor_id = solo order by id desc limit 1) = 'assistente';
  -- Evelyn não vê a tela
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  begin
    perform public.ao_vivo(real_, 120);
    raise exception 'Evelyn viu o ao vivo';
  exception when sqlstate '28000' then null;
  end;
  -- encerrar: o próximo envio volta ao histórico
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  update public.sessoes_ao_vivo set inicio = inicio - interval '10 minutes';   -- (o relógio da transação não anda)
  perform public.encerrar_ao_vivo(real_);
  assert (public.config_dispositivo(tok) -> 'ao_vivo') = 'null'::jsonb, 'encerrada';
  assert jsonb_array_length(public.sessoes_ao_vivo_casa('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', now() - interval '1 day')) = 1, 'o vigia vê a sessão';
  perform pg_temp.ninguem();
  update public.sessoes_ao_vivo set inicio = inicio - interval '10 minutes', fim = fim - interval '10 minutes';  -- encerrada há 10 min
  v := public.registrar_leituras(tok, jsonb_build_array(jsonb_build_object('t', t_agora + 60, 'v', jsonb_build_object('temp', 24.5))), 'teste', 'real');
  assert (v ->> 'ao_vivo_aceitas')::int = 0 and (v -> 'ao_vivo') = 'null'::jsonb, v::text;
end $$;
reset role;
do $$ begin
  update public.sensores set calib_seco = 2800, calib_molhado = 1250, calib_padrao = true
  where dispositivo_id = '5f477ace-291d-43dd-8ee5-0eed82cadc78' and chave = 'solo_cacto';
end $$;

\echo '8. mapa do Wi-Fi: quem vê, quem mexe e o ponto medido no banco'
do $$
declare
  mapa uuid;
  real_ uuid := '5f477ace-291d-43dd-8ee5-0eed82cadc78';
  wifi uuid := (select id from public.sensores where dispositivo_id = '5f477ace-291d-43dd-8ee5-0eed82cadc78' and chave = 'sinal_wifi');
  r jsonb;
begin
  update public.projetos set estado = 'implementando', liberado_membros = false where chave = 'wifi';
  delete from public.leituras_ao_vivo;
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  execute 'set local role authenticated';
  insert into public.mapas_wifi (casa_id, nome, largura_m, altura_m, roteador_x, roteador_y)
  values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'Térreo', 12, 8, 2, 2) returning id into mapa;
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  assert (select count(*) from public.mapas_wifi) = 1, 'Evelyn vê (implementando)';
  update public.mapas_wifi set nome = 'mexi' where id = mapa;
  assert (select nome from public.mapas_wifi where id = mapa) = 'Térreo', 'Evelyn não mexe (projeto de ESP32)';
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  assert (select count(*) from public.mapas_wifi) = 0, 'Raimundo não vê';
  execute 'reset role';
  -- sem leituras ao vivo: recusa
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  begin
    perform public.salvar_ponto_wifi(mapa, 5, 4, real_, 20);
    raise exception 'gravou ponto sem leitura';
  exception when raise_exception then
    assert sqlerrm like 'Ainda não chegaram leituras do sinal%', sqlerrm;
  end;
  insert into public.leituras_ao_vivo (sensor_id, medido_em, valor) values
    (wifi, now() - interval '12 seconds', -70), (wifi, now() - interval '7 seconds', -66), (wifi, now() - interval '2 seconds', -67),
    (wifi, now() - interval '200 seconds', -40);
  r := public.salvar_ponto_wifi(mapa, 5, 4, real_, 20);
  assert (r ->> 'rssi')::numeric = -67 and (r ->> 'n')::int = 3 and r ->> 'origem' = 'real', r::text;
  begin
    perform public.salvar_ponto_wifi(mapa, 50, 4, real_, 20);
    raise exception 'aceitou ponto fora da planta';
  exception when raise_exception then
    assert sqlerrm = 'O ponto fica fora da planta.';
  end;
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  begin
    perform public.salvar_ponto_wifi(mapa, 5, 4, real_, 20);
    raise exception 'Evelyn gravou ponto';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.ninguem();
  delete from public.mapas_wifi;
  delete from public.leituras_ao_vivo;
end $$;

\echo '9. ar do quarto: placa, painel e aviso de CO₂ alto'
do $$
declare
  r jsonb;
  disp uuid;
  co2 uuid;
  n public.notificacoes;
begin
  update public.projetos set estado = 'implementando', liberado_membros = false where chave = 'co2';
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  begin
    perform public.criar_dispositivo_ar('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'Ar', 'simulado');
    raise exception 'Evelyn criou placa';
  exception when raise_exception then
    assert sqlerrm like 'Só o dono%';
  end;
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  r := public.criar_dispositivo_ar('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', 'Ar do quarto', 'simulado');
  disp := (r ->> 'id')::uuid;
  assert (select count(*) from public.sensores where dispositivo_id = disp) = 6, 'CO₂, temperatura, umidade + 3 de saúde';
  assert (select count(*) from public.sensores where dispositivo_id = disp and projeto = 'co2') = 3, 'os do ar são do projeto co2';
  assert (select intervalo_s from public.dispositivos where id = disp) = 300, 'a placa do ar lê de 5 em 5 minutos';
  assert not exists (select 1 from jsonb_array_elements(public.painel_estacao('65d5bf7b-99b3-4d2b-a0ac-cd187337f532') -> 'sensores') s
                     where (s ->> 'dispositivo_id')::uuid = disp), 'a temperatura do quarto não entra na Estação';
  co2 := (select id from public.sensores where dispositivo_id = disp and chave = 'co2');
  insert into public.leituras (sensor_id, medido_em, valor, origem) values
    (co2, now() - interval '13 minutes', 1650, 'simulado'), (co2, now() - interval '3 minutes', 1720, 'simulado');
  r := public.painel_ar('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
  assert (select (x -> 'sensores' -> 'co2' -> 'ultima' ->> 'valor')::numeric from jsonb_array_elements(r -> 'placas') x
          where (x ->> 'id')::uuid = disp) = 1720, r::text;
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  begin
    perform public.painel_ar('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
    raise exception 'Raimundo viu o ar';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.ninguem();
  -- fictício: só o dono, e só se ele ligou o aviso de CO₂
  assert privado.vigiar_ar() = 1, 'ninguém ligou o aviso de CO₂: o dono vê só no app (015)';
  assert not exists (select 1 from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'ar')), 'nada no celular';
  assert exists (select 1 from public.notificacoes where tipo = 'ar' and so_app), 'mas está na caixa do app';
  delete from privado.alertas;
  insert into public.preferencias_aviso (user_id, ar) values ('11111111-1111-1111-1111-111111111111', true), ('22222222-2222-2222-2222-222222222222', true);
  assert privado.vigiar_ar() = 1, 'só o dono (dado fictício)';
  select * into n from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'ar');
  assert n.titulo = 'Fictício · CO₂ alto: 1.720 ppm' and n.ficticio, n.titulo;
  assert n.corpo = 'A placa “Ar do quarto” mede acima de 1.400 ppm há pelo menos 15 minutos. Abra a porta ou a janela por alguns minutos.', n.corpo;
  assert privado.vigiar_ar() = 0, 'alerta aceso: não repete';
  insert into public.leituras (sensor_id, medido_em, valor, origem) values (co2, now() - interval '1 minute', 950, 'simulado');
  perform privado.vigiar_ar();
  assert not exists (select 1 from privado.alertas where tipo = 'ar'), 'baixou de 1.000: rearma';
  delete from public.preferencias_aviso;
  delete from public.notificacoes;
  delete from public.dispositivos where id = disp;
end $$;

\echo '10. plano grátis: médias por hora e o painel de uso'
do $$
declare
  s uuid := (select id from public.sensores where dispositivo_id = '5f477ace-291d-43dd-8ee5-0eed82cadc78' and chave = 'temp');
  -- começo de um bloco de 2 horas do horário de Brasília (como os pontos da série),
  -- para o teste não depender da hora em que roda
  h0 timestamptz := date_bin('2 hours', now() - interval '100 days', timestamptz '2000-01-01 03:00:00+00');
  r jsonb;
  antes bigint;
begin
  insert into public.leituras (sensor_id, medido_em, valor, origem) values
    (s, h0 + interval '5 minutes', 20, 'real'), (s, h0 + interval '15 minutes', 22, 'real'),
    (s, h0 + interval '25 minutes', 24, 'real'), (s, h0 + interval '65 minutes', 30, 'real');
  antes := (select count(*) from public.leituras);
  r := privado.compactar_leituras(2);       -- lote pequeno: parte a primeira hora ao meio
  assert (r ->> 'leituras')::int = 2;
  r := privado.compactar_leituras(100000);
  assert (select count(*) from public.leituras) = antes - 4, 'as quatro antigas saíram';
  assert (select n from public.leituras_hora where sensor_id = s and hora = h0) = 3, 'hora partida em dois lotes: somada';
  assert (select round(media::numeric, 3) from public.leituras_hora where sensor_id = s and hora = h0) = 22.000;
  assert (select minimo || '-' || maximo from public.leituras_hora where sensor_id = s and hora = h0) = '20-24';
  -- a série junta médias antigas e leituras novas
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  r := public.serie_leituras(s, h0 - interval '1 hour', h0 + interval '3 hours', 120);
  assert jsonb_array_length(r -> 'pontos') = 1 and (r -> 'pontos' -> 0 ->> 4)::int = 4, r::text;
  assert (r -> 'pontos' -> 0 ->> 1)::numeric = 24.000, 'média ponderada: (22×3 + 30) / 4';
  r := public.uso_do_plano('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
  assert (r ->> 'banco_bytes')::bigint > 0 and (r ->> 'limite_bytes')::bigint = 524288000 and (r -> 'funcao' ->> 'limite_mes')::int = 500000, r::text;
  assert (r -> 'compactacao' ->> 'leituras')::int = 2, 'última compactação registrada';
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  begin
    perform public.uso_do_plano('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
    raise exception 'Evelyn viu o uso do plano';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.ninguem();
  -- cada vez que o banco acorda a função, conta
  delete from privado.uso_diario;
  perform privado.acordar_notificador('teste');
  perform privado.acordar_notificador('teste');
  assert (select n from privado.uso_diario where dia = current_date and chave = 'funcao') = 2;
end $$;

\echo '11. relatório do mês: cada um vê o que pode, e o aviso do dia 1'
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  mes date := date_trunc('month', pg_temp.agora_local() - interval '1 month')::date;
  ini timestamptz := mes::timestamp at time zone 'America/Sao_Paulo';
  r jsonb;
  n public.notificacoes;
begin
  update public.projetos set estado = 'ativo', liberado_membros = true where chave in ('banho', 'encomendas');
  update public.projetos set estado = 'implementando', liberado_membros = false where chave in ('cacto', 'estacao', 'internet', 'vigia');
  update public.projetos set config = config || '{"limiar_rega": 15}' where chave = 'cacto';
  insert into public.banhos (casa_id, chuveiro_id, ligado_por, ligado_em, desligado_em) values
    (casa, 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '33333333-3333-3333-3333-333333333333', ini + interval '3 days', ini + interval '3 days 12 minutes'),
    (casa, 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '22222222-2222-2222-2222-222222222222', ini + interval '4 days', ini + interval '4 days 20 minutes'),
    (casa, 'deb1b2dc-ea00-4d9c-9da8-ed4ce245ce39', '33333333-3333-3333-3333-333333333333', ini + interval '5 days', ini + interval '5 days 16 minutes');
  insert into public.encomendas (casa_id, criado_por, descricao, previsao_inicio, previsao_fim, recebida_em, recebida_por) values
    (casa, '11111111-1111-1111-1111-111111111111', 'Livro', mes + 2, mes + 4, ini + interval '3 days 10 hours', '11111111-1111-1111-1111-111111111111'),
    (casa, '22222222-2222-2222-2222-222222222222', 'Tapete', mes + 2, mes + 3, ini + interval '6 days 10 hours', '22222222-2222-2222-2222-222222222222');
  -- Raimundo (membro): banho e encomendas, sem plantas e sem estação
  r := privado.relatorio('33333333-3333-3333-3333-333333333333', casa, mes);
  assert r ->> 'mes' = to_char(mes, 'YYYY-MM') and (r ->> 'completo')::boolean, r::text;
  assert (r -> 'secoes' -> 'banho' ->> 'banhos')::int = 3 and (r -> 'secoes' -> 'banho' -> 'voce' ->> 'banhos')::int = 2
     and (r -> 'secoes' -> 'banho' -> 'voce' ->> 'minutos_medio')::numeric = 14.0, r -> 'secoes' -> 'banho';
  assert (r -> 'secoes' -> 'encomendas' ->> 'recebidas')::int = 2 and (r -> 'secoes' -> 'encomendas' ->> 'no_prazo')::int = 1
     and (r -> 'secoes' -> 'encomendas' ->> 'atrasadas')::int = 1, r -> 'secoes' -> 'encomendas';
  assert not (r -> 'secoes' ? 'plantas') and not (r -> 'secoes' ? 'estacao') and not (r -> 'secoes' ? 'vigia'), 'Raimundo não vê os de ESP32';
  -- Cristiano (dono): vê tudo, com a origem de cada parte. O cacto tem
  -- leituras reais neste mês (uma rega: duas subidas seguidas contam uma vez)
  insert into public.leituras (sensor_id, medido_em, valor, bruto, origem)
  select (select id from public.sensores where dispositivo_id = '5f477ace-291d-43dd-8ee5-0eed82cadc78' and chave = 'solo_cacto'),
         ini + interval '10 days' + k * interval '10 minutes', v, null, 'real'
  from unnest(array[30, 29, 14, 13, 70, 85, 84, 83]::float8[]) with ordinality as x (v, k);
  r := privado.relatorio('11111111-1111-1111-1111-111111111111', casa, mes);
  assert r -> 'secoes' ? 'plantas' and r -> 'secoes' ? 'estacao' and r -> 'secoes' ? 'vigia', r::text;
  assert (select x ->> 'origem' = 'real' and (x ->> 'regas')::int = 1 and (x ->> 'leituras')::int = 8
                 and (x ->> 'horas_abaixo')::numeric = round(2 * 600 / 3600.0, 1)
          from jsonb_array_elements(r -> 'secoes' -> 'plantas') x where x ->> 'projeto' = 'cacto'), r -> 'secoes' -> 'plantas';
  assert (select x ->> 'origem' from jsonb_array_elements(r -> 'secoes' -> 'plantas') x where x ->> 'projeto' = 'babosa') = 'simulado', 'babosa: só a simulada';
  assert r -> 'secoes' -> 'estacao' -> 'temperatura' ->> 'origem' = 'simulado';
  assert (select count(*) from jsonb_array_elements(r -> 'secoes' -> 'vigia')) = 2, 'as duas placas no vigia';
  -- o resumo do aviso só usa dado real e o uso do app
  assert privado.resumo_relatorio(r) = 'Em ' || privado.nome_mes(mes) || ': 1 rega, 3 banhos e 2 encomendas.', privado.resumo_relatorio(r);
  assert privado.resumo_relatorio('{"nome_mes":"março","secoes":{}}') = 'O resumo do mês está pronto no app.';
  assert privado.resumo_relatorio('{"nome_mes":"março","secoes":{"internet":{"origem":"real","horas_observadas":720,"horas_fora":6},"banho":{"banhos":1}}}')
       = 'Em março: internet no ar 99,2% (714 de 720 horas) e 1 banho.';
  -- o app: morador vê o próprio; estranho não
  perform pg_temp.como('33333333-3333-3333-3333-333333333333');
  assert (public.relatorio_mes(casa, mes) -> 'secoes' -> 'banho' -> 'voce' ->> 'banhos')::int = 2;
  perform pg_temp.como('44444444-4444-4444-4444-444444444444');
  begin
    perform public.relatorio_mes(casa, mes);
    raise exception 'estranho viu o relatório';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.ninguem();
  -- aviso do dia 1 (Evelyn desligou)
  insert into public.preferencias_aviso (user_id, relatorio) values ('22222222-2222-2222-2222-222222222222', false);
  assert privado.enviar_relatorios(mes) = 3, 'os três (desde o 015, quem desligou vê só no app)';
  assert not exists (select 1 from pg_temp.avisos('22222222-2222-2222-2222-222222222222', 'relatorio')), 'Evelyn: nada no celular';
  assert exists (select 1 from public.notificacoes where tipo = 'relatorio' and so_app
                 and user_id = '22222222-2222-2222-2222-222222222222'), 'Evelyn: na caixa do app';
  select * into n from pg_temp.avisos('33333333-3333-3333-3333-333333333333', 'relatorio');
  assert n.titulo = 'Relatório de ' || privado.nome_mes(mes) || ' · São Bernardo' and n.url = '#/relatorio/' || to_char(mes, 'YYYY-MM'), n.titulo || ' ' || n.url;
  assert not exists (select 1 from pg_temp.avisos('11111111-1111-1111-1111-111111111111', 'relatorio') where ficticio), 'relatório não sai como fictício';
  delete from public.preferencias_aviso;
  delete from public.notificacoes;
  delete from public.encomendas;
  delete from public.banhos where ligado_em >= ini and ligado_em < ini + interval '1 month';
end $$;

\echo '12. INMET: token só do dono, estações pendentes e leituras'
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  t1 bigint := extract(epoch from date_trunc('hour', now()) - interval '3 hours')::bigint;
  r jsonb;
begin
  delete from privado.config where chave like 'inmet%';
  delete from public.oficiais_leituras;
  update public.projetos set config = config - 'inmet_estacao', estado = 'implementando' where chave = 'estacao';
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  begin
    perform public.definir_token_inmet(casa, 'abcdefgh12345');
    raise exception 'Evelyn gravou token';
  exception when sqlstate '28000' then null;
  end;
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  begin
    perform public.definir_token_inmet(casa, 'tem espaço e <tags>');
    raise exception 'aceitou token estranho';
  exception when raise_exception then null;
  end;
  perform public.definir_token_inmet(casa, 'abcdefgh12345');
  assert not exists (select 1 from privado.inmet_pendentes()), 'sem estação escolhida: nada';
  perform public.configurar_projetos(casa, '[{"chave":"estacao","config":{"inmet_estacao":"A771"}}]');
  assert (select estacao from privado.inmet_pendentes()) = 'A771';
  assert (select desde between now() - interval '30 days 1 minute' and now() - interval '29 days' from privado.inmet_pendentes()), 'primeira vez: 30 dias';
  assert privado.gravar_oficiais('A771', jsonb_build_array(
           jsonb_build_object('t', t1, 'temperatura', 23.4, 'umidade', 71, 'pressao', 924.1, 'chuva', 0),
           jsonb_build_object('t', t1 + 3600, 'temperatura', 22.9, 'umidade', null, 'pressao', 924.4, 'chuva', 0.2))) = 2;
  assert privado.gravar_oficiais('A771', jsonb_build_array(jsonb_build_object('t', t1 + 3600, 'temperatura', 23.0, 'pressao', 924.4))) = 1,
    'regravar a mesma hora atualiza';
  r := public.dados_oficiais(casa, now() - interval '400 days');
  assert r ->> 'estacao' = 'A771' and (r ->> 'tem_token')::boolean and r ->> 'token_fim' = '2345' and jsonb_array_length(r -> 'leituras') = 2, r::text;
  assert (r -> 'leituras' -> 1 ->> 1)::numeric = 23.0;
  perform pg_temp.como('22222222-2222-2222-2222-222222222222');
  r := public.dados_oficiais(casa, null);
  assert (r ->> 'tem_token')::boolean and r -> 'token_fim' = 'null'::jsonb, 'Evelyn não vê nem o fim do token';
  perform pg_temp.como('11111111-1111-1111-1111-111111111111');
  perform public.definir_token_inmet(casa, null);
  assert not exists (select 1 from privado.inmet_pendentes()), 'sem token: nada';
  perform pg_temp.ninguem();
  update public.projetos set config = config - 'inmet_estacao' where chave = 'estacao';
end $$;

\echo '13. rotinas e minuto()'
do $$
declare
  r jsonb;
begin
  delete from privado.rotinas;
  assert privado.rotina_pendente('teste', '2026-12-25');
  assert not privado.rotina_pendente('teste', '2026-12-25'), 'a mesma chave: uma vez só';
  assert privado.rotina_pendente('teste', '2026-12-26'), 'chave nova: de novo';
  r := privado.rotinas();
  assert jsonb_typeof(r) = 'object';
  perform privado.minuto();
  assert exists (select 1 from cron.job where jobname = 'rotinas-hora' and schedule = '23 * * * *');
  assert exists (select 1 from cron.job where jobname = 'vigiar-ar' and schedule = '*/5 * * * *');
end $$;

\echo 'OK: todos os testes do 014 passaram.'
rollback;
