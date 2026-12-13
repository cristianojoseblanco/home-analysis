-- =====================================================================
-- 008 · Projetos e acesso (dono, admin, membro)
-- Depende do 001 ao 007.
--
-- Quem vê e mexe em quê:
--   • Dono (Cristiano): vê e mexe em tudo, inclusive "em breve" e "parado".
--     É o único que muda o estado de um projeto e o único que mexe em
--     ESP32 e automações.
--   • Admin (Evelyn): vê os projetos "ativo" e "implementando" e mexe em
--     tudo que não seja ESP32/automação (regras do quarto, chuveiros,
--     moradores, liberar cards para a casa).
--   • Membro (resto da casa): vê só projetos "ativo" que foram liberados
--     para a casa.
--
-- A regra vale no banco, não só no app: quem não pode ver um projeto
-- também não consegue ler nem gravar os dados dele.
--
-- O dono de cada casa passa a ser o primeiro admin que entrou nela
-- (quem criou a casa). A consulta no fim mostra quem ficou como dono.
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Dono da casa
-- ---------------------------------------------------------------------
alter table public.casas add column dono_id uuid references public.perfis (id);

update public.casas c
set dono_id = (
  select m.user_id from public.moradores m
  where m.casa_id = c.id and m.papel = 'admin'
  order by m.entrou_em, m.user_id
  limit 1
);

create function privado.eh_dono(p_casa uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.casas c
    where c.id = p_casa and c.dono_id = (select auth.uid())
  );
$$;
grant execute on function privado.eh_dono(uuid) to authenticated;

-- Casas novas: quem cria é o dono.
create or replace function public.criar_casa(p_nome text, p_cidade text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'É preciso estar logado.';
  end if;
  insert into public.casas (nome, cidade, dono_id) values (p_nome, p_cidade, (select auth.uid())) returning id into v_casa;
  insert into public.moradores (casa_id, user_id, papel) values (v_casa, (select auth.uid()), 'admin');
  return v_casa;
end;
$$;


-- ---------------------------------------------------------------------
-- 2. Projetos de cada casa
--    (nome e imagem ficam no app; aqui fica estado e quem pode ver)
-- ---------------------------------------------------------------------
create type public.estado_projeto as enum ('ativo', 'implementando', 'em_breve', 'parado');

create table public.projetos (
  casa_id          uuid not null references public.casas (id) on delete cascade,
  chave            text not null check (chave ~ '^[a-z0-9_]{2,40}$'),
  estado           public.estado_projeto not null default 'em_breve',
  automacao        boolean not null default false,  -- ESP32/automação: só o dono mexe
  liberado_membros boolean not null default false,  -- aparece para o resto da casa
  atualizado_em    timestamptz not null default now(),
  primary key (casa_id, chave)
);

-- Pode ver o projeto (e os dados dele)?
create function privado.ve_projeto(p_casa uuid, p_chave text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when privado.eh_dono(p_casa) then true
    when not privado.eh_morador(p_casa) then false
    when privado.eh_admin(p_casa) then exists (
      select 1 from public.projetos p
      where p.casa_id = p_casa and p.chave = p_chave and p.estado in ('ativo', 'implementando'))
    else exists (
      select 1 from public.projetos p
      where p.casa_id = p_casa and p.chave = p_chave and p.estado = 'ativo' and p.liberado_membros)
  end;
$$;
grant execute on function privado.ve_projeto(uuid, text) to authenticated;

alter table public.projetos enable row level security;
create policy "ver projetos permitidos" on public.projetos
  for select to authenticated using (privado.ve_projeto(casa_id, chave));
-- (mudanças: só pelas funções abaixo)
grant select on public.projetos to authenticated;
revoke all on public.projetos from anon;

-- Os quatro projetos que já funcionam: ativos, ainda não liberados.
insert into public.projetos (casa_id, chave, estado)
select c.id, k.chave, 'ativo'
from public.casas c
cross join (values ('fora'), ('quarto'), ('encomendas'), ('banho')) as k (chave)
on conflict do nothing;


-- ---------------------------------------------------------------------
-- 3. Ações do app
-- ---------------------------------------------------------------------

-- O app do dono registra os cards novos do catálogo (entram "em breve").
create function public.sincronizar_projetos(p_casa uuid, p_itens jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono da casa registra projetos.';
  end if;
  insert into public.projetos (casa_id, chave, estado, automacao)
  select p_casa, i ->> 'chave',
         coalesce((i ->> 'estado')::public.estado_projeto, 'em_breve'),
         coalesce((i ->> 'automacao')::boolean, false)
  from jsonb_array_elements(p_itens) as i
  on conflict (casa_id, chave) do update set automacao = excluded.automacao;
end;
$$;

-- Mudar o estado: só o dono.
create function public.definir_estado_projeto(p_casa uuid, p_chave text, p_estado public.estado_projeto)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono da casa muda o estado dos projetos.';
  end if;
  update public.projetos set estado = p_estado, atualizado_em = now()
  where casa_id = p_casa and chave = p_chave;
  if not found then
    raise exception 'Projeto não encontrado.';
  end if;
end;
$$;

-- Liberar para a casa: dono sempre; admin só se não for automação.
create function public.liberar_projeto(p_casa uuid, p_chave text, p_liberado boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_automacao boolean;
begin
  select automacao into v_automacao from public.projetos
  where casa_id = p_casa and chave = p_chave and privado.ve_projeto(casa_id, chave);
  if v_automacao is null then
    raise exception 'Projeto não encontrado.';
  end if;
  if not (privado.eh_dono(p_casa) or privado.eh_admin(p_casa)) then
    raise exception 'Só admins liberam projetos para a casa.';
  end if;
  if v_automacao and not privado.eh_dono(p_casa) then
    raise exception 'Projetos de ESP32 e automação só o dono da casa libera.';
  end if;
  update public.projetos set liberado_membros = p_liberado, atualizado_em = now()
  where casa_id = p_casa and chave = p_chave;
end;
$$;

revoke execute on function public.sincronizar_projetos(uuid, jsonb) from public, anon;
revoke execute on function public.definir_estado_projeto(uuid, text, public.estado_projeto) from public, anon;
revoke execute on function public.liberar_projeto(uuid, text, boolean) from public, anon;
grant  execute on function public.sincronizar_projetos(uuid, jsonb) to authenticated;
grant  execute on function public.definir_estado_projeto(uuid, text, public.estado_projeto) to authenticated;
grant  execute on function public.liberar_projeto(uuid, text, boolean) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Dados de cada projeto seguem o acesso ao projeto
--    • Leitura: regra "restritiva" que se soma às regras que já existem.
--    • Gravação: gatilho que vale também para as funções do app
--      (ligar chuveiro, responder SOS etc.). Tarefas automáticas do banco,
--      sem usuário logado, passam normalmente.
-- ---------------------------------------------------------------------
create function privado.exigir_projeto()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_casa uuid;
begin
  if (select auth.uid()) is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if v_linha ? 'casa_id' then
    v_casa := (v_linha ->> 'casa_id')::uuid;
  elsif v_linha ? 'comodo_id' then
    v_casa := privado.casa_do_comodo((v_linha ->> 'comodo_id')::uuid);
  elsif v_linha ? 'sos_id' then
    select s.casa_id into v_casa from public.pedidos_sos s where s.id = (v_linha ->> 'sos_id')::bigint;
  end if;
  if not privado.ve_projeto(v_casa, tg_argv[0]) then
    raise exception 'Esse projeto não está liberado para você.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Fora de casa
create policy "projeto liberado" on public.deslocamentos as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'fora'));
create policy "projeto liberado" on public.pedidos_sos as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'fora'));
create policy "projeto liberado" on public.respostas_sos as restrictive
  for select to authenticated using (
    exists (select 1 from public.pedidos_sos s where s.id = sos_id and privado.ve_projeto(s.casa_id, 'fora')));
create trigger exigir_projeto before insert or update or delete on public.deslocamentos
  for each row execute function privado.exigir_projeto('fora');
create trigger exigir_projeto before insert or update or delete on public.pedidos_sos
  for each row execute function privado.exigir_projeto('fora');
create trigger exigir_projeto before insert or update or delete on public.respostas_sos
  for each row execute function privado.exigir_projeto('fora');

-- Quarto
create policy "projeto liberado" on public.comodos as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'quarto'));
create policy "projeto liberado" on public.regras_comodo as restrictive
  for select to authenticated using (privado.ve_projeto(privado.casa_do_comodo(comodo_id), 'quarto'));
create policy "projeto liberado" on public.chamadas_ajuda as restrictive
  for select to authenticated using (privado.ve_projeto(privado.casa_do_comodo(comodo_id), 'quarto'));
create trigger exigir_projeto before insert or update or delete on public.comodos
  for each row execute function privado.exigir_projeto('quarto');
create trigger exigir_projeto before insert or update or delete on public.regras_comodo
  for each row execute function privado.exigir_projeto('quarto');
create trigger exigir_projeto before insert or update or delete on public.chamadas_ajuda
  for each row execute function privado.exigir_projeto('quarto');

-- Encomendas
create policy "projeto liberado" on public.encomendas as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'encomendas'));
create trigger exigir_projeto before insert or update or delete on public.encomendas
  for each row execute function privado.exigir_projeto('encomendas');

-- Banho
create policy "projeto liberado" on public.chuveiros as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'banho'));
create policy "projeto liberado" on public.banhos as restrictive
  for select to authenticated using (privado.ve_projeto(casa_id, 'banho'));
create trigger exigir_projeto before insert or update or delete on public.chuveiros
  for each row execute function privado.exigir_projeto('banho');
create trigger exigir_projeto before insert or update or delete on public.banhos
  for each row execute function privado.exigir_projeto('banho');


-- ---------------------------------------------------------------------
-- 5. Tempo real para os cards mudarem na hora
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.projetos;


-- ---------------------------------------------------------------------
-- 6. Conferência: quem ficou como dono de cada casa
-- ---------------------------------------------------------------------
select c.nome as casa, p.nome as dono
from public.casas c left join public.perfis p on p.id = c.dono_id
order by c.nome;
