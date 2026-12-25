// Home Analysis — a placa contra as fontes oficiais (Estação do tempo).
//
// Duas referências:
//   • ERA5 (reanálise do ECMWF, pelo Open-Meteo): o "tempo que fez" em uma
//     grade de ~30 km, juntando satélites, balões, aviões e estações. Chega
//     com uns 5 dias de atraso.
//   • INMET: a estação automática oficial mais perto (Interlagos fica a ~12 km
//     de São Bernardo), hora a hora.
// A diferença placa − referência mostra o microclima da varanda (sol na
// caixinha, parede quente, sombra) e erros do sensor. O viés por hora do dia
// separa os dois: erro de sensor é parecido o dia todo; sol na caixa aparece
// só nas horas de sol. Uma reta placa = a + b·referência é o "downscaling"
// mais simples: corrige a previsão da região para o ponto exato da casa.
// Sem dependências: roda no app e nos testes (Node).

const HORA = 3600000;

export const URL_ERA5 = 'https://archive-api.open-meteo.com/v1/archive';

const diaUTC = (t) => new Date(t).toISOString().slice(0, 10);

export function urlEra5(lat, lon, inicio, fim, base = URL_ERA5) {
  const p = new URLSearchParams({
    latitude: Number(lat).toFixed(2), longitude: Number(lon).toFixed(2),
    start_date: diaUTC(inicio), end_date: diaUTC(fim),
    hourly: 'temperature_2m,relative_humidity_2m,pressure_msl,surface_pressure',
    models: 'era5', timeformat: 'unixtime', timezone: 'GMT',
  });
  return `${base}?${p}`;
}

// Resposta do Open-Meteo → séries [{ t, y }] (valor instantâneo na hora cheia).
export function seriesEra5(j) {
  const h = j && j.hourly;
  const vazio = { temperatura: [], umidade: [], pressaoMar: [], pressaoSup: [], elevacao: null };
  if (!h || !Array.isArray(h.time)) return vazio;
  const pega = (campo) => h.time.map((s, i) => ({ t: s * 1000, y: h[campo] ? h[campo][i] : null })).filter((p) => Number.isFinite(p.y));
  return {
    temperatura: pega('temperature_2m'), umidade: pega('relative_humidity_2m'),
    pressaoMar: pega('pressure_msl'), pressaoSup: pega('surface_pressure'),
    elevacao: Number.isFinite(j.elevation) ? j.elevation : null,
  };
}

// Leituras do INMET que o banco guardou: [[t_s, temp, umid, pressão, orvalho, chuva]].
export function seriesInmet(leituras) {
  const pega = (k) => (leituras || []).map((l) => ({ t: l[0] * 1000, y: l[k] })).filter((p) => Number.isFinite(p.y));
  return { temperatura: pega(1), umidade: pega(2), pressao: pega(3), orvalho: pega(4), chuva: pega(5) };
}

// Junta as duas séries pela hora (a placa: média das leituras perto da hora cheia, ±30 min).
export function parearPorHora(placa, ref) {
  const porHora = new Map();
  for (const p of placa || []) {
    if (!Number.isFinite(p.y)) continue;
    const h = Math.round(p.t / HORA) * HORA;
    const g = porHora.get(h) || { s: 0, n: 0 };
    g.s += p.y;
    g.n += 1;
    porHora.set(h, g);
  }
  const pares = [];
  for (const r of ref || []) {
    const h = Math.round(r.t / HORA) * HORA;
    const g = porHora.get(h);
    if (g && Number.isFinite(r.y)) pares.push({ t: h, placa: g.s / g.n, ref: r.y });
  }
  return pares.sort((a, b) => a.t - b.t);
}

export function estatisticas(pares) {
  const n = pares.length;
  if (n < 2) return null;
  const d = pares.map((p) => p.placa - p.ref);
  const vies = d.reduce((s, x) => s + x, 0) / n;
  const rmse = Math.sqrt(d.reduce((s, x) => s + x * x, 0) / n);
  const mae = d.reduce((s, x) => s + Math.abs(x), 0) / n;
  const ma = pares.reduce((s, p) => s + p.placa, 0) / n;
  const mb = pares.reduce((s, p) => s + p.ref, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (const p of pares) {
    sab += (p.placa - ma) * (p.ref - mb);
    saa += (p.placa - ma) ** 2;
    sbb += (p.ref - mb) ** 2;
  }
  const r = saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
  // reta placa = a + b·ref (mínimos quadrados)
  const b = sbb > 0 ? sab / sbb : null;
  const a = b === null ? null : ma - b * mb;
  return { n, vies, rmse, mae, r, a, b, r2: r === null ? null : r * r };
}

// Viés médio por hora do dia (Brasília): [{ hora, vies, n }] para as 24 horas.
export function viesPorHora(pares) {
  const soma = Array.from({ length: 24 }, () => ({ s: 0, n: 0 }));
  for (const p of pares) {
    const h = new Date(p.t - 3 * HORA).getUTCHours();
    soma[h].s += p.placa - p.ref;
    soma[h].n += 1;
  }
  return soma.map((x, hora) => ({ hora, vies: x.n ? x.s / x.n : null, n: x.n }));
}

// Distância em km entre dois pontos (fórmula de haversine).
export function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
