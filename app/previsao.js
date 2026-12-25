// Previsão do tempo para a casa, pelo Open-Meteo (grátis, sem chave; dados sob
// CC BY 4.0). Pede 7 dias para trás, para calibrar contra os sensores da placa,
// e 10 dias para a frente. Guarda a resposta por 1 hora (na memória e no
// aparelho) para não pedir de novo a cada tela.

export const CREDITO = { nome: 'Open-Meteo.com', url: 'https://open-meteo.com/', licenca: 'CC BY 4.0' };

const HORA = 3600000;
const VALIDADE = HORA;
const memoria = new Map();

const chaveDe = (lat, lon) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

function lerGuardada(chave) {
  try {
    const t = localStorage.getItem(`ha-previsao:${chave}`);
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

function guardar(chave, p) {
  try { localStorage.setItem(`ha-previsao:${chave}`, JSON.stringify(p)); } catch { /* sem espaço: fica só na memória */ }
}

// Resposta do Open-Meteo → séries indexadas pelo início de cada hora, como as
// médias horárias do banco. A radiação do Open-Meteo é a média da hora
// anterior (o valor das 10h vale para 9h–10h); temperatura e umidade são do
// instante, então a média da hora é a média das duas pontas.
export function converter(j, agora = Date.now()) {
  const h = j.hourly;
  const t = h.time.map((s) => s * 1000);
  const indice = new Map(t.map((x, i) => [x, i]));
  const num = (v) => (Number.isFinite(v) ? v : null);
  const meio = (a, b) => (num(a) === null ? null : num(b) === null ? a : (a + b) / 2);
  const saida = { buscadoEm: agora, t: [], ghi: [], temp: [], ur: [], elevacao: num(j.elevation) };
  for (let i = 0; i < t.length; i++) {
    const k = indice.get(t[i] + HORA);
    if (k === undefined) continue;
    saida.t.push(t[i]);
    saida.ghi.push(num(h.shortwave_radiation[k]));
    saida.temp.push(meio(h.temperature_2m[i], h.temperature_2m[k]));
    saida.ur.push(meio(h.relative_humidity_2m[i], h.relative_humidity_2m[k]));
  }
  return saida;
}

export function urlPrevisao(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lon.toFixed(2),
    hourly: 'shortwave_radiation,temperature_2m,relative_humidity_2m',
    past_days: '7', forecast_days: '10', timeformat: 'unixtime', timezone: 'GMT',
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

// Devolve { buscadoEm, t[], ghi[], temp[], ur[], velha? }. Sem internet, usa a
// última guardada (até 12 horas) e marca `velha`.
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
