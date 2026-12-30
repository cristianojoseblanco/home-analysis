# Estação do tempo: de onde vem cada número

A regra da página: **todo número, linha de gráfico e cartão diz de onde veio**.
Há três fontes, sempre com a mesma cor e a mesma etiqueta no app.

| Etiqueta | Cor | O que é |
| --- | --- | --- |
| **Nosso sensor** | verde (bolinha) | Medido pela nossa placa, na casa (BME280 e BH1750). |
| **Nosso modelo** | grafite (bolinha) | Conta feita pelo app com os números do nosso sensor: fórmulas da física ou estatística. |
| **Fonte externa** (Open-Meteo, ERA5, INMET) | azul-petróleo (losango) | Vem de fora da casa: previsão do tempo, reanálise ou estação oficial. |

Enquanto a placa for simulada, o que vem do sensor e do modelo aparece como
**fictício** (etiqueta listrada em amarelo, linha tracejada e marca d'água
"dados fictícios" nos gráficos). As fontes externas são sempre reais.

## As duas abas

- **Dia a dia**: para todo mundo da casa. Mostra a temperatura agora, a umidade,
  como está o ar, a luz, a mínima e a máxima de hoje (medidas e previstas),
  dicas para o dia, a temperatura das últimas 24 horas com a previsão das
  próximas 24, as próximas horas e os próximos dias.
- **Ciência**: para quem gosta de dados e equações. Mostra todas as fontes em
  detalhe, todos os números de agora, as equações com os valores de agora, a
  pressão e as frentes frias, a maré atmosférica, a comparação da placa com o
  Open-Meteo, com a reanálise ERA5 e com o INMET, a previsão de bolso de
  Zambretti e como os dados são tratados.

O app lembra, em cada aparelho, a última aba aberta.

## Cada número da tela, com a fonte

| Número | Fonte | Como |
| --- | --- | --- |
| Temperatura, umidade relativa, pressão na casa | Nosso sensor | BME280 (±1 °C, ±3%, ±1 hPa; ±0,12 hPa para variações) |
| Luz | Nosso sensor | BH1750 (1 a 65 mil lux, ±20%) |
| Mínima e máxima de hoje, medidas | Nosso sensor | Médias de 10 minutos do dia de hoje (horário de Brasília) |
| Ponto de orvalho | Nosso modelo | Magnus com as constantes de Sonntag (1990) |
| "O ar está" (confortável, abafado, seco) | Nosso modelo | Faixas do ponto de orvalho; umidade abaixo de 30% é ar seco |
| Sensação térmica (índice de calor) | Nosso modelo | Rothfusz (NOAA, 1990); no Dia a dia só aparece quando passa a temperatura em 1 °C ou mais |
| Umidade absoluta | Nosso modelo | Lei dos gases para o vapor |
| Déficit de pressão de vapor (VPD) | Nosso modelo | FAO-56 |
| Pressão ao nível do mar | Nosso modelo | Fórmula hipsométrica; a altitude da casa vem do Open-Meteo |
| Radiação estimada | Nosso modelo | Lux ÷ 120 (luz do dia) |
| Luz em palavras (escuro, nublado, sol forte) | Nosso modelo | Faixas de lux |
| Tendência da pressão em 3 h | Nosso modelo | Faixas da Organização Meteorológica Mundial |
| Frentes frias | Nosso modelo | A pressão sobe 3 hPa em 36 h e o ponto de orvalho cai 1 °C |
| Maré atmosférica | Nosso modelo | Senos de 24 h e 12 h por mínimos quadrados, depois de tirar a média móvel de 24 h |
| Previsão da pressão ajustada à placa | Nosso modelo sobre fonte externa | Open-Meteo + a diferença média dos últimos 7 dias |
| Viés, erro típico, correlação e reta de correção | Nosso modelo | Placa × Open-Meteo, ERA5 e INMET |
| Sol na varanda | Nosso modelo | Luz do sensor (em W/m²) ÷ radiação do céu do Open-Meteo |
| Previsão de bolso | Nosso modelo | Disco de Zambretti (1915), só como curiosidade |
| Céu agora, próximas horas, próximos dias, chuva prevista, mínima e máxima previstas | Open-Meteo | Previsão de hora em hora para a casa |
| Reanálise | ERA5 (ECMWF) | Grade de uns 30 km, com uns 5 dias de atraso |
| Estação oficial | INMET | De hora em hora, quando o dono configura a estação e o token |

## As equações

Com T em °C, UR em %, p em hPa e h em metros:

- **Ponto de orvalho** (Magnus–Sonntag):
  γ = ln(UR/100) + 17,62·T / (243,12 + T);
  T_d = 243,12·γ / (17,62 − γ)
- **Pressão de vapor de saturação**: e_s = 6,112·exp(17,62·T / (243,12 + T)) hPa
- **Umidade absoluta**: e = (UR/100)·e_s; ρ_v = 216,7·e / (T + 273,15) g/m³
- **Índice de calor** (Rothfusz, T em °F e R em %):
  HI = −42,379 + 2,04901523·T + 10,14333127·R − 0,22475541·T·R − 0,00683783·T² −
  0,05481717·R² + 0,00122874·T²·R + 0,00085282·T·R² − 0,00000199·T²·R²,
  com os ajustes da NOAA para ar muito seco ou muito úmido. Abaixo de uns
  27 °C vale a fórmula simples de Steadman: HI = 0,5·(T + 61 + (T − 68)·1,2 + 0,094·R).
- **VPD** (FAO-56): VPD = e_s·(1 − UR/100), com e_s = 0,6108·exp(17,27·T / (T + 237,3)) kPa
- **Pressão ao nível do mar** (hipsométrica, atmosfera padrão):
  p₀ = p·(1 − 0,0065·h / (T + 0,0065·h + 273,15))^(−5,257)
- **Maré atmosférica**: p(h) − p̄₂₄ₕ = A₁·cos(2π(h − φ₁)/24) + A₂·cos(2π(h − φ₂)/12)
- **Comparação**: viés = média de (placa − referência); erro típico = desvio-padrão
  (ou RMSE) da diferença; r = correlação de Pearson; reta placa ≈ a + b·referência
  por mínimos quadrados (o downscaling mais simples).

## Fontes externas

| Fonte | O que é | Atualização | Licença |
| --- | --- | --- | --- |
| [Open-Meteo](https://open-meteo.com/) | Previsão de hora em hora para a localização da casa (arredondada, uns 1 km), com os 7 dias anteriores. Modelos globais escolhidos pelo Open-Meteo, em grade de uns 10 a 30 km | O app busca a cada hora; sem internet, usa a última (até 12 horas) e avisa | CC BY 4.0 |
| [ERA5](https://open-meteo.com/en/docs/historical-weather-api) | Reanálise do ECMWF (Copernicus), pelo Open-Meteo. Grade de 0,25° | Uns 5 dias de atraso | Copernicus, via Open-Meteo (CC BY 4.0) |
| [INMET](https://portal.inmet.gov.br/) | Estação automática oficial (A771 Interlagos, A701 Mirante de Santana etc.) | O servidor busca uma vez por hora, com o token do dono | Dados públicos |

## Onde está no código

- `app/fontes.js`: as três fontes, as etiquetas e o catálogo (sensores, modelos e fontes externas).
- `app/graficos.js`: `chipFonte` (a etiqueta) e a legenda dos gráficos com a fonte de cada linha.
- `app/atmosfera.js`: as contas (ponto de orvalho, índice de calor, umidade absoluta, pressão ao nível do mar, frentes, maré, comparação).
- `app/estacao.js`: as duas abas.
- `app/oficiais.js` e `app/comparar.js`: placa × ERA5 e INMET.
- `app/previsao.js`: a busca no Open-Meteo.
- Testes: `testes/atmosfera.test.mjs` (contas, com a tabela da NOAA para o índice de calor) e `testes/fontes.test.mjs` (etiquetas).
