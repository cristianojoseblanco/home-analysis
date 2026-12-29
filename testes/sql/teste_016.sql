-- Testes do supabase/016 no Postgres local (precisa do banco de teste com
-- 001–016 e de testes/sql/imitacoes_supabase.sql). Tudo numa transação
-- que é desfeita no fim: pode rodar quantas vezes quiser.
--   psql -h /tmp/pg -p 5499 -U postgres -v ON_ERROR_STOP=1 -f testes/sql/teste_016.sql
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
delete from public.preferencias_inicio;
delete from public.telefones;
-- Fora de casa: ativo, ainda não liberado para os membros
update public.projetos set estado = 'ativo', liberado_membros = false
where casa_id = '65d5bf7b-99b3-4d2b-a0ac-cd187337f532' and chave = 'fora';

\echo '1. Início: cada um os seus fixados e o seu modo fácil'
set local role authenticated;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
insert into public.preferencias_inicio (casa_id, fixados) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', array['banho', 'quarto']);
do $$
declare
  p public.preferencias_inicio;
begin
  select * into p from public.preferencias_inicio;
  assert p.fixados = array['banho', 'quarto'] and not p.modo_facil, 'Evelyn salvou os fixados (modo fácil começa desligado)';
  -- só o modo fácil muda; os fixados ficam
  update public.preferencias_inicio set modo_facil = true;
  select * into p from public.preferencias_inicio;
  assert p.modo_facil and p.fixados = array['banho', 'quarto'], 'modo fácil sem perder os fixados';
  begin
    insert into public.preferencias_inicio (user_id, casa_id, fixados)
    values ('11111111-1111-1111-1111-111111111111', '65d5bf7b-99b3-4d2b-a0ac-cd187337f532', array['banho']);
    raise exception 'Evelyn salvou o Início do Cristiano';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.preferencias_inicio set fixados = array['Banho; drop table x'];
    raise exception 'chave estranha passou';
  exception when check_violation then null;
  end;
end $$;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
begin
  assert not exists (select 1 from public.preferencias_inicio), 'Cristiano não vê o Início da Evelyn';
end $$;
select pg_temp.como('44444444-4444-4444-4444-444444444444');
do $$
begin
  insert into public.preferencias_inicio (casa_id, fixados) values ('65d5bf7b-99b3-4d2b-a0ac-cd187337f532', array['banho']);
  raise exception 'estranho salvou o Início numa casa que não é dele';
exception when insufficient_privilege then null;
end $$;

\echo '2. Telefones: cada um cadastra e vê só o seu'
select pg_temp.como('11111111-1111-1111-1111-111111111111');
insert into public.telefones (telefone) values ('+5511912345678');
select pg_temp.como('22222222-2222-2222-2222-222222222222');
insert into public.telefones (telefone) values ('+5511987654321');
select pg_temp.como('33333333-3333-3333-3333-333333333333');
insert into public.telefones (telefone) values ('+5511955554444');
do $$
begin
  assert (select count(*) from public.telefones) = 1, 'Raimundo vê só o dele';
  assert (select telefone from public.telefones) = '+5511955554444', 'o número do Raimundo';
  begin
    insert into public.telefones (telefone) values ('(11) 91234-5678');
    raise exception 'número fora do formato passou';
  exception when check_violation or unique_violation then null;
  end;
  begin
    insert into public.telefones (user_id, telefone) values ('22222222-2222-2222-2222-222222222222', '+5511900000000');
    raise exception 'Raimundo cadastrou o telefone da Evelyn';
  exception when insufficient_privilege or unique_violation then null;
  end;
  update public.telefones set telefone = '+5511955550000';
  assert (select telefone from public.telefones) = '+5511955550000', 'Raimundo muda o dele';
end $$;
-- formato: só +, código do país e número
reset role;
do $$
begin
  begin
    insert into public.telefones (user_id, telefone) values ('44444444-4444-4444-4444-444444444444', '+55 11 91234-5678');
    raise exception 'número com espaço passou';
  exception when check_violation then null;
  end;
  begin
    insert into public.telefones (user_id, telefone) values ('44444444-4444-4444-4444-444444444444', '+0123456789');
    raise exception 'código de país 0 passou';
  exception when check_violation then null;
  end;
end $$;

\echo '3. Contatos do SOS: os outros que veem o Fora de casa'
set local role authenticated;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
declare
  casa uuid := '65d5bf7b-99b3-4d2b-a0ac-cd187337f532';
  nomes text[];
begin
  select array_agg(nome order by nome) into nomes from public.contatos_sos(casa);
  -- Raimundo tem telefone, mas não vê o Fora de casa (não liberado): fica de fora
  assert nomes = array['Evelyn'], format('Cristiano: só a Evelyn (veio %s)', nomes);
  assert (select telefone from public.contatos_sos(casa)) = '+5511987654321', 'o número da Evelyn';
end $$;
select pg_temp.como('22222222-2222-2222-2222-222222222222');
do $$
begin
  -- o dono entra mesmo sem estar na lista de moradores como membro comum
  assert (select array_agg(nome) from public.contatos_sos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532')) = array['Cristiano'],
    'Evelyn: o Cristiano, sem ela mesma';
end $$;
select pg_temp.como('33333333-3333-3333-3333-333333333333');
do $$
begin
  perform * from public.contatos_sos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
  raise exception 'Raimundo viu contatos sem ver o Fora de casa';
exception when sqlstate '28000' then null;
end $$;
-- liberado para os membros: o Raimundo passa a ver e a ser visto
reset role;
update public.projetos set liberado_membros = true
where casa_id = '65d5bf7b-99b3-4d2b-a0ac-cd187337f532' and chave = 'fora';
set local role authenticated;
do $$
begin
  assert (select array_agg(nome order by nome) from public.contatos_sos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532'))
    = array['Cristiano', 'Evelyn'], 'Raimundo: Cristiano e Evelyn';
end $$;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
begin
  assert (select count(*) from public.contatos_sos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532')) = 2, 'Cristiano: agora o Raimundo também';
end $$;
select pg_temp.como('44444444-4444-4444-4444-444444444444');
do $$
begin
  perform * from public.contatos_sos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532');
  raise exception 'estranho viu os telefones da casa';
exception when sqlstate '28000' then null;
end $$;
-- quem apaga o número some da lista
select pg_temp.como('22222222-2222-2222-2222-222222222222');
delete from public.telefones;
select pg_temp.como('11111111-1111-1111-1111-111111111111');
do $$
begin
  assert (select array_agg(nome) from public.contatos_sos('65d5bf7b-99b3-4d2b-a0ac-cd187337f532')) = array['raimundo'],
    'Evelyn apagou o número: sai da lista';
end $$;
reset role;
select pg_temp.ninguem();

\echo '4. permissões'
do $$
begin
  assert not has_function_privilege('anon', 'public.contatos_sos(uuid)', 'execute'), 'anon: contatos';
  assert has_function_privilege('authenticated', 'public.contatos_sos(uuid)', 'execute'), 'logado: contatos';
  assert not has_table_privilege('anon', 'public.telefones', 'select'), 'anon: telefones';
  assert not has_table_privilege('anon', 'public.preferencias_inicio', 'select'), 'anon: início';
  assert (select relrowsecurity from pg_class where oid = 'public.telefones'::regclass), 'RLS nos telefones';
  assert (select relrowsecurity from pg_class where oid = 'public.preferencias_inicio'::regclass), 'RLS no início';
end $$;

\echo 'OK: todos os testes do 016 passaram.'
rollback;
