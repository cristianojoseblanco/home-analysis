-- =====================================================================
-- Home Analysis — 013: avisos no celular, Estação do tempo, Vigia dos
-- dispositivos, Monitor da internet e Lembrete de guarda-chuva
-- =====================================================================
-- Rode DEPOIS do 012, uma vez, no SQL Editor do Supabase.
--
-- O que entra:
--   1. Avisos no celular (Web Push): cada pessoa liga os avisos em cada
--      aparelho, escolhe quais quer e um horário de não incomodar. Os
--      avisos entram numa caixa de saída (tabela notificacoes) e a função
--      "notificar" (supabase/functions/notificar) entrega no celular.
--   2. Quem avisa o quê:
--      • Hora de regar: quando o solo passa do limiar da planta.
--      • Placa parou / voltou: e, ao voltar, se foi a internet ou a energia.
--      • Internet caiu: pelo que a própria placa conta (ver item 4).
--      • Sua vez no banho: quando a fila passa a vez para a pessoa.
--      • SOS: na hora, para todos que veem o Fora de casa (sempre ligado).
--      • Guarda-chuva: de manhã, no horário que a pessoa escolher.
--   3. Dados fictícios: aviso que vem do simulador vai só para o dono, com
--      "Fictício ·" no começo do título (e dá para desligar no Perfil).
--   4. Saúde da placa: toda placa ganha três leituras novas: sinal do
--      Wi-Fi (dBm), tempo do último envio (ms) e há quanto tempo está sem
--      conseguir falar com o servidor (s; 0 = conectada). É assim que o
--      app separa "faltou internet" (a placa seguiu medindo e guardou) de
--      "faltou energia" (a placa não mediu nada).
--   5. Painéis da Estação do tempo, do Vigia e da Internet, e o que o
--      lembrete de guarda-chuva precisa.
--
-- Privacidade e segurança:
--   • O aviso de SOS não leva a localização: ela continua só no app.
--   • Endereço de entrega dos avisos (endpoint) e chaves do aparelho: cada
--     pessoa só vê os seus. As chaves do servidor de avisos (VAPID) e o
--     segredo da função ficam em privado.config, fora do alcance do app.
--   • Nada aqui usa a chave secreta (service_role) do Supabase.
--
-- Depois deste SQL: publicar a função "notificar" (ver supabase/README.md).
-- Sem a função, tudo funciona igual; só os avisos ficam na fila.
-- =====================================================================

-- Chamadas HTTP de dentro do banco (para acordar a função de avisos).
create extension if not exists pg_net;


-- ---------------------------------------------------------------------
-- 1. Configurações internas (só o banco e a função de avisos leem)
-- ---------------------------------------------------------------------
create table privado.config (
  chave         text primary key,
  valor         text not null,
  atualizado_em timestamptz not null default now()
);
-- RLS ligado e nenhuma regra: ninguém de fora lê. As funções do banco (donas
-- da tabela) e a função de avisos (entra como dona) continuam lendo.
alter table privado.config enable row level security;
revoke all on privado.config from public, anon, authenticated;

insert into privado.config (chave, valor) values
  -- endereço da função de avisos (troque se o projeto mudar)
  ('url_notificador', 'https://hymrtwnfdnrbboweyris.supabase.co/functions/v1/notificar'),
  -- senha que o banco manda para a função (gerada aqui, 244 bits)
  ('segredo_notificador', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  ('fuso', 'America/Sao_Paulo'),
  ('contato_vapid', 'https://cristianojoseblanco.github.io/home-analysis/'),
  ('url_open_meteo', 'https://api.open-meteo.com/v1/forecast'),
  -- placa real: avisa depois de 3 leituras sem notícias (mínimo 30 min);
  -- placa simulada: o GitHub às vezes atrasa o simulador, então 3 horas
  ('placa_silencio_min_minimo', '30'),
  ('placa_simulada_silencio_min', '180'),
  -- queda de internet: só avisa as de 15 minutos ou mais
  ('internet_queda_min', '15'),
  -- rega: avisa abaixo do limiar; só avisa de novo depois de subir 8 pontos (rega)
  ('rega_rearme_pontos', '8')
on conflict (chave) do nothing;

create function privado.config_texto(p_chave text, p_padrao text default null)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.valor from privado.config c where c.chave = p_chave), p_padrao);
$$;

create function privado.config_numero(p_chave text, p_padrao double precision)
returns double precision
language sql stable security definer set search_path = ''
as $$
  select coalesce((select c.valor::double precision from privado.config c where c.chave = p_chave), p_padrao);
$$;


-- ---------------------------------------------------------------------
-- 2. Textos dos avisos (números e horários no jeito brasileiro)
-- ---------------------------------------------------------------------
create function privado.num(p double precision, p_casas int default 0)
returns text
language sql immutable set search_path = ''
as $$
  select replace(round(p::numeric, p_casas)::text, '.', ',');
$$;

-- 45 s · 12 min · 2 h 5 min · 1 dia e 3 h
create function privado.duracao_texto(p_segundos double precision)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_min int := round(greatest(p_segundos, 0) / 60);
begin
  if p_segundos < 90 then
    return round(greatest(p_segundos, 0))::int || ' s';
  end if;
  if v_min < 60 then
    return v_min || ' min';
  end if;
  if v_min < 1440 then
    return (v_min / 60) || ' h' || case when v_min % 60 > 0 then ' ' || (v_min % 60) || ' min' else '' end;
  end if;
  return (v_min / 1440) || case when v_min / 1440 = 1 then ' dia' else ' dias' end
    || case when (v_min % 1440) / 60 > 0 then ' e ' || ((v_min % 1440) / 60) || ' h' else '' end;
end;
$$;

-- "às 14:05" · "ontem às 23:50" · "em 20/12 às 08:10"
create function privado.quando_texto(p_t timestamptz)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fuso text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_dia  date := (p_t at time zone v_fuso)::date;
  v_hoje date := (now() at time zone v_fuso)::date;
  v_hora text := to_char(p_t at time zone v_fuso, 'HH24:MI');
begin
  if v_dia = v_hoje then return 'às ' || v_hora; end if;
  if v_dia = v_hoje - 1 then return 'ontem às ' || v_hora; end if;
  return 'em ' || to_char(v_dia, 'DD/MM') || ' às ' || v_hora;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. Configuração por projeto (ex.: limiar de rega de cada planta)
-- ---------------------------------------------------------------------
-- O app do dono manda o que está no catálogo (limiar de rega e como
-- chamar a planta no aviso: "o cacto", "a babosa").
alter table public.projetos add column config jsonb not null default '{}'::jsonb;

create function public.configurar_projetos(p_casa uuid, p_itens jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_n int := 0;
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono da casa configura os projetos.' using errcode = '28000';
  end if;
  if jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Mande uma lista.';
  end if;
  for v_item in select * from jsonb_array_elements(p_itens) loop
    if jsonb_typeof(v_item -> 'config') <> 'object' then continue; end if;
    update public.projetos
    set config = config || (v_item -> 'config')
    where casa_id = p_casa and chave = v_item ->> 'chave'
      and not (config @> (v_item -> 'config'));
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. Saúde da placa: três grandezas novas, e quem vê cada sensor
-- ---------------------------------------------------------------------
-- grandezas.projeto: o projeto que dá acesso aos sensores sem planta
-- (temperatura, ar, pressão e luz → Estação; Wi-Fi e envio → Internet).
alter table public.grandezas add column projeto text;
update public.grandezas set projeto = 'estacao' where chave in ('temperatura', 'umidade_ar', 'pressao', 'luz');

insert into public.grandezas (chave, nome, unidade, minimo, maximo, usa_bruto, projeto) values
  ('sinal_wifi', 'Sinal do Wi-Fi',     'dBm', -120, 0,        false, 'internet'),
  ('latencia',   'Tempo de envio',     'ms',  0,    120000,   false, 'internet'),
  ('sem_rede',   'Sem conexão há',     's',   0,    31622400, false, 'internet')
on conflict (chave) do nothing;

-- Sensor sem planta: quem vê alguma planta da mesma placa (como antes)
-- ou quem vê o projeto da grandeza (Estação do tempo, Internet).
create or replace function privado.ve_sensor(p_sensor uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sensores s
    join public.grandezas g on g.chave = s.grandeza
    where s.id = p_sensor
      and (privado.eh_dono(s.casa_id)
        or (s.projeto is not null and privado.ve_projeto(s.casa_id, s.projeto))
        or (s.projeto is null and g.projeto is not null and privado.ve_projeto(s.casa_id, g.projeto))
        or (s.projeto is null and exists (
              select 1 from public.sensores o
              where o.dispositivo_id = s.dispositivo_id
                and o.projeto is not null
                and privado.ve_projeto(o.casa_id, o.projeto))))
  );
$$;

-- Toda placa (nova ou já cadastrada) manda a própria saúde.
create function privado.criar_sensores_saude(p_dispositivo uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.sensores (dispositivo_id, casa_id, chave, grandeza, modelo)
  select d.id, d.casa_id, x.chave, x.chave, 'ESP32 (Wi-Fi)'
  from public.dispositivos d
  cross join (values ('sinal_wifi'), ('latencia'), ('sem_rede')) as x (chave)
  where d.id = p_dispositivo
  on conflict (dispositivo_id, chave) do nothing;
$$;

select privado.criar_sensores_saude(id) from public.dispositivos;

create function privado.saude_na_placa_nova()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform privado.criar_sensores_saude(new.id);
  return null;
end;
$$;
create trigger saude_na_placa_nova after insert on public.dispositivos
  for each row execute function privado.saude_na_placa_nova();

-- Depois de quanto tempo sem notícias a placa conta como parada.
alter table public.dispositivos add column avisar_apos_min int
  check (avisar_apos_min between 10 and 10080);
comment on column public.dispositivos.avisar_apos_min is
  'Minutos sem notícias para avisar que a placa parou. Vazio = automático (3 leituras, mínimo 30 min; simulada: 3 h).';

create function privado.limite_silencio_min(p_origem public.origem_dado, p_intervalo_s int, p_avisar_apos_min int)
returns int
language sql stable security definer set search_path = ''
as $$
  select coalesce(p_avisar_apos_min,
    case when p_origem = 'simulado' then privado.config_numero('placa_simulada_silencio_min', 180)::int
         else greatest(privado.config_numero('placa_silencio_min_minimo', 30)::int, ceil(3 * p_intervalo_s / 60.0)::int)
    end);
$$;

create function public.definir_aviso_placa(p_dispositivo uuid, p_minutos int)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.dispositivos d where d.id = p_dispositivo and privado.eh_dono(d.casa_id)) then
    raise exception 'Placa não encontrada.' using errcode = '28000';
  end if;
  if p_minutos is not null and (p_minutos < 10 or p_minutos > 10080) then
    raise exception 'Escolha entre 10 minutos e 7 dias.';
  end if;
  update public.dispositivos set avisar_apos_min = p_minutos where id = p_dispositivo;
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Quem pode ver um projeto, para outra pessoa (os avisos saem do
--    banco, sem login): igual a privado.ve_projeto, com a pessoa explícita.
-- ---------------------------------------------------------------------
create function privado.ve_projeto_de(p_user uuid, p_casa uuid, p_chave text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when exists (select 1 from public.casas c where c.id = p_casa and c.dono_id = p_user) then true
    when not exists (select 1 from public.moradores m where m.casa_id = p_casa and m.user_id = p_user) then false
    when exists (select 1 from public.moradores m where m.casa_id = p_casa and m.user_id = p_user and m.papel = 'admin')
      then exists (select 1 from public.projetos p
                   where p.casa_id = p_casa and p.chave = p_chave and p.estado in ('ativo', 'implementando'))
    else exists (select 1 from public.projetos p
                 where p.casa_id = p_casa and p.chave = p_chave and p.estado = 'ativo' and p.liberado_membros)
  end;
$$;

-- Quem recebe aviso de um projeto: quem vê o projeto. Dado fictício: só o dono.
create function privado.destinatarios(p_casa uuid, p_projeto text, p_ficticio boolean default false)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select u.id
  from (
    select m.user_id as id from public.moradores m where m.casa_id = p_casa
    union
    select c.dono_id from public.casas c where c.id = p_casa and c.dono_id is not null
  ) u
  where privado.ve_projeto_de(u.id, p_casa, p_projeto)
    and (not p_ficticio or u.id = (select c.dono_id from public.casas c where c.id = p_casa));
$$;


-- ---------------------------------------------------------------------
-- 6. Aparelhos, preferências e a caixa de saída
-- ---------------------------------------------------------------------
-- Um aparelho (navegador) de uma pessoa que aceitou receber avisos.
create table public.inscricoes_push (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.perfis (id) on delete cascade,
  endpoint        text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh          text not null check (p256dh ~ '^[A-Za-z0-9_-]{86,88}={0,2}$'),
  auth            text not null check (auth ~ '^[A-Za-z0-9_-]{21,24}={0,2}$'),
  aparelho        text check (char_length(aparelho) <= 60),
  criada_em       timestamptz not null default now(),
  ultimo_envio_em timestamptz,
  falhas          int not null default 0
);
create index inscricoes_push_user on public.inscricoes_push (user_id);
comment on table public.inscricoes_push is 'Aparelhos com avisos ligados. Cada pessoa só vê os seus.';

create table public.preferencias_aviso (
  user_id             uuid primary key references public.perfis (id) on delete cascade default auth.uid(),
  rega                boolean not null default true,
  placa               boolean not null default true,
  internet            boolean not null default false,
  banho               boolean not null default true,
  guarda_chuva        boolean not null default false,
  guarda_chuva_sempre boolean not null default false,   -- avisar também nos dias sem chuva
  hora_guarda_chuva   time not null default '06:30' check (hora_guarda_chuva between '04:00' and '12:00'),
  casa_guarda_chuva   uuid references public.casas (id) on delete set null,
  ficticios           boolean not null default true,    -- avisos dos dados do simulador (só o dono recebe)
  silencio_inicio     time,                              -- não incomodar (não vale para SOS)
  silencio_fim        time,
  atualizado_em       timestamptz not null default now(),
  check ((silencio_inicio is null) = (silencio_fim is null)),
  check (silencio_inicio is distinct from silencio_fim or silencio_inicio is null)
);

create table public.notificacoes (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.perfis (id) on delete cascade,
  casa_id     uuid references public.casas (id) on delete cascade,
  tipo        text not null check (tipo in ('rega', 'placa', 'internet', 'banho', 'sos', 'guarda_chuva', 'teste')),
  titulo      text not null check (char_length(titulo) between 1 and 120),
  corpo       text not null check (char_length(corpo) <= 400),
  url         text check (url ~ '^#/[a-z0-9/_-]*$'),
  ficticio    boolean not null default false,
  urgente     boolean not null default false,
  tag         text check (char_length(tag) <= 80),   -- aviso novo com a mesma tag substitui o anterior no aparelho
  criada_em   timestamptz not null default now(),
  enviar_apos timestamptz not null default now(),    -- depois do "não incomodar"
  enviada_em  timestamptz,
  aparelhos   int,                                   -- em quantos aparelhos chegou
  tentativas  int not null default 0,
  travada_ate timestamptz,                           -- a função está entregando
  erro        text
);
create index notificacoes_pendentes on public.notificacoes (enviar_apos) where enviada_em is null;
create index notificacoes_user on public.notificacoes (user_id, criada_em desc);
comment on table public.notificacoes is 'Caixa de saída dos avisos, uma linha por pessoa. Fica 30 dias.';

alter table public.inscricoes_push    enable row level security;
alter table public.preferencias_aviso enable row level security;
alter table public.notificacoes       enable row level security;

create policy "vejo meus aparelhos" on public.inscricoes_push
  for select to authenticated using (user_id = (select auth.uid()));
create policy "tiro meus aparelhos" on public.inscricoes_push
  for delete to authenticated using (user_id = (select auth.uid()));
-- (cadastrar: pela função inscrever_push)

create policy "vejo minhas preferências" on public.preferencias_aviso
  for select to authenticated using (user_id = (select auth.uid()));
create policy "crio minhas preferências" on public.preferencias_aviso
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and (casa_guarda_chuva is null or privado.eh_morador(casa_guarda_chuva)));
create policy "mudo minhas preferências" on public.preferencias_aviso
  for update to authenticated using (user_id = (select auth.uid())) with check (
    user_id = (select auth.uid())
    and (casa_guarda_chuva is null or privado.eh_morador(casa_guarda_chuva)));

create policy "vejo meus avisos" on public.notificacoes
  for select to authenticated using (user_id = (select auth.uid()));
create policy "apago meus avisos" on public.notificacoes
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.inscricoes_push, public.preferencias_aviso, public.notificacoes from anon;
grant select, delete on public.inscricoes_push to authenticated;
grant select, insert, update on public.preferencias_aviso to authenticated;
grant select, delete on public.notificacoes to authenticated;

-- Liga (ou renova) os avisos deste aparelho. Se o aparelho era de outra
-- conta (duas pessoas no mesmo celular), passa a ser de quem ligou agora.
create function public.inscrever_push(p_endpoint text, p_p256dh text, p_auth text, p_aparelho text default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if (select auth.uid()) is null then
    raise exception 'É preciso estar logado.' using errcode = '28000';
  end if;
  insert into public.inscricoes_push (user_id, endpoint, p256dh, auth, aparelho)
  values ((select auth.uid()), p_endpoint, p_p256dh, p_auth, left(p_aparelho, 60))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        aparelho = excluded.aparelho, falhas = 0
  returning id into v_id;
  return v_id;
end;
$$;

create function public.cancelar_push(p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.inscricoes_push where endpoint = p_endpoint and user_id = (select auth.uid());
$$;

-- Chave pública do servidor de avisos (o aparelho precisa dela para se
-- inscrever). Vazia enquanto a função "notificar" não rodou uma vez.
create function public.chave_push()
returns text
language sql stable security definer set search_path = ''
as $$
  select (select c.valor from privado.config c where c.chave = 'vapid')::jsonb ->> 'publica';
$$;


-- Primeiro "Ligar avisos" depois de publicar a função: acorda a função
-- (que cria as chaves) e o app espera a chave aparecer. No máximo uma
-- chamada a cada 30 segundos.
create function public.preparar_avisos()
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_chave  text := public.chave_push();
  v_ultimo timestamptz;
begin
  if (select auth.uid()) is null then
    raise exception 'É preciso estar logado.' using errcode = '28000';
  end if;
  if v_chave is not null then
    return v_chave;
  end if;
  select c.atualizado_em into v_ultimo from privado.config c where c.chave = 'preparar_avisos_em';
  if v_ultimo is null or v_ultimo < now() - interval '30 seconds' then
    insert into privado.config (chave, valor, atualizado_em) values ('preparar_avisos_em', now()::text, now())
    on conflict (chave) do update set valor = excluded.valor, atualizado_em = excluded.atualizado_em;
    perform privado.acordar_notificador('preparar');
  end if;
  return null;
end;
$$;


-- ---------------------------------------------------------------------
-- 7. Pôr um aviso na caixa de saída
-- ---------------------------------------------------------------------
create function privado.no_silencio(p_hora time, p_inicio time, p_fim time)
returns boolean
language sql immutable set search_path = ''
as $$
  select case when p_inicio <= p_fim then p_hora >= p_inicio and p_hora < p_fim
              else p_hora >= p_inicio or p_hora < p_fim end;
$$;

-- Respeita a escolha da pessoa, marca o fictício e segura durante o
-- "não incomodar". SOS e teste passam sempre. Devolve o id (ou null).
create function privado.avisar(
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
  v_pref  public.preferencias_aviso;
  v_fuso  text := privado.config_texto('fuso', 'America/Sao_Paulo');
  v_local timestamp := now() at time zone v_fuso;
  v_apos  timestamptz := now();
  v_quer  boolean;
  v_id    bigint;
begin
  select * into v_pref from public.preferencias_aviso where user_id = p_user;
  -- sem preferências salvas: valem os padrões da tabela
  v_quer := case p_tipo
    when 'sos'          then true
    when 'teste'        then true
    when 'rega'         then coalesce(v_pref.rega, true)
    when 'placa'        then coalesce(v_pref.placa, true)
    when 'internet'     then coalesce(v_pref.internet, false)
    when 'banho'        then coalesce(v_pref.banho, true)
    when 'guarda_chuva' then coalesce(v_pref.guarda_chuva, false)
    else false end;
  if not v_quer then return null; end if;
  if p_ficticio and not coalesce(v_pref.ficticios, true) then return null; end if;

  if p_tipo not in ('sos', 'teste') and v_pref.silencio_inicio is not null
     and privado.no_silencio(v_local::time, v_pref.silencio_inicio, v_pref.silencio_fim) then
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

-- Botão "Mandar um aviso de teste" do Perfil.
create function public.notificacao_teste()
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  if (select auth.uid()) is null then
    raise exception 'É preciso estar logado.' using errcode = '28000';
  end if;
  select count(*) into v_n from public.notificacoes
  where user_id = (select auth.uid()) and tipo = 'teste' and criada_em > now() - interval '10 minutes';
  if v_n >= 5 then
    raise exception 'Calma: já foram 5 testes nos últimos 10 minutos.';
  end if;
  select count(*) into v_n from public.inscricoes_push where user_id = (select auth.uid());
  return privado.avisar((select auth.uid()), null, 'teste', 'Aviso de teste',
    case when v_n = 1 then 'Se você está lendo isto, os avisos chegam neste aparelho.'
         else format('Se você está lendo isto, os avisos chegam. Você tem %s aparelhos com avisos ligados.', v_n) end,
    '#/perfil', false, false, 'teste');
end;
$$;


-- ---------------------------------------------------------------------
-- 8. Acordar a função de avisos
-- ---------------------------------------------------------------------
-- Na hora em que entra um aviso, e a cada minuto se algo ficou para trás
-- (aviso pendente, lembrete de guarda-chuva na hora, chaves por criar).
create function privado.acordar_notificador(p_motivo text default 'novo')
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
  return net.http_post(
    url := v_url,
    body := jsonb_build_object('motivo', p_motivo),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-segredo', v_segredo),
    timeout_milliseconds := 15000);
end;
$$;

create function privado.ao_criar_notificacoes()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from novas where enviar_apos <= now()) then
    perform privado.acordar_notificador('novo');
  end if;
  return null;
end;
$$;
create trigger acordar_notificador after insert on public.notificacoes
  referencing new table as novas
  for each statement execute function privado.ao_criar_notificacoes();


-- ---------------------------------------------------------------------
-- 9. SOS e banho avisando na hora
-- ---------------------------------------------------------------------
create function privado.nome_de(p_user uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(nullif(btrim((select p.nome from public.perfis p where p.id = p_user)), ''), 'Alguém');
$$;

create function privado.avisar_sos_novo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_u uuid;
  v_nome text := privado.nome_de(new.user_id);
begin
  for v_u in select privado.destinatarios(new.casa_id, 'fora') loop
    if v_u <> new.user_id then
      perform privado.avisar(v_u, new.casa_id, 'sos', 'SOS de ' || v_nome,
        format('%s pediu ajuda %s. Toque para ver onde.', v_nome, privado.quando_texto(new.criado_em)),
        '#/fora', false, true, 'sos-' || new.id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger avisar_sos after insert on public.pedidos_sos
  for each row execute function privado.avisar_sos_novo();

create function privado.avisar_sos_resposta()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_sos public.pedidos_sos;
begin
  select * into v_sos from public.pedidos_sos where id = new.sos_id;
  if v_sos.id is null or v_sos.user_id = new.user_id then return null; end if;
  perform privado.avisar(v_sos.user_id, v_sos.casa_id, 'sos', privado.nome_de(new.user_id) || ' está indo',
    format('Respondeu ao seu SOS %s.', privado.quando_texto(new.respondido_em)),
    '#/fora', false, false, 'sos-' || v_sos.id || '-' || new.user_id);
  return null;
end;
$$;
create trigger avisar_sos_resposta after insert on public.respostas_sos
  for each row execute function privado.avisar_sos_resposta();

create function privado.avisar_sos_resolvido()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_u uuid;
  v_quem text := privado.nome_de(new.resolvido_por);
  v_texto text;
begin
  if old.resolvido_em is not null or new.resolvido_em is null then return null; end if;
  v_texto := case when new.resolvido_por = new.user_id
    then format('%s marcou o próprio SOS como resolvido.', v_quem)
    else format('%s marcou o SOS de %s como resolvido.', v_quem, privado.nome_de(new.user_id)) end;
  for v_u in select privado.destinatarios(new.casa_id, 'fora') loop
    if v_u is distinct from new.resolvido_por then
      -- mesma tag do alerta: no celular, o "SOS resolvido" toma o lugar dele
      perform privado.avisar(v_u, new.casa_id, 'sos', 'SOS resolvido', v_texto, '#/fora', false, false, 'sos-' || new.id);
    end if;
  end loop;
  return null;
end;
$$;
create trigger avisar_sos_resolvido after update of resolvido_em on public.pedidos_sos
  for each row execute function privado.avisar_sos_resolvido();

-- A fila do banho passou a vez: o chuveiro já está reservado e o tempo contando.
create function privado.avisar_vez_banho()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_banho record;
begin
  if new.motivo_saida is distinct from 'tomou_banho' or old.saiu_em is not null then return null; end if;
  -- quem ligou o próprio chuveiro (estando na fila) não precisa de aviso
  if (select auth.uid()) is not distinct from new.user_id then return null; end if;
  select b.id, ch.nome as chuveiro, c.minutos_banho
    into v_banho
  from public.banhos b
  join public.chuveiros ch on ch.id = b.chuveiro_id
  join public.casas c on c.id = b.casa_id
  where b.casa_id = new.casa_id and b.ligado_por = new.user_id and b.desligado_em is null
  order by b.ligado_em desc limit 1;
  if v_banho.id is null then return null; end if;
  perform privado.avisar(new.user_id, new.casa_id, 'banho', 'Sua vez no banho',
    format('O chuveiro %s ficou livre e está reservado para você. Seus %s minutos já estão contando.',
           v_banho.chuveiro, v_banho.minutos_banho),
    '#/banho', false, false, 'banho-vez');
  return null;
end;
$$;
create trigger avisar_vez_banho after update of saiu_em on public.fila_banho
  for each row execute function privado.avisar_vez_banho();


-- ---------------------------------------------------------------------
-- 10. Vigia: rega, placas paradas e quedas de internet (a cada 5 min)
-- ---------------------------------------------------------------------
-- Alerta aceso = já avisou; apaga quando a situação volta ao normal.
create table privado.alertas (
  tipo  text not null check (tipo in ('rega', 'placa', 'internet')),
  alvo  uuid not null,          -- sensor (rega) ou placa (placa, internet)
  desde timestamptz not null default now(),
  dados jsonb not null default '{}'::jsonb,
  primary key (tipo, alvo)
);
alter table privado.alertas enable row level security;
revoke all on privado.alertas from public, anon, authenticated;

-- Quedas de internet contadas pela própria placa: cada leitura com
-- sem_rede > 0 diz "estou há N segundos sem conseguir falar com o app"; as
-- leituras seguidas da mesma queda apontam para o mesmo último envio bom
-- (medido_em − sem_rede). A última delas foi medida no ciclo em que a
-- conexão voltou. Como a placa só tenta a cada intervalo, a queda começou
-- e terminou no meio de um intervalo: a estimativa usa o ponto do meio.
--   inicio/fim: estimativas · chegou: quando as leituras guardadas chegaram
--   com_wifi: a placa seguia no Wi-Fi (mandou o sinal): quem caiu foi a internet.
create function privado.quedas_internet(p_dispositivo uuid, p_desde timestamptz)
returns table (inicio timestamptz, fim timestamptz, chegou timestamptz, duracao_s int, leituras int, com_wifi boolean)
language sql stable security definer set search_path = ''
as $$
  with disp as (
    select d.intervalo_s from public.dispositivos d where d.id = p_dispositivo
  ), sr as (
    select l.medido_em, l.valor, l.recebido_em,
           l.medido_em - make_interval(secs => l.valor) as ultimo_ok
    from public.leituras l
    join public.sensores s on s.id = l.sensor_id
    where s.dispositivo_id = p_dispositivo and s.grandeza = 'sem_rede' and l.medido_em >= p_desde
  ), marcadas as (
    select sr.*,
           case when sr.valor > 0 and (lag(sr.valor) over w is null or lag(sr.valor) over w = 0
                     or abs(extract(epoch from sr.ultimo_ok - lag(sr.ultimo_ok) over w)) > 90)
                then 1 else 0 end as nova
    from sr
    window w as (order by sr.medido_em)
  ), grupos as (
    select marcadas.*, sum(marcadas.nova) over (order by marcadas.medido_em) as g
    from marcadas
  ), wifi as (
    select l.medido_em
    from public.leituras l
    join public.sensores s on s.id = l.sensor_id
    where s.dispositivo_id = p_dispositivo and s.grandeza = 'sinal_wifi' and l.medido_em >= p_desde
  ), quedas as (
    select min(g.ultimo_ok) as ultimo_ok, max(g.medido_em) as voltou, min(g.recebido_em) as chegou,
           count(*)::int as leituras, count(w.medido_em) * 2 >= count(*) as com_wifi
    from grupos g
    left join wifi w on w.medido_em = g.medido_em
    where g.valor > 0
    group by g.g
  )
  select q.ultimo_ok + make_interval(secs => d.intervalo_s / 2.0),
         greatest(q.voltou - make_interval(secs => d.intervalo_s / 2.0), q.ultimo_ok + make_interval(secs => d.intervalo_s / 2.0)),
         q.chegou,
         greatest(0, extract(epoch from q.voltou - q.ultimo_ok) - d.intervalo_s)::int,
         q.leituras, q.com_wifi
  from quedas q cross join disp d;
$$;

-- O que aconteceu enquanto a placa ficou calada (entre o último contato
-- e a primeira entrega depois).
create function privado.diagnostico_silencio(p_dispositivo uuid, p_inicio timestamptz, p_fim timestamptz)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  d          public.dispositivos;
  v_medidas  int;
  v_esperado int;
  v_wifi     int;
  v_tem_wifi boolean;
  v_conta_rede int;
  v_sem_rede   int;
begin
  select * into d from public.dispositivos where id = p_dispositivo;
  select count(*), count(*) filter (where l.valor > 0) into v_conta_rede, v_sem_rede
  from public.leituras l join public.sensores s on s.id = l.sensor_id
  where s.dispositivo_id = p_dispositivo and s.grandeza = 'sem_rede'
    and l.medido_em > p_inicio and l.medido_em < p_fim;
  v_esperado := floor(extract(epoch from (p_fim - p_inicio)) / d.intervalo_s)::int;
  select count(distinct l.medido_em) into v_medidas
  from public.leituras l join public.sensores s on s.id = l.sensor_id
  where s.dispositivo_id = p_dispositivo and l.medido_em > p_inicio and l.medido_em < p_fim;
  select exists (select 1 from public.sensores s where s.dispositivo_id = p_dispositivo and s.grandeza = 'sinal_wifi'
                 and exists (select 1 from public.leituras l where l.sensor_id = s.id))
    into v_tem_wifi;
  select count(distinct l.medido_em) into v_wifi
  from public.leituras l join public.sensores s on s.id = l.sensor_id
  where s.dispositivo_id = p_dispositivo and s.grandeza = 'sinal_wifi'
    and l.medido_em > p_inicio and l.medido_em < p_fim;

  if v_esperado < 2 then
    return '';
  end if;
  if d.origem = 'simulado' then
    return case when v_medidas * 10 >= v_esperado * 6
      then format('É a placa simulada: o GitHub atrasou o simulador. Ao voltar, ele mandou as %s leituras do período.', v_medidas)
      else format('É a placa simulada: chegaram %s de %s leituras do período.', v_medidas, v_esperado) end;
  end if;
  if v_medidas * 10 >= v_esperado * 6 then
    -- a placa dizia estar falando com o app (sem_rede = 0) o tempo todo: o app é que recusava
    if v_conta_rede > 0 and v_sem_rede * 10 < v_conta_rede * 6 then
      return format('A placa seguiu conectada, mas o app recusou os envios (token trocado ou placa pausada?). Guardou %s leituras e mandou depois.', v_medidas);
    end if;
    if not v_tem_wifi then
      return format('Foi a conexão: a placa seguiu medindo e mandou as %s leituras guardadas.', v_medidas);
    end if;
    if v_wifi * 10 >= v_medidas * 6 then
      return format('Foi a internet: a placa seguiu no Wi-Fi, mas sem conseguir falar com o servidor. Guardou %s leituras e mandou todas.', v_medidas);
    end if;
    return format('Foi o Wi-Fi: a placa perdeu a rede (roteador desligado ou longe), mas seguiu medindo. Guardou %s leituras e mandou todas.', v_medidas);
  end if;
  if v_medidas = 0 then
    return 'A placa não mediu nada nesse tempo: deve ter faltado energia, ou ela travou e reiniciou.';
  end if;
  return format('A placa mediu só parte do tempo (%s de %s leituras): deve ter ficado um período sem energia.', v_medidas, v_esperado);
end;
$$;

create function privado.vigiar()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r           record;
  d           public.dispositivos;
  v_alerta    privado.alertas;
  v_u         uuid;
  v_ficticio  boolean;
  v_limite    int;
  v_ini       timestamptz;
  v_entrega   timestamptz;
  v_texto     text;
  v_rearme    double precision := privado.config_numero('rega_rearme_pontos', 8);
  v_queda_min double precision := privado.config_numero('internet_queda_min', 15);
  v_desde     timestamptz;
  v_avisos    int := 0;
begin
  -- 1. Hora de regar ------------------------------------------------------
  for r in
    select s.id as sensor, s.casa_id, s.projeto, dd.origem,
           (p.config ->> 'limiar_rega')::double precision as limiar,
           coalesce(p.config ->> 'nome_aviso', s.projeto) as nome,
           u.valor, u.medido_em
    from public.sensores s
    join public.dispositivos dd on dd.id = s.dispositivo_id and dd.ativo
    join public.projetos p on p.casa_id = s.casa_id and p.chave = s.projeto
    cross join lateral (
      select l.valor, l.medido_em from public.leituras l
      where l.sensor_id = s.id order by l.medido_em desc limit 1) u
    where s.grandeza = 'umidade_solo' and p.config ? 'limiar_rega'
      and u.medido_em > now() - interval '6 hours'
  loop
    v_ficticio := r.origem = 'simulado';
    select * into v_alerta from privado.alertas where tipo = 'rega' and alvo = r.sensor;
    if r.valor <= r.limiar and v_alerta.alvo is null then
      insert into privado.alertas (tipo, alvo, dados) values ('rega', r.sensor, jsonb_build_object('valor', r.valor));
      for v_u in select privado.destinatarios(r.casa_id, r.projeto, v_ficticio) loop
        if privado.avisar(v_u, r.casa_id, 'rega', 'Hora de regar ' || r.nome,
             format('O solo está em %s%% e a rega é abaixo de %s%%.', privado.num(r.valor), privado.num(r.limiar)),
             '#/planta/' || r.projeto, v_ficticio, false,
             'rega-' || r.projeto || case when v_ficticio then '-ficticio' else '' end) is not null then
          v_avisos := v_avisos + 1;
        end if;
      end loop;
    elsif v_alerta.alvo is not null and r.valor >= r.limiar + v_rearme then
      delete from privado.alertas where tipo = 'rega' and alvo = r.sensor;
    end if;
  end loop;

  -- 2. Placas que pararam ou voltaram -------------------------------------
  for d in select * from public.dispositivos where ultimo_contato_em is not null loop
    v_ficticio := d.origem = 'simulado';
    select * into v_alerta from privado.alertas where tipo = 'placa' and alvo = d.id;
    if not d.ativo then
      delete from privado.alertas where tipo = 'placa' and alvo = d.id;  -- pausada de propósito
      continue;
    end if;
    v_limite := privado.limite_silencio_min(d.origem, d.intervalo_s, d.avisar_apos_min);
    if v_alerta.alvo is null then
      if d.ultimo_contato_em < now() - make_interval(mins => v_limite) then
        insert into privado.alertas (tipo, alvo, dados)
        values ('placa', d.id, jsonb_build_object('ultimo_contato', d.ultimo_contato_em));
        for v_u in select privado.destinatarios(d.casa_id, 'vigia', v_ficticio) loop
          if privado.avisar(v_u, d.casa_id, 'placa', format('A placa “%s” parou de enviar', d.nome),
               format('Último contato %s (há %s). Quando ela voltar, conto se foi a internet ou a energia.',
                      privado.quando_texto(d.ultimo_contato_em),
                      privado.duracao_texto(extract(epoch from now() - d.ultimo_contato_em))),
               '#/vigia', v_ficticio, false, 'placa-' || d.id) is not null then
            v_avisos := v_avisos + 1;
          end if;
        end loop;
      end if;
    else
      v_ini := (v_alerta.dados ->> 'ultimo_contato')::timestamptz;
      -- voltou: espera a placa entregar o que guardou antes de contar o que houve
      select min(l.recebido_em) into v_entrega
      from public.leituras l join public.sensores s on s.id = l.sensor_id
      where s.dispositivo_id = d.id and l.recebido_em > v_ini;
      if v_entrega is not null then
        delete from privado.alertas where tipo = 'placa' and alvo = d.id;
        v_texto := privado.diagnostico_silencio(d.id, v_ini, v_entrega);
        for v_u in select privado.destinatarios(d.casa_id, 'vigia', v_ficticio) loop
          if privado.avisar(v_u, d.casa_id, 'placa', format('A placa “%s” voltou', d.nome),
               btrim(format('Ficou %s sem enviar. %s', privado.duracao_texto(extract(epoch from v_entrega - v_ini)), v_texto)),
               '#/vigia', v_ficticio, false, 'placa-' || d.id) is not null then
            v_avisos := v_avisos + 1;
          end if;
        end loop;
        -- a queda de internet desse período já foi contada neste aviso
        insert into privado.alertas (tipo, alvo, dados) values ('internet', d.id, jsonb_build_object('ate', now()))
        on conflict (tipo, alvo) do update set dados = jsonb_build_object('ate', now());
      end if;
    end if;
  end loop;

  -- 3. Quedas de internet (curtas demais para "placa parou") ---------------
  for d in
    select dd.* from public.dispositivos dd
    where dd.ativo and exists (select 1 from public.sensores s where s.dispositivo_id = dd.id and s.grandeza = 'sem_rede')
  loop
    v_ficticio := d.origem = 'simulado';
    select * into v_alerta from privado.alertas where tipo = 'internet' and alvo = d.id;
    v_desde := coalesce((v_alerta.dados ->> 'ate')::timestamptz, now() - interval '1 hour');
    for r in
      select q.* from privado.quedas_internet(d.id, v_desde - interval '2 days') q
      where q.chegou > v_desde and q.duracao_s >= v_queda_min * 60
      order by q.inicio
    loop
      for v_u in select privado.destinatarios(d.casa_id, 'internet', v_ficticio) loop
        if privado.avisar(v_u, d.casa_id, 'internet',
             format('A internet caiu por %s', privado.duracao_texto(r.duracao_s)),
             format('Mais ou menos de %s até %s. %s A placa “%s” guardou %s leituras e mandou depois.',
                    to_char(r.inicio at time zone privado.config_texto('fuso', 'America/Sao_Paulo'), 'HH24:MI'),
                    to_char(r.fim at time zone privado.config_texto('fuso', 'America/Sao_Paulo'), 'HH24:MI'),
                    case when r.com_wifi then 'O Wi-Fi da casa continuou ligado: quem caiu foi a internet.'
                         else 'A placa perdeu o Wi-Fi da casa.' end,
                    d.nome, r.leituras),
             '#/internet', v_ficticio, false, 'internet-' || d.id) is not null then
          v_avisos := v_avisos + 1;
        end if;
      end loop;
    end loop;
    insert into privado.alertas (tipo, alvo, dados) values ('internet', d.id, jsonb_build_object('ate', now()))
    on conflict (tipo, alvo) do update set dados = jsonb_build_object('ate', now());
  end loop;

  return jsonb_build_object('avisos', v_avisos, 'em', now());
end;
$$;


-- ---------------------------------------------------------------------
-- 11. Painéis do app
-- ---------------------------------------------------------------------
-- Estação do tempo: os sensores de ambiente da casa (de todas as placas).
create function public.painel_estacao(p_casa uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not privado.ve_projeto(p_casa, 'estacao') then
    raise exception 'Sem acesso à Estação do tempo nesta casa.' using errcode = '28000';
  end if;
  return jsonb_build_object(
    'agora', now(),
    'sensores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'chave', s.chave, 'grandeza', s.grandeza, 'nome', g.nome, 'unidade', g.unidade,
               'modelo', s.modelo, 'dispositivo_id', d.id, 'dispositivo', d.nome, 'origem', d.origem,
               'ativo', d.ativo, 'intervalo_s', d.intervalo_s,
               'ultima', case when u.medido_em is null then null
                              else jsonb_build_object('valor', u.valor, 'medido_em', u.medido_em) end)
             order by d.origem desc, d.criado_em, s.chave)
      from public.sensores s
      join public.grandezas g on g.chave = s.grandeza
      join public.dispositivos d on d.id = s.dispositivo_id
      left join lateral (
        select l.valor, l.medido_em from public.leituras l
        where l.sensor_id = s.id order by l.medido_em desc limit 1) u on true
      where s.casa_id = p_casa and s.projeto is null and g.projeto = 'estacao'), '[]'::jsonb));
end;
$$;

-- Vigia: cada placa da casa nos últimos dias — leituras por hora, buracos
-- (horas sem medir = sem energia ou travada), atraso de entrega e o aviso.
create function public.painel_vigia(p_casa uuid, p_dias int default 7)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_dias  int := least(greatest(coalesce(p_dias, 7), 1), 30);
  v_desde timestamptz := date_trunc('hour', now()) - make_interval(hours => v_dias * 24 - 1);
  v_placas jsonb;
begin
  if not privado.ve_projeto(p_casa, 'vigia') then
    raise exception 'Sem acesso ao Vigia dos dispositivos nesta casa.' using errcode = '28000';
  end if;

  select coalesce(jsonb_agg(x.resumo order by x.origem desc, x.criado_em), '[]'::jsonb) into v_placas
  from (
    select d.origem, d.criado_em, (
      with q as (
        select l.medido_em, min(l.recebido_em) as recebido_em
        from public.leituras l join public.sensores s on s.id = l.sensor_id
        where s.dispositivo_id = d.id and l.medido_em >= v_desde and l.medido_em <= now() + interval '5 minutes'
        group by l.medido_em
      ), ordenadas as (
        select q.medido_em, q.recebido_em, lag(q.medido_em) over (order by q.medido_em) as anterior from q
      ), por_hora as (
        select date_trunc('hour', q.medido_em) as hora, count(*)::int as n from q group by 1
      )
      select jsonb_build_object(
        'id', d.id, 'nome', d.nome, 'origem', d.origem, 'ativo', d.ativo, 'modelo', d.modelo,
        'firmware', d.firmware, 'intervalo_s', d.intervalo_s, 'criado_em', d.criado_em,
        'ultimo_contato_em', d.ultimo_contato_em,
        'avisar_apos_min', d.avisar_apos_min,
        'limite_min', privado.limite_silencio_min(d.origem, d.intervalo_s, d.avisar_apos_min),
        'alerta_desde', (select a.desde from privado.alertas a where a.tipo = 'placa' and a.alvo = d.id),
        'horas', (select jsonb_agg(coalesce(ph.n, 0) order by h.hora)
                  from generate_series(v_desde, date_trunc('hour', now()), interval '1 hour') h (hora)
                  left join por_hora ph on ph.hora = h.hora),
        -- conta desde que a placa existe (ou desde a primeira leitura, se o simulador mandou o passado)
        'recebidas', (select count(*) from q where q.medido_em >= greatest(v_desde, least(d.criado_em, (select min(q2.medido_em) from q q2)))),
        'esperadas', greatest(0, floor(extract(epoch from now() - greatest(v_desde, least(d.criado_em, coalesce((select min(q2.medido_em) from q q2), d.criado_em)))) / d.intervalo_s))::int,
        'primeira', (select min(q.medido_em) from q),
        'ultima', (select max(q.medido_em) from q),
        'buracos', coalesce((
          select jsonb_agg(jsonb_build_object('de', o.anterior, 'ate', o.medido_em,
                                              'min', round(extract(epoch from o.medido_em - o.anterior) / 60))
                           order by o.medido_em desc)
          from ordenadas o
          where o.anterior is not null
            and o.medido_em - o.anterior > make_interval(secs => greatest(2.5 * d.intervalo_s, 1500))), '[]'::jsonb),
        'atraso_s', (
          select jsonb_build_object(
                   'p50', round(percentile_cont(0.5) within group (order by extract(epoch from q.recebido_em - q.medido_em))::numeric, 1),
                   'p95', round(percentile_cont(0.95) within group (order by extract(epoch from q.recebido_em - q.medido_em))::numeric, 1),
                   'max', round(max(extract(epoch from q.recebido_em - q.medido_em))::numeric, 1),
                   'n', count(*))
          from q where q.medido_em >= now() - interval '7 days'))
    ) as resumo
    from public.dispositivos d
    where d.casa_id = p_casa
  ) x;

  return jsonb_build_object('agora', now(), 'desde', v_desde, 'dias', v_dias,
                            'pode_editar', privado.eh_dono(p_casa), 'placas', v_placas);
end;
$$;

-- Internet: quedas (contadas pela placa), sinal do Wi-Fi e tempo de envio.
create function public.painel_internet(p_casa uuid, p_dias int default 7)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_dias  int := least(greatest(coalesce(p_dias, 7), 1), 30);
  v_desde timestamptz := now() - make_interval(days => v_dias);
  v_min_s int := (privado.config_numero('internet_queda_min', 15) * 60)::int;
  v_placas jsonb;
begin
  if not privado.ve_projeto(p_casa, 'internet') then
    raise exception 'Sem acesso ao Monitor da internet nesta casa.' using errcode = '28000';
  end if;

  select coalesce(jsonb_agg(x.resumo order by x.origem desc, x.criado_em), '[]'::jsonb) into v_placas
  from (
    select d.origem, d.criado_em, jsonb_build_object(
      'id', d.id, 'nome', d.nome, 'origem', d.origem, 'ativo', d.ativo, 'intervalo_s', d.intervalo_s,
      'ultimo_contato_em', d.ultimo_contato_em,
      'sensores', (select jsonb_object_agg(s.grandeza, s.id) from public.sensores s
                   where s.dispositivo_id = d.id and s.grandeza in ('sinal_wifi', 'latencia', 'sem_rede')),
      'observado_desde', (
        select min(l.medido_em) from public.leituras l join public.sensores s on s.id = l.sensor_id
        where s.dispositivo_id = d.id and s.grandeza = 'sem_rede' and l.medido_em >= v_desde),
      'quedas', coalesce((
        select jsonb_agg(jsonb_build_object('inicio', q.inicio, 'fim', q.fim, 'chegou', q.chegou, 'duracao_s', q.duracao_s,
                                            'leituras', q.leituras, 'com_wifi', q.com_wifi)
                         order by q.inicio desc)
        from privado.quedas_internet(d.id, v_desde) q where q.duracao_s >= v_min_s), '[]'::jsonb),
      'curtas', (select jsonb_build_object('n', count(*), 'segundos', coalesce(sum(q.duracao_s), 0))
                 from privado.quedas_internet(d.id, v_desde) q where q.duracao_s < v_min_s),
      'sinal_24h', (
        select jsonb_build_object('mediana', round(percentile_cont(0.5) within group (order by l.valor)::numeric, 1),
                                  'min', min(l.valor), 'max', max(l.valor), 'n', count(*))
        from public.leituras l join public.sensores s on s.id = l.sensor_id
        where s.dispositivo_id = d.id and s.grandeza = 'sinal_wifi' and l.medido_em >= now() - interval '24 hours'),
      'envio_24h', (
        select jsonb_build_object('p50', round(percentile_cont(0.5) within group (order by l.valor)::numeric),
                                  'p95', round(percentile_cont(0.95) within group (order by l.valor)::numeric),
                                  'n', count(*))
        from public.leituras l join public.sensores s on s.id = l.sensor_id
        where s.dispositivo_id = d.id and s.grandeza = 'latencia' and l.medido_em >= now() - interval '24 hours')
    ) as resumo
    from public.dispositivos d
    where d.casa_id = p_casa
      and exists (select 1 from public.sensores s where s.dispositivo_id = d.id and s.grandeza = 'sem_rede')
  ) x;

  return jsonb_build_object('agora', now(), 'desde', v_desde, 'dias', v_dias,
                            'queda_min_s', v_min_s, 'placas', v_placas);
end;
$$;


-- ---------------------------------------------------------------------
-- 12. Lembrete de guarda-chuva
-- ---------------------------------------------------------------------
-- Um por pessoa por dia. "avisado" = foi para a caixa de saída.
create table public.guarda_chuva_avisos (
  user_id  uuid not null references public.perfis (id) on delete cascade,
  dia      date not null,
  casa_id  uuid references public.casas (id) on delete set null,
  nivel    text not null check (nivel in ('leve', 'talvez', 'nao')),
  titulo   text not null,
  corpo    text not null,
  avisado  boolean not null default false,
  feito_em timestamptz not null default now(),
  primary key (user_id, dia)
);
alter table public.guarda_chuva_avisos enable row level security;
create policy "vejo meus lembretes" on public.guarda_chuva_avisos
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.guarda_chuva_avisos from anon;
grant select on public.guarda_chuva_avisos to authenticated;

-- Quem está na hora do lembrete agora (até 3 h depois do horário, para o
-- caso de a função ter ficado fora do ar) e ainda não recebeu hoje. A
-- previsão é a da casa escolhida, ou da primeira casa com localização.
create function privado.guarda_chuva_pendentes()
returns table (user_id uuid, casa_id uuid, latitude numeric, longitude numeric, dia date)
language sql stable security definer set search_path = ''
as $$
  with agora as (
    select now() at time zone privado.config_texto('fuso', 'America/Sao_Paulo') as local
  )
  select p.user_id, c.id, c.latitude, c.longitude, a.local::date
  from public.preferencias_aviso p
  cross join agora a
  cross join lateral (
    select c.id, c.latitude, c.longitude
    from public.casas c
    join public.moradores m on m.casa_id = c.id and m.user_id = p.user_id
    where c.latitude is not null and privado.ve_projeto_de(p.user_id, c.id, 'guarda_chuva')
    order by (c.id = p.casa_guarda_chuva) desc nulls last, m.entrou_em
    limit 1) c
  where p.guarda_chuva
    and a.local::time >= p.hora_guarda_chuva
    and a.local::time < p.hora_guarda_chuva + interval '3 hours'
    and not exists (select 1 from public.guarda_chuva_avisos g where g.user_id = p.user_id and g.dia = a.local::date);
$$;

-- A função decide (pela previsão) e conta aqui. Devolve true se avisou.
create function privado.concluir_guarda_chuva(
  p_user uuid, p_casa uuid, p_dia date, p_nivel text, p_titulo text, p_corpo text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_sempre boolean;
begin
  insert into public.guarda_chuva_avisos (user_id, dia, casa_id, nivel, titulo, corpo)
  values (p_user, p_dia, p_casa, p_nivel, left(p_titulo, 120), left(p_corpo, 400))
  on conflict (user_id, dia) do nothing;
  if not found then
    return false;  -- outra chamada já cuidou deste dia
  end if;
  select coalesce(p.guarda_chuva_sempre, false) into v_sempre from public.preferencias_aviso p where p.user_id = p_user;
  if p_nivel in ('leve', 'talvez') or coalesce(v_sempre, false) then
    if privado.avisar(p_user, p_casa, 'guarda_chuva', p_titulo, p_corpo, '#/guarda-chuva', false, false, 'guarda-chuva') is not null then
      update public.guarda_chuva_avisos set avisado = true where user_id = p_user and dia = p_dia;
      return true;
    end if;
  end if;
  return false;
end;
$$;


-- ---------------------------------------------------------------------
-- 13. O que a função "notificar" usa (ela entra direto no banco, com o
--     endereço que o próprio Supabase dá a ela: SUPABASE_DB_URL)
-- ---------------------------------------------------------------------
-- Pega até N avisos para entregar e trava por 2 minutos (duas chamadas ao
-- mesmo tempo não entregam o mesmo aviso duas vezes).
create function privado.pegar_notificacoes(p_limite int default 50)
returns setof jsonb
language sql volatile security definer set search_path = ''
as $$
  with alvo as (
    select n.id from public.notificacoes n
    where n.enviada_em is null and n.enviar_apos <= now()
      and (n.travada_ate is null or n.travada_ate < now())
    order by n.urgente desc, n.id
    limit greatest(1, least(p_limite, 200))
    for update skip locked
  ), marcadas as (
    update public.notificacoes n
    set travada_ate = now() + interval '2 minutes', tentativas = n.tentativas + 1
    from alvo where n.id = alvo.id
    returning n.*
  )
  select jsonb_build_object(
    'id', m.id, 'user_id', m.user_id, 'tipo', m.tipo, 'titulo', m.titulo, 'corpo', m.corpo,
    'url', m.url, 'tag', m.tag, 'ficticio', m.ficticio, 'urgente', m.urgente,
    'criada_em', m.criada_em, 'tentativas', m.tentativas,
    'aparelhos', coalesce((
      select jsonb_agg(jsonb_build_object('endpoint', i.endpoint, 'p256dh', i.p256dh, 'auth', i.auth))
      from public.inscricoes_push i where i.user_id = m.user_id), '[]'::jsonb))
  from marcadas m;
$$;

-- Resultado da entrega. tentar_de_novo: falha passageira (sem rede, 5xx,
-- 429): volta para a fila com espera crescente; desiste na 6ª tentativa.
create function privado.registrar_entrega(p_id bigint, p_entregues int, p_erro text, p_tentar_de_novo boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_tentar_de_novo then
    update public.notificacoes
    set travada_ate = null, erro = left(p_erro, 300),
        enviar_apos = now() + make_interval(mins => least(60, power(2, tentativas)::int))
    where id = p_id and tentativas < 6;
    if found then return; end if;
    update public.notificacoes
    set enviada_em = now(), aparelhos = 0, travada_ate = null,
        erro = left(coalesce(p_erro, 'falhou') || ' (desisti depois de 6 tentativas)', 300)
    where id = p_id;
    return;
  end if;
  update public.notificacoes
  set enviada_em = now(), aparelhos = p_entregues, travada_ate = null, erro = left(p_erro, 300)
  where id = p_id;
end;
$$;

-- Aparelho que o serviço de push disse que não existe mais (404/410).
create function privado.remover_inscricao(p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.inscricoes_push where endpoint = p_endpoint;
$$;

create function privado.marcar_inscricao(p_endpoint text, p_ok boolean)
returns void
language sql security definer set search_path = ''
as $$
  update public.inscricoes_push
  set ultimo_envio_em = case when p_ok then now() else ultimo_envio_em end,
      falhas = case when p_ok then 0 else falhas + 1 end
  where endpoint = p_endpoint;
$$;


-- ---------------------------------------------------------------------
-- 14. Agendamentos
-- ---------------------------------------------------------------------
-- A cada minuto: acorda a função se há aviso esperando, lembrete na hora
-- ou chaves por criar (essas, no máximo a cada 10 minutos).
create function privado.minuto()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.notificacoes n
             where n.enviada_em is null and n.enviar_apos <= now()
               and (n.travada_ate is null or n.travada_ate < now()))
     or exists (select 1 from privado.guarda_chuva_pendentes())
     or (public.chave_push() is null and extract(minute from now())::int % 10 = 0) then
    perform privado.acordar_notificador('minuto');
  end if;
end;
$$;

-- Avisos ficam 30 dias. Aviso que não saiu em 24 h (função fora do ar)
-- é dado como perdido, para a fila não crescer para sempre.
create function privado.limpar_avisos()
returns void
language sql security definer set search_path = ''
as $$
  update public.notificacoes
  set enviada_em = now(), aparelhos = 0, travada_ate = null,
      erro = coalesce(erro, 'não foi entregue em 24 horas (a função de avisos está publicada?)')
  where enviada_em is null and criada_em < now() - interval '24 hours';
  delete from public.notificacoes where criada_em < now() - interval '30 days';
  delete from public.guarda_chuva_avisos where feito_em < now() - interval '30 days';
$$;

select cron.schedule('avisos-minuto', '* * * * *', 'select privado.minuto()');
select cron.schedule('vigiar-placas', '*/5 * * * *', 'select privado.vigiar()');
select cron.schedule('limpar-avisos', '17 4 * * *', 'select privado.limpar_avisos()');


-- ---------------------------------------------------------------------
-- 15. Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on function
  public.configurar_projetos(uuid, jsonb),
  public.definir_aviso_placa(uuid, int),
  public.inscrever_push(text, text, text, text),
  public.cancelar_push(text),
  public.chave_push(),
  public.preparar_avisos(),
  public.notificacao_teste(),
  public.painel_estacao(uuid),
  public.painel_vigia(uuid, int),
  public.painel_internet(uuid, int)
from public, anon;

grant execute on function
  public.configurar_projetos(uuid, jsonb),
  public.definir_aviso_placa(uuid, int),
  public.inscrever_push(text, text, text, text),
  public.cancelar_push(text),
  public.chave_push(),
  public.preparar_avisos(),
  public.notificacao_teste(),
  public.painel_estacao(uuid),
  public.painel_vigia(uuid, int),
  public.painel_internet(uuid, int)
to authenticated;

revoke execute on function
  privado.config_texto(text, text), privado.config_numero(text, double precision),
  privado.num(double precision, int), privado.duracao_texto(double precision), privado.quando_texto(timestamptz),
  privado.criar_sensores_saude(uuid), privado.saude_na_placa_nova(),
  privado.limite_silencio_min(public.origem_dado, int, int),
  privado.ve_projeto_de(uuid, uuid, text), privado.destinatarios(uuid, text, boolean),
  privado.no_silencio(time, time, time),
  privado.avisar(uuid, uuid, text, text, text, text, boolean, boolean, text),
  privado.acordar_notificador(text), privado.ao_criar_notificacoes(),
  privado.nome_de(uuid), privado.avisar_sos_novo(), privado.avisar_sos_resposta(),
  privado.avisar_sos_resolvido(), privado.avisar_vez_banho(),
  privado.quedas_internet(uuid, timestamptz), privado.diagnostico_silencio(uuid, timestamptz, timestamptz),
  privado.vigiar(), privado.guarda_chuva_pendentes(),
  privado.concluir_guarda_chuva(uuid, uuid, date, text, text, text),
  privado.pegar_notificacoes(int), privado.registrar_entrega(bigint, int, text, boolean),
  privado.remover_inscricao(text), privado.marcar_inscricao(text, boolean),
  privado.minuto(), privado.limpar_avisos()
from public, anon, authenticated;
