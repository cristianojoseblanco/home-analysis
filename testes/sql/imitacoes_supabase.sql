-- Imitações mínimas do pg_cron e do pg_net, só para testar os SQL num
-- Postgres comum (fora do Supabase). NÃO rodar no Supabase.
--   cron.schedule / cron.unschedule: guardam o agendamento numa tabela.
--   net.http_post: guarda o pedido numa tabela em vez de chamar a internet.

create schema if not exists cron;
create table if not exists cron.job (
  jobid    bigserial primary key,
  jobname  text unique,
  schedule text,
  command  text
);
create or replace function cron.schedule(job_name text, schedule text, command text)
returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid;
$$;
create or replace function cron.unschedule(job_name text)
returns boolean language sql as $$
  with d as (delete from cron.job where jobname = job_name returning 1)
  select exists (select 1 from d);
$$;

create schema if not exists net;
create table if not exists net.pedidos (
  id         bigserial primary key,
  url        text,
  corpo      jsonb,
  cabecalhos jsonb,
  pedido_em  timestamptz not null default now()
);
create or replace function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer default 5000)
returns bigint language sql as $$
  insert into net.pedidos (url, corpo, cabecalhos) values (url, body, headers) returning id;
$$;
