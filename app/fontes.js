// Home Analysis — de onde vem cada número da Estação do tempo.
// Três tipos de fonte, sempre com a mesma cor e a mesma etiqueta no app:
//   sensor  (verde)  — medido aqui, pela nossa placa;
//   modelo  (grafite) — conta feita pelo app com os números do nosso sensor;
//   externo (azul-petróleo) — vem de fora: previsão, reanálise ou estação oficial.
// O que vem do sensor (ou de conta com ele) também diz se é real ou fictício.
// Sem tela aqui: os chips ficam em graficos.js. Testado em testes/fontes.test.mjs.

export const TIPOS_FONTE = {
  sensor: {
    rotulo: 'Nosso sensor',
    curto: 'Medido aqui',
    explica: 'Medido pela nossa placa, na casa.',
  },
  modelo: {
    rotulo: 'Nosso modelo',
    curto: 'Calculado por nós',
    explica: 'Conta feita pelo app com os números do nosso sensor: fórmulas da física ou estatística.',
  },
  externo: {
    rotulo: 'Fonte externa',
    curto: 'De fora',
    explica: 'Vem de fora da casa: previsão do tempo, reanálise ou estação oficial.',
  },
};

// fonte: { tipo: 'sensor'|'modelo'|'externo', origem: 'real'|'simulado', nome }
export function rotuloFonte(f) {
  if (!f || !TIPOS_FONTE[f.tipo]) return '';
  if (f.tipo === 'externo') return f.nome || TIPOS_FONTE.externo.rotulo;
  const base = TIPOS_FONTE[f.tipo].rotulo;
  return f.origem === 'simulado' ? `${base} · fictício` : base;
}

export function dicaFonte(f) {
  if (!f || !TIPOS_FONTE[f.tipo]) return '';
  const t = TIPOS_FONTE[f.tipo].explica;
  if (f.tipo === 'externo') return f.nome ? `${t} (${f.nome})` : t;
  return f.origem === 'simulado' ? `${t} Agora com dados fictícios, do simulador.` : t;
}

// Atalhos
export const sensor = (origem) => ({ tipo: 'sensor', origem: origem || 'simulado' });
export const modelo = (origem) => ({ tipo: 'modelo', origem: origem || 'simulado' });
export const externo = (nome) => ({ tipo: 'externo', nome });
// Conta que mistura duas origens: se uma é fictícia, a conta é fictícia.
export const juntarOrigens = (...origens) => (origens.some((o) => o === 'simulado') ? 'simulado' : 'real');

// Os sensores da placa (datasheets da Bosch e da ROHM).
export const SENSORES = [
  {
    nome: 'BME280',
    mede: 'Temperatura, umidade do ar e pressão',
    precisao: 'temperatura ±1 °C · umidade ±3% · pressão ±1 hPa (e ±0,12 hPa para variações)',
  },
  {
    nome: 'BH1750',
    mede: 'Luz (lux)',
    precisao: 'de 1 a 65 mil lux · ±20%',
  },
];

// As contas que o app faz com os números do sensor.
export const MODELOS = [
  { nome: 'Ponto de orvalho', como: 'Fórmula de Magnus (constantes de Sonntag, 1990)' },
  { nome: 'Sensação térmica (índice de calor)', como: 'Regressão de Rothfusz (NOAA, 1990)' },
  { nome: 'Umidade absoluta', como: 'Lei dos gases para o vapor de água' },
  { nome: 'Pressão ao nível do mar', como: 'Fórmula hipsométrica, atmosfera padrão' },
  { nome: 'Tendência da pressão em 3 h', como: 'Faixas da Organização Meteorológica Mundial' },
  { nome: 'Frentes frias', como: 'Regra nossa: a pressão sobe 3 hPa em 36 h e o ar seca' },
  { nome: 'Maré atmosférica', como: 'Senos de 24 h e 12 h por mínimos quadrados' },
  { nome: 'Placa × fontes externas', como: 'Viés, erro típico, correlação e reta de correção' },
  { nome: 'Previsão ajustada à placa', como: 'Open-Meteo + a diferença média dos últimos 7 dias' },
  { nome: 'Sol na varanda', como: 'Luz do sensor ÷ radiação do céu (Open-Meteo)' },
  { nome: 'Previsão de bolso', como: 'Disco de Zambretti (1915)' },
];

// As fontes de fora.
export const EXTERNAS = {
  'Open-Meteo': {
    nome: 'Open-Meteo',
    oque: 'Previsão do tempo de hora em hora para a localização da casa, com os 7 dias anteriores.',
    como: 'Modelos globais de previsão (o Open-Meteo escolhe os melhores para o local), em grade de uns 10 a 30 km.',
    quando: 'O app busca de novo a cada hora.',
    licenca: 'CC BY 4.0',
    url: 'https://open-meteo.com/',
  },
  ERA5: {
    nome: 'ERA5 (ECMWF)',
    oque: 'Reanálise: o retrato mais completo do tempo que já passou, juntando observações do mundo todo num modelo.',
    como: 'Grade de uns 30 km (0,25°), de hora em hora, pelo Open-Meteo.',
    quando: 'Chega com uns 5 dias de atraso.',
    licenca: 'Copernicus, via Open-Meteo (CC BY 4.0)',
    url: 'https://open-meteo.com/en/docs/historical-weather-api',
  },
  INMET: {
    nome: 'INMET',
    oque: 'Estação meteorológica automática oficial do governo.',
    como: 'Instrumentos calibrados, de hora em hora.',
    quando: 'O servidor busca uma vez por hora (precisa do token do INMET).',
    licenca: 'Dados públicos',
    url: 'https://portal.inmet.gov.br/',
  },
};
