-- Home Analysis — 016: o Início do jeito de cada um e o SOS sem internet
--
-- 1. preferencias_inicio: os projetos que cada pessoa fixou no Início e o
--    modo fácil (botões grandes só para o essencial), por casa. Só a própria
--    pessoa vê e muda.
-- 2. telefones: o celular de cada pessoa, que ela mesma cadastra (ou apaga).
--    Só ela vê a tabela. Quem mora com ela e vê o Fora de casa recebe o número
--    por contatos_sos(), e o app guarda no aparelho, para ligar ou mandar SMS
--    quando o SOS não sai por falta de internet.
--
-- Rode depois do 015, no SQL Editor do Supabase. Tudo com RLS.

-- ---------------------------------------------------------------------
-- 1. Início: projetos fixados e modo fácil
-- ---------------------------------------------------------------------
create table public.preferencias_inicio (
  user_id       uuid not null default auth.uid() references public.perfis (id) on delete cascade,
  casa_id       uuid not null references public.casas (id) on delete cascade,
  fixados       text[] not null default '{}'
                check (cardinality(fixados) <= 100 and array_to_string(fixados, ',') ~ '^[a-z0-9_,]*$'),
  modo_facil    boolean not null default false,
  atualizado_em timestamptz not null default now(),
  primary key (user_id, casa_id)
);
alter table public.preferencias_inicio enable row level security;
create policy "vejo meu início" on public.preferencias_inicio
  for select to authenticated using (user_id = (select auth.uid()));
create policy "salvo meu início" on public.preferencias_inicio
  for insert to authenticated with check (user_id = (select auth.uid()) and privado.eh_morador(casa_id));
create policy "mudo meu início" on public.preferencias_inicio
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and privado.eh_morador(casa_id));
create policy "apago meu início" on public.preferencias_inicio
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.preferencias_inicio from anon;
grant select, insert, update, delete on public.preferencias_inicio to authenticated;


-- ---------------------------------------------------------------------
-- 2. Telefones para o SOS sem internet
-- ---------------------------------------------------------------------
-- Sempre no formato internacional (+55 11 9…), sem espaços: o app normaliza.
create table public.telefones (
  user_id       uuid primary key default auth.uid() references public.perfis (id) on delete cascade,
  telefone      text not null check (telefone ~ '^\+[1-9][0-9]{9,14}$'),
  atualizado_em timestamptz not null default now()
);
alter table public.telefones enable row level security;
create policy "vejo meu telefone" on public.telefones
  for select to authenticated using (user_id = (select auth.uid()));
create policy "cadastro meu telefone" on public.telefones
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "mudo meu telefone" on public.telefones
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "apago meu telefone" on public.telefones
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.telefones from anon;
grant select, insert, update, delete on public.telefones to authenticated;

-- Para quem o SOS da pessoa iria: os outros moradores da casa que veem o Fora
-- de casa e cadastraram o celular. Só para quem também vê o Fora de casa.
create function public.contatos_sos(p_casa uuid)
returns table (user_id uuid, nome text, telefone text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not privado.eh_morador(p_casa) or not privado.ve_projeto(p_casa, 'fora') then
    raise exception 'Sem acesso ao Fora de casa desta casa.' using errcode = '28000';
  end if;
  return query
    select u.id, privado.nome_de(u.id), t.telefone
    from (select m.user_id as id from public.moradores m where m.casa_id = p_casa
          union
          select c.dono_id from public.casas c where c.id = p_casa) u
    join public.telefones t on t.user_id = u.id
    where u.id <> (select auth.uid())
      and privado.ve_projeto_de(u.id, p_casa, 'fora')
    order by 2;
end;
$$;
revoke execute on function public.contatos_sos(uuid) from public, anon;
grant execute on function public.contatos_sos(uuid) to authenticated;
