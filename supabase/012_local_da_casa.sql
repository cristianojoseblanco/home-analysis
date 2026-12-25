-- 012 · Localização aproximada da casa, para a previsão do tempo.
--
-- A previsão da rega das plantas passa a considerar o tempo (Open-Meteo). Para
-- isso o app precisa saber onde a casa fica, mas não o endereço: duas casas
-- decimais (cerca de 1 km) bastam. Quem edita a casa (dono e administradores,
-- pela regra "admin edita a casa" do 001) pode definir ou apagar; todos os
-- moradores podem ler, como o resto da casa.

alter table public.casas
  add column latitude  numeric(5, 2),
  add column longitude numeric(5, 2),
  add constraint casas_latitude_valida  check (latitude between -90 and 90),
  add constraint casas_longitude_valida check (longitude between -180 and 180),
  add constraint casas_local_completo   check ((latitude is null) = (longitude is null));

comment on column public.casas.latitude  is 'Latitude com 2 casas decimais (cerca de 1 km). Só para a previsão do tempo.';
comment on column public.casas.longitude is 'Longitude com 2 casas decimais (cerca de 1 km). Só para a previsão do tempo.';
