// Previsão do tempo para a casa, pelo Open-Meteo (grátis, sem chave; dados sob
// CC BY 4.0). Pede 7 dias para trás, para calibrar contra os sensores da placa,
// e 10 dias para a frente. Guarda a resposta por 1 hora (na memória e no
// aparelho) para não pedir de novo a cada tela. Usada na rega das plantas, na
// Estação do tempo e no lembrete de guarda-chuva.

export const CREDITO = { nome: 'Open-Meteo.com', url: 'https://open-meteo.com/', licenca: 'CC BY 4.0' };

const HORA = 3600000;
const VALIDADE = HORA;
const memoria = new Map();

const chaveDe = (lat, lon) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

function lerGuardada(chave) {
  try {
    const t = localStorage.getItem(`ha-previsao2:${chave}`);
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

function guardar(chave, p) {
  try {
    localStorage.removeItem(`ha-previsao:${chave}`);   // formato antigo
    localStorage.setItem(`ha-previsao2:${chave}`, JSON.stringify(p));
  } catch { /* sem espaço: fica só na memória */ }
}

// Resposta do Open-Meteo → séries indexadas pelo início de cada hora, como as
// médias horárias do banco. Radiação, chuva, chance de chuva e o código do
// tempo do Open-Meteo valem para a hora anterior (o valor das 10h vale para
// 9h–10h); temperatura, umidade e pressão são do instante, então a média da
// hora é a média das duas pontas.
export function converter(j, agora = Date.now()) {
  const h = j.hourly;
  const t = h.time.map((s) => s * 1000);
  const indice = new Map(t.map((x, i) => [x, i]));
  const num = (v) => (Number.isFinite(v) ? v : null);
  const de = (nome, i) => num(h[nome] ? h[nome][i] : null);
  const meio = (nome, i, k) => {
    const a = de(nome, i), b = de(nome, k);
    return a === null ? null : b === null ? a : (a + b) / 2;
  };
  const saida = {
    buscadoEm: agora, elevacao: num(j.elevation),
    t: [], ghi: [], temp: [], ur: [], prob: [], mm: [], codigo: [], pressaoMar: [], pressaoSup: [],
  };
  for (let i = 0; i < t.length; i++) {
    const k = indice.get(t[i] + HORA);
    if (k === undefined) continue;
    saida.t.push(t[i]);
    saida.ghi.push(de('shortwave_radiation', k));
    saida.prob.push(de('precipitation_probability', k));
    saida.mm.push(de('precipitation', k));
    saida.codigo.push(de('weather_code', k));
    saida.temp.push(meio('temperature_2m', i, k));
    saida.ur.push(meio('relative_humidity_2m', i, k));
    saida.pressaoMar.push(meio('pressure_msl', i, k));
    saida.pressaoSup.push(meio('surface_pressure', i, k));
  }
  return saida;
}

// Códigos de tempo da OMM (WMO 4677) que o Open-Meteo usa → palavras.
export function descreverCodigo(c) {
  if (c === null || c === undefined) return '';
  if (c === 0) return 'Céu limpo';
  if (c <= 2) return 'Poucas nuvens';
  if (c === 3) return 'Nublado';
  if (c <= 48) return 'Neblina';
  if (c <= 57) return 'Garoa';
  if (c <= 67) return 'Chuva';
  if (c <= 77) return 'Neve';
  if (c <= 82) return 'Pancadas de chuva';
  if (c <= 86) return 'Pancadas de neve';
  return 'Trovoadas';
}

export function urlPrevisao(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lon.toFixed(2),
    hourly: 'shortwave_radiation,temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,pressure_msl,surface_pressure',
    past_days: '7', forecast_days: '10', timeformat: 'unixtime', timezone: 'GMT',
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

// Devolve { buscadoEm, elevacao, t[], ghi[], temp[], ur[], prob[], mm[],
// codigo[], pressaoMar[], pressaoSup[], velha? }. Sem internet, usa a última
// guardada (até 12 horas) e marca `velha`.
export async function previsaoHoraria(lat, lon, { agora = Date.now(), buscar = fetch } = {}) {
  const chave = chaveDe(lat, lon);
  const guardada = memoria.get(chave) || lerGuardada(chave);
  if (guardada && agora - guardada.buscadoEm < VALIDADE) return guardada;
  try {
    const r = await buscar(urlPrevisao(lat, lon));
    if (!r.ok) throw new Error(`a previsão do tempo respondeu ${r.status}`);
    const p = converter(await r.json(), agora);
    if (!p.t.length) throw new Error('previsão do tempo vazia');
    memoria.set(chave, p);
    guardar(chave, p);
    return p;
  } catch (e) {
    if (guardada && agora - guardada.buscadoEm < 12 * HORA) return { ...guardada, velha: true };
    throw e;
  }
}
