-- =====================================================================
-- 011 · Placas (ESP32), sensores e leituras
-- Depende do 001 (casas) e do 008 (projetos e acesso).
--
-- O que entra:
--   • placas (dispositivos), cada uma com um token próprio. O banco guarda
--     só o hash (SHA-256) do token, nunca o token.
--   • sensores de cada placa (solo de cada planta, temperatura, umidade do
--     ar, pressão e luz) e as leituras deles.
--   • calibração do sensor de solo (seco/molhado), com histórico.
--
-- Dados fictícios × reais:
--   Toda placa nasce "simulado" ou "real" e isso nunca muda. Cada leitura
--   guarda a origem da placa que a mandou. Quem envia também declara a
--   origem (o simulador manda "simulado") e o banco recusa se não bater:
--   dado fictício nunca entra numa placa real, nem o contrário.
--
-- Acesso:
--   As tabelas ficam fechadas (RLS sem regras). Tudo passa por funções:
--   • a placa (ou o simulador) envia com o token: registrar_leituras e
--     config_dispositivo, as únicas liberadas sem login;
--   • o app lê pelas funções painel_planta, serie_leituras e
--     resumo_plantas, que conferem se a pessoa pode ver aquela planta
--     (mesma regra do 008: dono tudo, admin ativo/implementando, membro só
--     ativo liberado);
--   • cadastrar placa, gerar token, calibrar e apagar dados: só o dono
--     (ESP32 e automações são do Cristiano).
--
-- Como aplicar: SQL Editor → New query → colar tudo → Run.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tipos e referências
-- ---------------------------------------------------------------------
create type public.origem_dado as enum ('simulado', 'real');

-- O que um sensor mede. Os limites recusam valores impossíveis.
create table public.grandezas (
  chave     text primary key,
  nome      text not null,
  unidade   text not null,
  minimo    double precision not null,
  maximo    double precision not null,
  usa_bruto boolean not null default false  -- a placa manda a leitura bruta (ADC) e o banco converte
);
comment on table public.grandezas is 'O que cada sensor mede, com unidade e faixa aceita.';

insert into public.grandezas (chave, nome, unidade, minimo, maximo, usa_bruto) values
  ('umidade_solo', 'Umidade do solo', '%',   0,    4095,   true),   -- limites da leitura bruta (ADC de 12 bits)
  ('temperatura',  'Temperatura',     '°C',  -40,  85,     false),
  ('umidade_ar',   'Umidade do ar',   '%',   0,    100,    false),
  ('pressao',      'Pressão',         'hPa', 300,  1100,   false),
  ('luz',          'Luz',             'lx',  0,    200000, false);


-- ---------------------------------------------------------------------
-- 2. Placas
-- ---------------------------------------------------------------------
create table public.dispositivos (
  id                uuid primary key default gen_random_uuid(),
  casa_id           uuid not null references public.casas (id) on delete cascade,
  nome              text not null check (char_length(btrim(nome)) between 1 and 40),
  origem            public.origem_dado not null,
  modelo            text not null default 'ESP32 DevKit V1 (30 pinos)',
  token_hash        text not null unique,
  token_fim         text not null,                 -- 4 últimos caracteres, só para reconhecer
  ativo             boolean not null default true, -- pausada: recusa envios
  intervalo_s       int not null default 600 check (intervalo_s between 10 and 86400),
  firmware          text check (char_length(firmware) <= 40),
  ultimo_contato_em timestamptz,
  criado_por        uuid references public.perfis (id) on delete set null,
  criado_em         timestamptz not null default now()
);
create index dispositivos_casa on public.dispositivos (casa_id);
comment on table public.dispositivos is 'Placas (ESP32 reais ou simuladas). O token fica só como hash.';
comment on column public.dispositivos.origem is 'simulado = dados fictícios do simulador; real = sensor de verdade. Não muda depois de criada.';

-- A origem não muda depois de criada: o histórico depende dela.
create function privado.origem_fixa()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.origem is distinct from old.origem then
    raise exception 'A origem da placa (simulada ou real) não muda depois de criada.';
  end if;
  return new;
end;
$$;
create trigger origem_fixa before update of origem on public.dispositivos
  for each row execute function privado.origem_fixa();


-- ---------------------------------------------------------------------
-- 3. Sensores
-- ---------------------------------------------------------------------
-- Calibração padrão do sensor capacitivo v1.2 no ESP32 (ADC de 12 bits,
-- alimentado em 5 V): ~2800 no ar e ~1250 na água. Cada sensor muda um
-- pouco, por isso dá para calibrar no app.
create table public.sensores (
  id             uuid primary key default gen_random_uuid(),
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  casa_id        uuid not null references public.casas (id) on delete cascade,
  chave          text not null check (chave ~ '^[a-z0-9_]{1,50}$'),  -- nome que a placa usa no envio
  grandeza       text not null references public.grandezas (chave),
  projeto        text,          -- planta (projeto) atendida; vazio = ambiente da placa
  modelo         text,
  calib_seco     double precision,   -- só solo: leitura bruta no ar (0%)
  calib_molhado  double precision,   -- só solo: leitura bruta na água (100%)
  calib_padrao   boolean not null default true,
  calibrado_em   timestamptz,
  criado_em      timestamptz not null default now(),
  unique (dispositivo_id, chave),
  check (grandeza <> 'umidade_solo'
         or (calib_seco is not null and calib_molhado is not null and calib_seco - calib_molhado >= 300))
);
create index sensores_projeto on public.sensores (casa_id, projeto);
create index sensores_dispositivo on public.sensores (dispositivo_id);
comment on table public.sensores is 'Canais de cada placa. projeto vazio = sensor de ambiente (temperatura, ar, pressão, luz).';


-- ---------------------------------------------------------------------
-- 4. Leituras
-- ---------------------------------------------------------------------
-- A chave (sensor, instante) impede leitura repetida: a placa pode
-- reenviar o que guardou sem internet sem duplicar nada.
create table public.leituras (
  sensor_id   uuid not null references public.sensores (id) on delete cascade,
  medido_em   timestamptz not null,
  valor       double precision not null,  -- na unidade da grandeza (solo: % calibrado, pode passar de 0–100 se a calibração estiver fora)
  bruto       double precision,           -- solo: leitura do ADC, para recalcular se a calibração mudar
  origem      public.origem_dado not null,
  recebido_em timestamptz not null default now(),
  primary key (sensor_id, medido_em)
);
comment on table public.leituras is 'Leituras dos sensores. origem = simulado (fictício) ou real, copiada da placa.';


-- ---------------------------------------------------------------------
-- 5. Histórico de calibração
-- ---------------------------------------------------------------------
create table public.calibracoes (
  id        bigint generated always as identity primary key,
  sensor_id uuid not null references public.sensores (id) on delete cascade,
  tipo      text not null check (tipo in ('seco', 'molhado', 'padrao')),
  bruto     double precision,
  metodo    text not null check (metodo in ('ultima_leitura', 'manual', 'padrao')),
  feito_por uuid references public.perfis (id) on delete set null,
  feito_em  timestamptz not null default now()
);
create index calibracoes_sensor on public.calibracoes (sensor_id, feito_em desc);


-- ---------------------------------------------------------------------
-- 6. Tabelas fechadas: só as funções abaixo entram
-- ---------------------------------------------------------------------
alter table public.grandezas    enable row level security;
alter table public.dispositivos enable row level security;
alter table public.sensores     enable row level security;
alter table public.leituras     enable row level security;
alter table public.calibracoes  enable row level security;
revoke all on public.grandezas, public.dispositivos, public.sensores, public.leituras, public.calibracoes
  from anon, authenticated;


-- ---------------------------------------------------------------------
-- 7. Funções internas
-- ---------------------------------------------------------------------
create function privado.hash_token(p_token text)
returns text
language sql immutable set search_path = ''
as $$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$$;

-- "ha_" + 64 caracteres hexadecimais (244 bits aleatórios).
create function privado.novo_token()
returns text
language sql volatile set search_path = ''
as $$
  select 'ha_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
$$;

-- Solo: leitura bruta → % (0% = seco no ar, 100% = na água). Sem cortar
-- em 0–100: valor fora disso indica calibração a refazer.
create function privado.umidade_solo(p_bruto double precision, p_seco double precision, p_molhado double precision)
returns double precision
language sql immutable set search_path = ''
as $$
  select round(((p_seco - p_bruto) / nullif(p_seco - p_molhado, 0) * 100)::numeric, 1)::double precision;
$$;

-- Instante de um quadro: segundos desde 1970 (número) ou texto ISO 8601.
-- Sem instante = agora. Inválido = null.
create function privado.instante_quadro(p jsonb)
returns timestamptz
language plpgsql stable set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return now();
  elsif jsonb_typeof(p) = 'number' then
    return to_timestamp((p #>> '{}')::double precision);
  elsif jsonb_typeof(p) = 'string' then
    begin
      return (p #>> '{}')::timestamptz;
    exception when others then
      return null;
    end;
  end if;
  return null;
exception when others then
  return null;
end;
$$;

-- Pode ver este sensor? Pela planta dele; sensor de ambiente, por
-- qualquer planta da mesma placa que a pessoa possa ver.
create function privado.ve_sensor(p_sensor uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sensores s
    where s.id = p_sensor
      and (privado.eh_dono(s.casa_id)
        or (s.projeto is not null and privado.ve_projeto(s.casa_id, s.projeto))
        or (s.projeto is null and exists (
              select 1 from public.sensores o
              where o.dispositivo_id = s.dispositivo_id
                and o.projeto is not null
                and privado.ve_projeto(o.casa_id, o.projeto))))
  );
$$;

-- Dono da placa?
create function privado.dono_da_placa(p_dispositivo uuid)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_casa uuid;
begin
  select casa_id into v_casa from public.dispositivos where id = p_dispositivo;
  if v_casa is null or not privado.eh_dono(v_casa) then
    raise exception 'Placa não encontrada.';
  end if;
  return v_casa;
end;
$$;


-- ---------------------------------------------------------------------
-- 8. Cadastro de placas (só o dono)
-- ---------------------------------------------------------------------
-- Cria a placa com um sensor de solo por planta e, se pedido, os de
-- ambiente (BME280: temperatura, umidade, pressão; BH1750: luz).
-- Devolve o token UMA vez: o banco não guarda o token, só o hash.
create function public.criar_dispositivo(
  p_casa     uuid,
  p_nome     text,
  p_origem   public.origem_dado,
  p_plantas  text[] default '{}',
  p_ambiente boolean default true)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_token   text := privado.novo_token();
  v_id      uuid;
  v_plantas text[];
  v_planta  text;
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono da casa cadastra placas.';
  end if;
  if p_origem is null then
    raise exception 'Diga se a placa é simulada ou real.';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_plantas
  from unnest(coalesce(p_plantas, '{}')) as x where x is not null and x <> '';
  if cardinality(v_plantas) = 0 and not coalesce(p_ambiente, false) then
    raise exception 'Escolha pelo menos um sensor.';
  end if;
  foreach v_planta in array v_plantas loop
    if not exists (select 1 from public.projetos where casa_id = p_casa and chave = v_planta) then
      raise exception 'O projeto % não existe nesta casa.', v_planta;
    end if;
  end loop;

  insert into public.dispositivos (casa_id, nome, origem, token_hash, token_fim, criado_por)
  values (p_casa, btrim(p_nome), p_origem, privado.hash_token(v_token), right(v_token, 4), (select auth.uid()))
  returning id into v_id;

  foreach v_planta in array v_plantas loop
    insert into public.sensores (dispositivo_id, casa_id, chave, grandeza, projeto, modelo, calib_seco, calib_molhado)
    values (v_id, p_casa, 'solo_' || v_planta, 'umidade_solo', v_planta, 'Capacitivo v1.2', 2800, 1250);
  end loop;
  if coalesce(p_ambiente, false) then
    insert into public.sensores (dispositivo_id, casa_id, chave, grandeza, modelo) values
      (v_id, p_casa, 'temp',  'temperatura', 'BME280'),
      (v_id, p_casa, 'umid',  'umidade_ar',  'BME280'),
      (v_id, p_casa, 'press', 'pressao',     'BME280'),
      (v_id, p_casa, 'luz',   'luz',         'BH1750');
  end if;

  return jsonb_build_object('id', v_id, 'token', v_token, 'origem', p_origem);
end;
$$;

-- Novo token: o anterior para de funcionar na hora.
create function public.novo_token_dispositivo(p_dispositivo uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_token text := privado.novo_token();
begin
  perform privado.dono_da_placa(p_dispositivo);
  update public.dispositivos
  set token_hash = privado.hash_token(v_token), token_fim = right(v_token, 4)
  where id = p_dispositivo;
  return v_token;
end;
$$;

-- Pausar (recusa envios) ou retomar.
create function public.definir_dispositivo_ativo(p_dispositivo uuid, p_ativo boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform privado.dono_da_placa(p_dispositivo);
  update public.dispositivos set ativo = coalesce(p_ativo, false) where id = p_dispositivo;
end;
$$;

-- Apaga as leituras da placa (a placa continua cadastrada). Devolve quantas.
create function public.apagar_leituras_dispositivo(p_dispositivo uuid)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  perform privado.dono_da_placa(p_dispositivo);
  delete from public.leituras l
  using public.sensores s
  where s.id = l.sensor_id and s.dispositivo_id = p_dispositivo;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Exclui a placa, os sensores e as leituras.
create function public.excluir_dispositivo(p_dispositivo uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform privado.dono_da_placa(p_dispositivo);
  delete from public.dispositivos where id = p_dispositivo;
end;
$$;


-- ---------------------------------------------------------------------
-- 9. Envio pela placa (ou pelo simulador) — sem login, com token
-- ---------------------------------------------------------------------
-- Configuração da placa: nome, origem, intervalo e as chaves dos
-- sensores. O firmware e o simulador leem isto ao ligar.
create function public.config_dispositivo(p_token text)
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
    'sensores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'chave', s.chave, 'grandeza', s.grandeza, 'unidade', g.unidade,
               'projeto', s.projeto, 'modelo', s.modelo, 'envia_bruto', g.usa_bruto)
             order by s.chave)
      from public.sensores s join public.grandezas g on g.chave = s.grandeza
      where s.dispositivo_id = v_disp.id), '[]'::jsonb));
end;
$$;

-- Recebe leituras em quadros:
--   [{"t": 1766580000, "v": {"temp": 24.1, "umid": 61.5, "press": 925.3,
--                            "luz": 1830, "solo_cacto": 2105}}, ...]
--   • t: segundos desde 1970 (UTC) ou texto ISO com fuso; sem t = agora.
--   • v: chave do sensor → número. Sensor de solo manda a leitura BRUTA do
--     ADC (0–4095); o banco converte para % com a calibração.
--   • p_origem: o que quem envia declara ser (o simulador manda
--     'simulado'). Se não bater com a placa, nada é gravado.
-- Leitura repetida (mesmo sensor e instante) é ignorada.
-- Até 300 quadros e 16 sensores por quadro em cada envio.
create function public.registrar_leituras(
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
  v_n          int;
  v_idx        int := 0;
  v_aceitas    int := 0;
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

      insert into public.leituras (sensor_id, medido_em, valor, bruto, origem)
      values ((v_sensor ->> 'id')::uuid, v_instante, v_valor, v_bruto, v_disp.origem)
      on conflict (sensor_id, medido_em) do nothing;
      get diagnostics v_n = row_count;
      if v_n = 1 then
        v_aceitas := v_aceitas + 1;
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
    'erros', v_erros, 'origem', v_disp.origem, 'intervalo_s', v_disp.intervalo_s);
end;
$$;


-- ---------------------------------------------------------------------
-- 10. Leitura pelo app
-- ---------------------------------------------------------------------
-- Tudo de uma planta: placas, sensores (o de solo dela e os de ambiente
-- da mesma placa), última leitura, mínimo/máximo de hoje e totais por
-- origem. Confere se a pessoa pode ver a planta.
create function public.painel_planta(p_casa uuid, p_projeto text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hoje timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v_res  jsonb;
begin
  if not privado.ve_projeto(p_casa, p_projeto) then
    raise exception 'Projeto não encontrado.';
  end if;

  with solo as (
    select s.id, s.dispositivo_id from public.sensores s
    where s.casa_id = p_casa and s.projeto = p_projeto
  ),
  disp as (
    select d.* from public.dispositivos d
    where d.id in (select dispositivo_id from solo)
  ),
  sens as (
    select s.* from public.sensores s where s.id in (select id from solo)
    union all
    select s.* from public.sensores s
    where s.dispositivo_id in (select id from disp) and s.projeto is null
  )
  select jsonb_build_object(
    'agora', now(),
    'inicio_hoje', v_hoje,
    'dispositivos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'nome', d.nome, 'origem', d.origem, 'ativo', d.ativo,
               'modelo', d.modelo, 'intervalo_s', d.intervalo_s, 'firmware', d.firmware,
               'ultimo_contato_em', d.ultimo_contato_em, 'criado_em', d.criado_em)
             order by d.criado_em)
      from disp d), '[]'::jsonb),
    'sensores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'chave', s.chave, 'grandeza', s.grandeza, 'nome', g.nome, 'unidade', g.unidade,
               'projeto', s.projeto, 'modelo', s.modelo, 'dispositivo_id', s.dispositivo_id, 'origem', d.origem,
               'calibracao', case when s.grandeza = 'umidade_solo' then jsonb_build_object(
                   'seco', s.calib_seco, 'molhado', s.calib_molhado,
                   'padrao', s.calib_padrao, 'calibrado_em', s.calibrado_em) end,
               'ultima', case when u.medido_em is null then null else jsonb_build_object(
                   'valor', u.valor, 'bruto', u.bruto, 'medido_em', u.medido_em) end,
               'hoje', case when h.n = 0 then null else jsonb_build_object(
                   'minimo', h.minimo, 'maximo', h.maximo, 'media', h.media, 'n', h.n) end,
               'total', jsonb_build_object('n', c.n, 'primeira', c.primeira, 'ultima', c.ultima))
             order by s.projeto nulls last, s.chave)
      from sens s
      join public.grandezas g on g.chave = s.grandeza
      join public.dispositivos d on d.id = s.dispositivo_id
      left join lateral (
        select l.valor, l.bruto, l.medido_em from public.leituras l
        where l.sensor_id = s.id order by l.medido_em desc limit 1
      ) u on true
      left join lateral (
        select min(l.valor) as minimo, max(l.valor) as maximo, avg(l.valor) as media, count(*)::int as n
        from public.leituras l where l.sensor_id = s.id and l.medido_em >= v_hoje
      ) h on true
      left join lateral (
        select count(*)::int as n, min(l.medido_em) as primeira, max(l.medido_em) as ultima
        from public.leituras l where l.sensor_id = s.id
      ) c on true), '[]'::jsonb)
  ) into v_res;

  return v_res;
end;
$$;

-- Série de um sensor em intervalos (média, mínimo, máximo e quantas
-- leituras em cada um), separada por origem. Os intervalos começam à
-- meia-noite de Brasília. Volta um único JSON:
--   {"passo_min": 30, "pontos": [[epoch_s, media, min, max, n, "simulado"], ...]}
create function public.serie_leituras(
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
    select date_bin(make_interval(mins => p_passo_min), l.medido_em, timestamptz '2000-01-01 03:00:00+00') as instante,
           l.origem,
           avg(l.valor) as media, min(l.valor) as minimo, max(l.valor) as maximo, count(*)::int as n
    from public.leituras l
    where l.sensor_id = p_sensor and l.medido_em >= p_desde and l.medido_em < v_ate
    group by 1, 2
  ) b;

  return jsonb_build_object('sensor', p_sensor, 'passo_min', p_passo_min,
    'desde', p_desde, 'ate', v_ate, 'pontos', v_pontos);
end;
$$;

-- Para os cards do Início: a última umidade do solo de cada planta que a
-- pessoa pode ver. Se houver sensor real com leitura nos últimos 7 dias,
-- ele vence o simulado.
create function public.resumo_plantas(p_casa uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_res jsonb;
begin
  if not privado.eh_morador(p_casa) then
    raise exception 'Casa não encontrada.';
  end if;
  select coalesce(jsonb_object_agg(x.projeto, jsonb_build_object(
           'valor', x.valor, 'medido_em', x.medido_em, 'origem', x.origem,
           'sensor', x.sensor_id, 'ativo', x.ativo)), '{}'::jsonb)
    into v_res
  from (
    select distinct on (s.projeto)
           s.projeto, s.id as sensor_id, d.origem, d.ativo, u.valor, u.medido_em
    from public.sensores s
    join public.dispositivos d on d.id = s.dispositivo_id
    join lateral (
      select l.valor, l.medido_em from public.leituras l
      where l.sensor_id = s.id order by l.medido_em desc limit 1
    ) u on true
    where s.casa_id = p_casa
      and s.grandeza = 'umidade_solo'
      and s.projeto is not null
      and privado.ve_projeto(s.casa_id, s.projeto)
    order by s.projeto,
             (d.origem = 'real' and u.medido_em > now() - interval '7 days') desc,
             u.medido_em desc
  ) x;
  return v_res;
end;
$$;

-- Tela "Placas" (só o dono): placas, sensores, última leitura e totais.
create function public.placas_casa(p_casa uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not privado.eh_dono(p_casa) then
    raise exception 'Só o dono da casa vê as placas.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', d.id, 'nome', d.nome, 'origem', d.origem, 'ativo', d.ativo, 'modelo', d.modelo,
             'intervalo_s', d.intervalo_s, 'firmware', d.firmware, 'token_fim', d.token_fim,
             'ultimo_contato_em', d.ultimo_contato_em, 'criado_em', d.criado_em,
             'sensores', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', s.id, 'chave', s.chave, 'grandeza', s.grandeza, 'nome', g.nome,
                        'unidade', g.unidade, 'projeto', s.projeto, 'modelo', s.modelo,
                        'calib_padrao', s.calib_padrao, 'calibrado_em', s.calibrado_em,
                        'ultima', case when u.medido_em is null then null else jsonb_build_object(
                            'valor', u.valor, 'bruto', u.bruto, 'medido_em', u.medido_em) end,
                        'n', c.n)
                      order by s.projeto nulls last, s.chave)
               from public.sensores s
               join public.grandezas g on g.chave = s.grandeza
               left join lateral (
                 select l.valor, l.bruto, l.medido_em from public.leituras l
                 where l.sensor_id = s.id order by l.medido_em desc limit 1
               ) u on true
               left join lateral (
                 select count(*)::int as n from public.leituras l where l.sensor_id = s.id
               ) c on true
               where s.dispositivo_id = d.id), '[]'::jsonb))
           order by d.criado_em)
    from public.dispositivos d
    where d.casa_id = p_casa), '[]'::jsonb);
end;
$$;


-- ---------------------------------------------------------------------
-- 11. Calibração do sensor de solo (só o dono)
-- ---------------------------------------------------------------------
-- p_tipo: 'seco' (sensor no ar), 'molhado' (na água) ou 'padrao' (volta
-- aos valores de fábrica). p_bruto: a leitura bruta a usar — o app manda a
-- última leitura que mostrou na tela (p_metodo 'ultima_leitura') ou um
-- número digitado ('manual'). Depois recalcula todas as leituras do
-- sensor a partir da leitura bruta guardada.
create function public.calibrar_sensor(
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
    if p_metodo not in ('ultima_leitura', 'manual') then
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

  return jsonb_build_object('seco', v_s.calib_seco, 'molhado', v_s.calib_molhado,
    'padrao', v_s.calib_padrao, 'recalculadas', v_n);
end;
$$;


-- ---------------------------------------------------------------------
-- 12. Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on function
  public.criar_dispositivo(uuid, text, public.origem_dado, text[], boolean),
  public.novo_token_dispositivo(uuid),
  public.definir_dispositivo_ativo(uuid, boolean),
  public.apagar_leituras_dispositivo(uuid),
  public.excluir_dispositivo(uuid),
  public.config_dispositivo(text),
  public.registrar_leituras(text, jsonb, text, public.origem_dado),
  public.painel_planta(uuid, text),
  public.serie_leituras(uuid, timestamptz, timestamptz, int),
  public.resumo_plantas(uuid),
  public.placas_casa(uuid),
  public.calibrar_sensor(uuid, text, double precision, text)
from public, anon;

grant execute on function
  public.criar_dispositivo(uuid, text, public.origem_dado, text[], boolean),
  public.novo_token_dispositivo(uuid),
  public.definir_dispositivo_ativo(uuid, boolean),
  public.apagar_leituras_dispositivo(uuid),
  public.excluir_dispositivo(uuid),
  public.painel_planta(uuid, text),
  public.serie_leituras(uuid, timestamptz, timestamptz, int),
  public.resumo_plantas(uuid),
  public.placas_casa(uuid),
  public.calibrar_sensor(uuid, text, double precision, text)
to authenticated;

-- As duas portas da placa: sem login, protegidas pelo token.
grant execute on function
  public.config_dispositivo(text),
  public.registrar_leituras(text, jsonb, text, public.origem_dado)
to anon, authenticated;

-- Funções internas: ninguém de fora chama.
revoke execute on function
  privado.hash_token(text), privado.novo_token(),
  privado.umidade_solo(double precision, double precision, double precision),
  privado.instante_quadro(jsonb), privado.dono_da_placa(uuid), privado.origem_fixa()
from public, anon, authenticated;
grant execute on function privado.ve_sensor(uuid) to authenticated;
