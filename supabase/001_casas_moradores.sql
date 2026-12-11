-- =====================================================================
-- 001 · Casas, perfis e moradores
-- Home Analysis · Supabase (sa-east-1)
--
-- O que este arquivo cria:
--   • casas       — São Bernardo, São Paulo...
--   • perfis      — um por pessoa (ligado ao login do Supabase Auth)
--   • moradores   — quem participa de cada casa, com papel admin/membro
--                   e a opção "compartilhar minhas saídas e chegadas"
--   • funções de apoio para as regras de acesso (RLS)
--
-- Regras:
--   • Admin (Cristiano, Evelyn): acesso total à casa.
--   • Membro: vê a casa e os moradores; não altera configurações.
--   • Cada pessoa liga/desliga o próprio compartilhamento de deslocamentos.
--
-- Como aplicar: Supabase → SQL Editor → New query → colar tudo → Run.
-- Pode rodar uma vez só. Para mudar algo depois, criamos o 002, 003...
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Esquema privado para as funções de apoio
--    (fica fora da API pública: ninguém chama essas funções pelo app)
-- ---------------------------------------------------------------------
create schema if not exists privado;
grant usage on schema privado to authenticated;


-- ---------------------------------------------------------------------
-- 2. Tabelas
-- ---------------------------------------------------------------------
create type public.papel_casa as enum ('admin', 'membro');

create table public.casas (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null,
  cidade     text,
  criada_em  timestamptz not null default now()
);

create table public.perfis (
  id         uuid primary key references auth.users (id) on delete cascade,
  nome       text not null,
  criado_em  timestamptz not null default now()
);

create table public.moradores (
  casa_id                   uuid not null references public.casas (id) on delete cascade,
  user_id                   uuid not null references public.perfis (id) on delete cascade,
  papel                     public.papel_casa not null default 'membro',
  compartilha_deslocamentos boolean not null default false,
  entrou_em                 timestamptz not null default now(),
  primary key (casa_id, user_id)
);

create index moradores_user_idx on public.moradores (user_id);


-- ---------------------------------------------------------------------
-- 3. Funções de apoio às regras (rodam com permissão elevada para
--    consultar "moradores" sem cair em recursão de RLS)
-- ---------------------------------------------------------------------
create function privado.eh_morador(p_casa uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.moradores m
    where m.casa_id = p_casa and m.user_id = (select auth.uid())
  );
$$;

create function privado.eh_admin(p_casa uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.moradores m
    where m.casa_id = p_casa and m.user_id = (select auth.uid()) and m.papel = 'admin'
  );
$$;

-- Duas pessoas dividem alguma casa? (para poder ver o nome uma da outra)
create function privado.divide_casa(p_outro uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.moradores eu
    join public.moradores outro on outro.casa_id = eu.casa_id
    where eu.user_id = (select auth.uid()) and outro.user_id = p_outro
  );
$$;

grant execute on function privado.eh_morador(uuid)  to authenticated;
grant execute on function privado.eh_admin(uuid)    to authenticated;
grant execute on function privado.divide_casa(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Perfil criado automaticamente no primeiro login
--    (nome vem do cadastro; se não houver, usa a parte antes do @)
-- ---------------------------------------------------------------------
create function privado.criar_perfil()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.perfis (id, nome)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'nome', ''), split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

create trigger ao_criar_usuario
  after insert on auth.users
  for each row execute function privado.criar_perfil();


-- ---------------------------------------------------------------------
-- 5. Ações que o app chama (RPC) — cada uma confere a permissão
-- ---------------------------------------------------------------------

-- Cria uma casa e coloca quem criou como admin.
create function public.criar_casa(p_nome text, p_cidade text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'É preciso estar logado.';
  end if;
  insert into public.casas (nome, cidade) values (p_nome, p_cidade) returning id into v_casa;
  insert into public.moradores (casa_id, user_id, papel) values (v_casa, (select auth.uid()), 'admin');
  return v_casa;
end;
$$;

-- Admin adiciona (ou muda o papel de) alguém que já fez login uma vez.
create function public.adicionar_morador(p_casa uuid, p_email text, p_papel public.papel_casa default 'membro')
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid;
begin
  if not privado.eh_admin(p_casa) then
    raise exception 'Só admins da casa podem adicionar moradores.';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(p_email);
  if v_user is null then
    raise exception 'Essa pessoa ainda não entrou no app. Peça para ela fazer login uma vez.';
  end if;
  insert into public.moradores (casa_id, user_id, papel)
  values (p_casa, v_user, p_papel)
  on conflict (casa_id, user_id) do update set papel = excluded.papel;
end;
$$;

-- Cada pessoa liga/desliga o próprio "compartilhar saídas e chegadas".
create function public.definir_compartilhamento(p_casa uuid, p_ligado boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.moradores
  set compartilha_deslocamentos = p_ligado
  where casa_id = p_casa and user_id = (select auth.uid());
  if not found then
    raise exception 'Você não é morador dessa casa.';
  end if;
end;
$$;

revoke execute on function public.criar_casa(text, text)                              from public, anon;
revoke execute on function public.adicionar_morador(uuid, text, public.papel_casa)    from public, anon;
revoke execute on function public.definir_compartilhamento(uuid, boolean)              from public, anon;
grant  execute on function public.criar_casa(text, text)                              to authenticated;
grant  execute on function public.adicionar_morador(uuid, text, public.papel_casa)    to authenticated;
grant  execute on function public.definir_compartilhamento(uuid, boolean)              to authenticated;


-- ---------------------------------------------------------------------
-- 6. RLS (regras de acesso por linha)
-- ---------------------------------------------------------------------
alter table public.casas     enable row level security;
alter table public.perfis    enable row level security;
alter table public.moradores enable row level security;

-- casas: moradores veem; só admin edita ou apaga.
create policy "moradores veem a casa" on public.casas
  for select to authenticated using (privado.eh_morador(id));
create policy "admin edita a casa" on public.casas
  for update to authenticated using (privado.eh_admin(id)) with check (privado.eh_admin(id));
create policy "admin apaga a casa" on public.casas
  for delete to authenticated using (privado.eh_admin(id));
-- (criar casa: só pela função criar_casa)

-- perfis: vejo o meu e o de quem divide casa comigo; edito só o meu.
create policy "ver perfis da casa" on public.perfis
  for select to authenticated using (id = (select auth.uid()) or privado.divide_casa(id));
create policy "editar o próprio perfil" on public.perfis
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- moradores: quem é da casa vê a lista; só admin muda papel ou remove.
create policy "ver moradores da casa" on public.moradores
  for select to authenticated using (privado.eh_morador(casa_id));
create policy "admin muda morador" on public.moradores
  for update to authenticated using (privado.eh_admin(casa_id)) with check (privado.eh_admin(casa_id));
create policy "admin remove morador" on public.moradores
  for delete to authenticated using (privado.eh_admin(casa_id));
-- (adicionar: só pela função adicionar_morador)


-- ---------------------------------------------------------------------
-- 7. Acesso pela API (a liberação automática está desligada no projeto)
--    Só usuários logados; visitantes anônimos não veem nada.
-- ---------------------------------------------------------------------
grant select, update, delete on public.casas     to authenticated;
grant select, update         on public.perfis    to authenticated;
grant select, update, delete on public.moradores to authenticated;
revoke all on public.casas, public.perfis, public.moradores from anon;
