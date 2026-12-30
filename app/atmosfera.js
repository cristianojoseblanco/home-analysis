// Home Analysis — ciência do ar para a Estação do tempo.
// Funções puras (sem tela), testadas em testes/atmosfera.test.mjs.

import { mareAtmosferica, horaLocal, diaLocal } from './ciencia.js';

const HORA = 3600000;
const DIA = 24 * HORA;

// ---------------------------------------------------------------------------
// Grandezas derivadas
// ---------------------------------------------------------------------------

// Ponto de orvalho (fórmula de Magnus com as constantes de Sonntag, 1990):
// a temperatura em que o ar, resfriado, começaria a condensar.
export function pontoDeOrvalho(t, ur) {
  if (!(ur > 0) || !Number.isFinite(t)) return NaN;
  const g = Math.log(Math.min(ur, 100) / 100) + (17.62 * t) / (243.12 + t);
  return (243.12 * g) / (17.62 - g);
}

// Pressão reduzida ao nível do mar, a partir da pressão medida na altitude da
// casa (fórmula hipsométrica com a atmosfera padrão, a mesma das estações
// meteorológicas caseiras). É ela que dá para comparar com mapas e previsões.
export function nivelDoMar(p, altitude, t) {
  if (!Number.isFinite(p) || !Number.isFinite(altitude)) return NaN;
  const temp = Number.isFinite(t) ? t : 15;
  return p * Math.pow(1 - (0.0065 * altitude) / (temp + 0.0065 * altitude + 273.15), -5.257);
}

// Cada 1 hPa a menos ≈ 8,3 m mais alto (perto do chão, ar a ~20 °C).
export const METROS_POR_HPA = 8.3;

// ---------------------------------------------------------------------------
// Tendência da pressão em 3 horas (termos da Organização Meteorológica Mundial)
// ---------------------------------------------------------------------------
export function classificarTendencia(dp) {
  const a = Math.abs(dp);
  const sobe = dp > 0;
  if (a < 0.1) return { texto: 'estável', forca: 0 };
  if (a <= 1.5) return { texto: sobe ? 'subindo devagar' : 'caindo devagar', forca: 1 };
  if (a <= 3.5) return { texto: sobe ? 'subindo' : 'caindo', forca: 2 };
  if (a <= 6) return { texto: sobe ? 'subindo rápido' : 'caindo rápido', forca: 3 };
  return { texto: sobe ? 'subindo muito rápido' : 'caindo muito rápido', forca: 4 };
}

// pts: [{ t, y }] (médias horárias). Compara a última hora com a de 3 h antes.
export function tendencia3h(pts) {
  const ok = pts.filter((p) => Number.isFinite(p.y));
  if (ok.length < 2) return null;
  const ultimo = ok[ok.length - 1];
  const alvo = ultimo.t - 3 * HORA;
  let antes = null;
  for (const p of ok) if (Math.abs(p.t - alvo) <= 40 * 60000 && (!antes || Math.abs(p.t - alvo) < Math.abs(antes.t - alvo))) antes = p;
  if (!antes) return null;
  const dp = ultimo.y - antes.y;
  const c = classificarTendencia(dp);
  // Zambretti só distingue sobe/desce quando a mudança é clara (≥ 1,6 hPa em 3 h)
  return { dp, ...c, sentido: dp >= 1.6 ? 'sobe' : dp <= -1.6 ? 'desce' : 'estavel', de: antes.t, ate: ultimo.t };
}

// ---------------------------------------------------------------------------
// Zambretti (1915): a "previsão de bolso" pelo barômetro. Curiosidade
// histórica — o Open-Meteo usa modelos numéricos de verdade.
// ---------------------------------------------------------------------------
const ZAMBRETTI = [
  'Tempo firme e bom', 'Tempo bom', 'Melhorando, ficando bom', 'Bom, ficando instável',
  'Bom, com chance de pancadas', 'Razoável, melhorando', 'Razoável, com pancadas no começo',
  'Razoável, com pancadas mais tarde', 'Pancadas no começo, depois melhora', 'Variável, melhorando',
  'Razoável, pancadas prováveis', 'Meio instável, abrindo mais tarde', 'Instável, deve melhorar',
  'Pancadas com sol entre elas', 'Pancadas, ficando mais instável', 'Variável, alguma chuva',
  'Instável, com intervalos de sol', 'Instável, chuva mais tarde', 'Instável, alguma chuva',
  'Muito instável', 'Chuva de vez em quando, piorando', 'Chuva às vezes, muito instável',
  'Chuva frequente', 'Chuva, muito instável', 'Tempestuoso, pode melhorar', 'Tempestuoso, muita chuva',
];
// Para cada uma das 22 faixas de pressão (de 950 a 1050 hPa): a letra do
// disco quando a pressão sobe, fica estável ou cai.
const SOBE = [25, 25, 25, 24, 24, 19, 16, 12, 11, 9, 8, 6, 5, 2, 1, 1, 0, 0, 0, 0, 0, 0];
const ESTAVEL = [25, 25, 25, 25, 25, 25, 23, 23, 22, 18, 15, 13, 10, 4, 1, 1, 0, 0, 0, 0, 0, 0];
const DESCE = [25, 25, 25, 25, 25, 25, 25, 25, 23, 23, 21, 20, 17, 14, 7, 3, 1, 1, 1, 0, 0, 0];

export function zambretti(pMar, sentido, mes, { sul = true } = {}) {
  if (!Number.isFinite(pMar)) return null;
  const topo = 1050, base = 950, faixa = topo - base;
  const verao = sul ? (mes >= 10 || mes <= 3) : (mes >= 4 && mes <= 9);
  let p = pMar;
  if (verao && sentido === 'sobe') p += (7 / 100) * faixa;
  if (verao && sentido === 'desce') p -= (7 / 100) * faixa;
  if (p >= topo) p = topo - 1;
  // o passo arredondado (4,545 hPa) é o do disco original e das versões conhecidas
  let opcao = Math.floor((p - base) / Number((faixa / 22).toFixed(3)));
  const excepcional = opcao < 0 || opcao > 21;
  opcao = Math.max(0, Math.min(21, opcao));
  const indice = (sentido === 'sobe' ? SOBE : sentido === 'desce' ? DESCE : ESTAVEL)[opcao];
  return { letra: String.fromCharCode(65 + indice), texto: ZAMBRETTI[indice], excepcional };
}

// ---------------------------------------------------------------------------
// Frentes frias: a pressão cai, chega no fundo e sobe forte; o ar esfria.
// ---------------------------------------------------------------------------
// pressao, temperatura e umidade: [{ t, y }] em médias horárias.
// 1. Média móvel de 12 h na pressão: apaga a maré de 12 h (que sobe e desce
//    ~1 hPa duas vezes por dia) sem apagar a frente.
// 2. Fundo: o ponto mais baixo num raio de 18 h. Passagem: onde a pressão
//    sobe mais rápido nas 36 h seguintes.
// 3. Frente fria provável: a pressão sobe pelo menos 3 hPa em 36 h e o ar
//    fica mais seco — o ponto de orvalho médio das 24 h depois da passagem
//    fica pelo menos 1 °C abaixo do das 24 h antes. (Sem umidade, vale a
//    temperatura: 1,5 °C mais frio.) Médias de 24 h tiram o ciclo do dia.
export function detectarFrentes(pressao, temperatura, umidade = [], { subidaMin = 3, quedaOrvalhoMin = 1, quedaTMin = 1.5 } = {}) {
  const porHora = (pts) => new Map((pts || []).filter((p) => Number.isFinite(p.y)).map((p) => [Math.round(p.t / HORA), p.y]));
  const P = porHora(pressao), T = porHora(temperatura), U = porHora(umidade);
  const O = new Map([...T].filter(([h]) => U.has(h)).map(([h, t]) => [h, pontoDeOrvalho(t, U.get(h))]).filter(([, v]) => Number.isFinite(v)));
  const temOrvalho = O.size >= 48;
  const horas = [...P.keys()].sort((a, b) => a - b);
  if (horas.length < 72) return [];
  const liso = new Map();
  for (const h of horas) {
    const v = [];
    for (let k = h - 6; k < h + 6; k++) if (P.has(k)) v.push(P.get(k));
    if (v.length >= 10) liso.set(h, v.reduce((s, x) => s + x, 0) / v.length);
  }
  const media = (M, de, ate) => {
    const v = [];
    for (let h = de; h < ate; h++) if (M.has(h)) v.push(M.get(h));
    return v.length >= (ate - de) * 0.6 ? v.reduce((s, x) => s + x, 0) / v.length : NaN;
  };
  const achadas = [];
  for (const h of horas) {
    const p = liso.get(h);
    if (!Number.isFinite(p)) continue;
    let fundo = true, vizinhos = 0;
    for (let k = h - 18; k <= h + 18; k++) {
      const q = liso.get(k);
      if (!Number.isFinite(q)) continue;
      vizinhos++;
      if (q < p - 1e-9) { fundo = false; break; }
    }
    if (!fundo || vizinhos < 24) continue;
    let max = -Infinity, passagem = h, maisRapida = -Infinity;
    for (let k = h; k <= h + 36; k++) {
      if (liso.has(k)) max = Math.max(max, liso.get(k));
      const d = (liso.get(k + 3) ?? NaN) - (liso.get(k - 3) ?? NaN);
      if (d > maisRapida) { maisRapida = d; passagem = k; }
    }
    const subida = max - p;
    const quedaT = media(T, passagem, passagem + 24) - media(T, passagem - 24, passagem);
    const quedaOrvalho = temOrvalho ? media(O, passagem, passagem + 24) - media(O, passagem - 24, passagem) : NaN;
    const ar = temOrvalho ? quedaOrvalho <= -quedaOrvalhoMin : quedaT <= -quedaTMin;
    if (subida >= subidaMin && ar) {
      achadas.push({ t: passagem * HORA, fundo: h * HORA, subida, quedaT, quedaOrvalho, pressaoFundo: p });
    }
  }
  // fundos muito próximos são a mesma frente: fica o mais profundo
  const saida = [];
  for (const f of achadas) {
    const ult = saida[saida.length - 1];
    if (ult && f.fundo - ult.fundo < 48 * HORA) { if (f.pressaoFundo < ult.pressaoFundo) saida[saida.length - 1] = f; }
    else saida.push(f);
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Maré atmosférica: o "dia médio" da pressão (sem as frentes) e o ajuste
// ---------------------------------------------------------------------------
export function perfilMare(pts) {
  const mare = mareAtmosferica(pts);
  if (!mare) return null;
  const porHora = new Map(pts.map((p) => [Math.round(p.t / HORA), p.y]));
  const somas = Array(24).fill(0), contas = Array(24).fill(0);
  for (const [h, y] of porHora) {
    let s = 0, c = 0;
    for (let k = -12; k < 12; k++) { const v = porHora.get(h + k); if (v !== undefined) { s += v; c++; } }
    if (c !== 24) continue;
    const hl = horaLocal(h * HORA);
    somas[hl] += y - s / 24;
    contas[hl]++;
  }
  const medio = somas.map((s, i) => (contas[i] ? s / contas[i] : NaN));
  const ajuste = (hl) => mare.s1.amplitude * Math.cos((2 * Math.PI * (hl - mare.s1.horaMax)) / 24)
    + mare.s2.amplitude * Math.cos((4 * Math.PI * (hl - mare.s2.horasMax[0])) / 24);
  return { ...mare, medio, ajuste, dias: Math.min(...contas.filter(Boolean)) };
}

// ---------------------------------------------------------------------------
// Placa × modelo: diferença média, espalhamento e correlação
// ---------------------------------------------------------------------------
// placa: [{ t, y }] em médias horárias; modelo: { t: [ms], v: [valores] }.
export function compararSeries(placa, modelo, { desde = -Infinity, ate = Infinity } = {}) {
  const m = new Map();
  modelo.t.forEach((t, i) => { if (Number.isFinite(modelo.v[i])) m.set(t, modelo.v[i]); });
  const pares = [];
  for (const p of placa) {
    if (p.t < desde || p.t > ate || !Number.isFinite(p.y)) continue;
    const v = m.get(p.t);
    if (Number.isFinite(v)) pares.push([p.y, v]);
  }
  const n = pares.length;
  if (n < 12) return { n };
  const mp = pares.reduce((s, [a]) => s + a, 0) / n;
  const mm = pares.reduce((s, [, b]) => s + b, 0) / n;
  const dif = pares.map(([a, b]) => a - b);
  const vies = dif.reduce((s, x) => s + x, 0) / n;
  const desvio = Math.sqrt(dif.reduce((s, x) => s + (x - vies) ** 2, 0) / (n - 1));
  let sab = 0, saa = 0, sbb = 0;
  for (const [a, b] of pares) { sab += (a - mp) * (b - mm); saa += (a - mp) ** 2; sbb += (b - mm) ** 2; }
  return { n, vies, desvio, r: saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN, mae: dif.reduce((s, x) => s + Math.abs(x), 0) / n };
}

// Sol na varanda por hora do dia: quanto da luz que chega no topo das nuvens
// (radiação global do modelo) o sensor de luz enxerga, hora a hora. Perto
// de 1 = sol direto; perto de 0 = sombra. luz em lux; prev.ghi em W/m².
export function solPorHora(luz, prev, { luxPorWm2 = 120, minGhi = 80, dias = 7, agora = Date.now() } = {}) {
  const g = new Map();
  prev.t.forEach((t, i) => { if (Number.isFinite(prev.ghi[i]) && prev.ghi[i] >= minGhi) g.set(t, prev.ghi[i]); });
  const somaL = Array(24).fill(0), somaG = Array(24).fill(0), n = Array(24).fill(0);
  for (const p of luz) {
    if (p.t < agora - dias * DIA || !Number.isFinite(p.y)) continue;
    const ghi = g.get(p.t);
    if (!ghi) continue;
    const h = horaLocal(p.t);
    somaL[h] += p.y / luxPorWm2;
    somaG[h] += ghi;
    n[h]++;
  }
  return somaL.map((s, h) => (n[h] >= 2 ? { hora: h, fracao: s / somaG[h], n: n[h] } : null)).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Mais grandezas do ar (aba Dia a dia e aba Ciência da Estação)
// ---------------------------------------------------------------------------

// Pressão de vapor de saturação (Magnus com as constantes de Sonntag, 1990), em
// hPa: o máximo de vapor que o ar aguenta naquela temperatura.
export function pressaoSaturacao(t) {
  return Number.isFinite(t) ? 6.112 * Math.exp((17.62 * t) / (243.12 + t)) : NaN;
}

// Umidade absoluta (g/m³): quantos gramas de vapor de água há em cada metro
// cúbico de ar (lei dos gases com o vapor: ρv = e / (Rv·T), Rv = 461,5 J/(kg·K)).
export function umidadeAbsoluta(t, ur) {
  if (!Number.isFinite(t) || !Number.isFinite(ur) || ur < 0) return NaN;
  const e = (Math.min(ur, 100) / 100) * pressaoSaturacao(t); // hPa
  return (216.7 * e) / (t + 273.15);
}

// Índice de calor da NOAA (regressão de Rothfusz, 1990, com os ajustes do
// serviço de meteorologia dos EUA): a temperatura que o corpo "sente" com
// aquela umidade, à sombra e com vento fraco. Abaixo de uns 27 °C ele usa a
// fórmula simples de Steadman e fica perto da própria temperatura. Não vale
// para o frio (lá quem manda é o vento, que não medimos).
export function indiceDeCalor(t, ur) {
  if (!Number.isFinite(t) || !Number.isFinite(ur)) return NaN;
  const T = (t * 9) / 5 + 32; // a regressão foi feita em °F
  const R = Math.min(Math.max(ur, 0), 100);
  let hi = 0.5 * (T + 61 + (T - 68) * 1.2 + R * 0.094);
  if ((hi + T) / 2 >= 80) {
    hi = -42.379 + 2.04901523 * T + 10.14333127 * R - 0.22475541 * T * R - 0.00683783 * T * T
      - 0.05481717 * R * R + 0.00122874 * T * T * R + 0.00085282 * T * R * R - 0.00000199 * T * T * R * R;
    if (R < 13 && T >= 80 && T <= 112) hi -= ((13 - R) / 4) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
    else if (R > 85 && T >= 80 && T <= 87) hi += ((R - 85) / 10) * ((87 - T) / 5);
  }
  return ((hi - 32) * 5) / 9;
}

// Sensação térmica para a aba Dia a dia: só quando o calor úmido pesa (índice de
// calor pelo menos 1 °C acima da temperatura); senão, null (vale a temperatura).
export function sensacaoDeCalor(t, ur) {
  const hi = indiceDeCalor(t, ur);
  return Number.isFinite(hi) && hi >= t + 1 ? hi : null;
}

// Como está o ar, em palavras, pelo ponto de orvalho (escala usada na meteorologia).
export function conforto(orvalho, ur) {
  if (Number.isFinite(ur) && ur < 30) return { palavra: 'Ar seco', nivel: 'atencao' };
  if (!Number.isFinite(orvalho)) return null;
  if (orvalho >= 21) return { palavra: 'Muito abafado', nivel: 'atencao' };
  if (orvalho >= 18) return { palavra: 'Abafado', nivel: 'info' };
  if (orvalho >= 10) return { palavra: 'Confortável', nivel: 'bom' };
  return { palavra: 'Ar seco', nivel: 'info' };
}

// Luz do sensor (lux) em palavras. O BH1750 satura perto de 65 mil lux.
export function descreverLuz(lux) {
  if (!Number.isFinite(lux)) return '';
  if (lux < 10) return 'Escuro';
  if (lux < 1000) return 'Pouca luz';
  if (lux < 10000) return 'Nublado ou sombra';
  if (lux < 40000) return 'Sol entre nuvens';
  return 'Sol forte';
}

// Primeira hora com chance de chuva ≥ prob nas próximas `horas` horas da
// previsão (prev.t é o começo de cada hora; a hora em curso conta).
export function proximaChuva(prev, { agora = Date.now(), horas = 12, prob = 50 } = {}) {
  if (!prev?.t?.length) return null;
  for (let i = 0; i < prev.t.length; i++) {
    const t = prev.t[i];
    if (t + HORA <= agora) continue;
    if (t > agora + horas * HORA) break;
    if (Number.isFinite(prev.prob[i]) && prev.prob[i] >= prob) return { t, prob: prev.prob[i], mm: prev.mm?.[i] ?? null };
  }
  return null;
}

// Mínima e máxima do dia de hoje (calendário de Brasília), com a hora de cada.
export function extremosDoDia(pts, agora = Date.now()) {
  const hoje = diaLocal(agora);
  let min = null, max = null;
  for (const p of pts) {
    if (!Number.isFinite(p.y) || p.t > agora || diaLocal(p.t) !== hoje) continue;
    if (!min || p.y < min.y) min = p;
    if (!max || p.y > max.y) max = p;
  }
  return min ? { min, max } : null;
}

// Mínima e máxima previstas para o dia de hoje (horas que faltam e as que passaram).
export function extremosPrevistos(prev, agora = Date.now()) {
  if (!prev?.t?.length) return null;
  const hoje = diaLocal(agora);
  let min = Infinity, max = -Infinity;
  prev.t.forEach((t, i) => {
    if (diaLocal(t) !== hoje || !Number.isFinite(prev.temp[i])) return;
    min = Math.min(min, prev.temp[i]);
    max = Math.max(max, prev.temp[i]);
  });
  return Number.isFinite(min) ? { min, max } : null;
}
