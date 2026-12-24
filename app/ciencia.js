// Home Analysis — contas da página de Ciência das plantas.
// Módulo puro: recebe séries e devolve números, sem tela e sem banco.
// Testes: node --test testes/

const HORA = 3600000;
export const LN2 = Math.log(2);
export const FATOR_PPFD_SOL = 0.0185; // µmol·m⁻²·s⁻¹ por lux, para luz do dia
export const DRENAGEM_H = 8;          // horas depois da rega em que a água em excesso ainda escorre

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

// Sorteador determinístico (mulberry32): o bootstrap dá o mesmo resultado a
// cada vez que a tela é desenhada.
export function sorteador(semente = 1) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quantil(valores, q) {
  const v = valores.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const pos = (v.length - 1) * q;
  const i = Math.floor(pos);
  return i + 1 < v.length ? v[i] + (pos - i) * (v[i + 1] - v[i]) : v[i];
}

// Quantil que aceita +Infinito ("nunca chega"): se a posição cai no meio dos
// infinitos, o quantil é infinito. Usado na previsão, onde ignorar os casos que
// nunca chegam ao limiar daria um intervalo otimista demais.
export function quantilComInfinito(valores, q) {
  const v = valores.filter((x) => !Number.isNaN(x)).sort((a, b) => (a === b ? 0 : a - b));
  if (!v.length) return NaN;
  const pos = (v.length - 1) * q;
  const i = Math.floor(pos), f = pos - i;
  if (i + 1 >= v.length || f === 0) return v[i];
  if (!Number.isFinite(v[i + 1])) return Infinity;
  return v[i] + f * (v[i + 1] - v[i]);
}

export const media = (v) => v.reduce((s, x) => s + x, 0) / v.length;

export function mediana(v) { return quantil(v, 0.5); }

// Pontos do banco ([epoch_s, média, mín, máx, n, origem]) → objetos.
export function dePontos(pontos) {
  return (pontos || []).map(([t, y, min, max, n, origem]) => ({
    t: t * 1000, y: Number(y), min: Number(min), max: Number(max), n, origem,
  }));
}

// Resolve A·x = b (A pequena, n×n) por eliminação de Gauss com pivô parcial.
export function resolver(A, b) {
  const n = b.length;
  const M = A.map((linha, i) => [...linha, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = c + 1; i < n; i++) {
      const f = M[i][c] / M[c][c];
      for (let j = c; j <= n; j++) M[i][j] -= f * M[c][j];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

function inversa3(A) {
  const id = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const cols = id.map((e) => resolver(A, e));
  if (cols.some((c) => !c)) return null;
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => cols[j][i]));
}

// Data local (America/Sao_Paulo) no formato AAAA-MM-DD e hora local 0–23.
const fmtDia = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtHora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' });
export const diaLocal = (t) => fmtDia.format(new Date(t));
export const horaLocal = (t) => Number(fmtHora.format(new Date(t)));

// ---------------------------------------------------------------------------
// Solo: regas, secagem e previsão
// ---------------------------------------------------------------------------

// Rega = subida forte da umidade (≥ salto pontos) em até `janelaMin`
// minutos, que continua alta `confirmaH` horas depois (pico isolado de
// interferência não conta). Funciona igual com dado real ou fictício.
export function detectarRegas(pts, { salto = 8, janelaMin = 120, confirmaH = 3 } = {}) {
  const regas = [];
  let i = 1;
  while (i < pts.length) {
    const base = pts[i - 1];
    let fim = i;
    while (fim + 1 < pts.length && pts[fim + 1].t - base.t <= janelaMin * 60000) fim++;
    let pico = i;
    for (let j = i; j <= fim; j++) if (pts[j].y > pts[pico].y) pico = j;
    if (pts[pico].y - base.y >= salto) {
      let k = pico;
      while (k < pts.length - 1 && pts[k].t < pts[pico].t + confirmaH * HORA) k++;
      if (pts[k].y - base.y >= salto * 0.5) {
        // acompanha a subida até o pico de verdade (a rega pode cair no meio de um intervalo)
        while (pico + 1 < pts.length && pts[pico + 1].y > pts[pico].y - 0.5
               && pts[pico + 1].t - pts[pico].t <= janelaMin * 60000) pico++;
        let s = i;
        while (s < pico && pts[s].y - base.y < salto * 0.3) s++;
        const anterior = regas[regas.length - 1];
        if (anterior && pts[s].t - anterior.fimSubida <= 3 * HORA) {
          anterior.depois = Math.max(anterior.depois, pts[pico].y);   // mesma rega, em duas etapas
          anterior.fimSubida = pts[pico].t;
        } else {
          regas.push({ t: pts[s].t, indice: s, antes: base.y, depois: pts[pico].y, fimSubida: pts[pico].t });
        }
        i = pico + 1;
        continue;
      }
    }
    i++;
  }
  return regas;
}

// Trechos de secagem: depois de cada rega (pulando a drenagem) até a próxima.
export function trechosDeSecagem(pts, regas, drenagemH = DRENAGEM_H) {
  const limites = [...regas.map((r) => r.t), Infinity];
  const trechos = [];
  if (!regas.length) {
    if (pts.length) trechos.push({ rega: null, inicio: pts[0].t, pontos: pts.slice() });
    return trechos;
  }
  for (let r = 0; r < regas.length; r++) {
    const inicio = regas[r].t + drenagemH * HORA;
    const pontos = pts.filter((p) => p.t >= inicio && p.t < limites[r + 1]);
    trechos.push({ rega: regas[r], inicio, pontos });
  }
  return trechos;
}

const modeloExp = (p, t) => p[0] + p[1] * Math.exp(-p[2] * t);

// Ajuste de y = θr + A·e^(−k·t) (t em horas) por Levenberg-Marquardt.
// Devolve θr, A, k, τ = 1/k (horas), meia-vida, R², desvio dos resíduos e
// erros-padrão aproximados (pela matriz de covariância). Null se não der.
export function ajustarExponencial(ts, ys, chute = null, { rFixo = null } = {}) {
  const n = ts.length;
  if (n < 12 || ys.length !== n) return null;
  const span = ts[n - 1] - ts[0];
  if (!(span >= 18)) return null;
  const fixo = Number.isFinite(rFixo);
  if (fixo && Math.min(...ys) <= rFixo + 0.5) return null;

  let p;
  if (chute) p = [fixo ? rFixo : chute.r, chute.a, chute.k];
  else {
    const ymin = Math.min(...ys), ymax = Math.max(...ys);
    const r0 = fixo ? rFixo : ymin - Math.max(1, 0.15 * (ymax - ymin));
    // regressão de ln(y − r0) contra t dá o primeiro chute de k e A
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const ly = Math.log(Math.max(ys[i] - r0, 1e-6));
      sx += ts[i]; sy += ly; sxx += ts[i] * ts[i]; sxy += ts[i] * ly;
    }
    const inc = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const k0 = Math.max(-inc, 1e-4);
    const a0 = Math.exp((sy - inc * sx) / n);
    p = [r0, a0, k0];
  }

  const sse = (q) => { let s = 0; for (let i = 0; i < n; i++) { const e = ys[i] - modeloExp(q, ts[i]); s += e * e; } return s; };
  let atual = sse(p);
  let lambda = 1e-3;
  let JTJ = null;
  for (let iter = 0; iter < 200; iter++) {
    JTJ = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const JTr = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const e = Math.exp(-p[2] * ts[i]);
      const J = [1, e, -p[1] * ts[i] * e];
      const res = ys[i] - (p[0] + p[1] * e);
      for (let a = 0; a < 3; a++) {
        JTr[a] += J[a] * res;
        for (let b = 0; b < 3; b++) JTJ[a][b] += J[a] * J[b];
      }
    }
    let aceitou = false;
    for (let tentativa = 0; tentativa < 20; tentativa++) {
      let d;
      if (fixo) {   // só A e k mudam
        const A2 = [[JTJ[1][1] * (1 + lambda) + 1e-12, JTJ[1][2]], [JTJ[2][1], JTJ[2][2] * (1 + lambda) + 1e-12]];
        const d2 = resolver(A2, [JTr[1], JTr[2]]);
        d = d2 && [0, d2[0], d2[1]];
      } else {
        const A = JTJ.map((linha, a) => linha.map((v, b) => (a === b ? v * (1 + lambda) + 1e-12 : v)));
        d = resolver(A, JTr);
      }
      if (!d) { lambda *= 10; continue; }
      const q = [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
      if (q[2] <= 1e-6 || q[1] <= 0 || !Number.isFinite(q[0])) { lambda *= 4; continue; }
      const novo = sse(q);
      if (novo < atual) {
        const melhora = (atual - novo) / Math.max(atual, 1e-12);
        p = q; atual = novo; lambda = Math.max(lambda / 3, 1e-12); aceitou = true;
        if (melhora < 1e-10) iter = 200;
        break;
      }
      lambda *= 4;
    }
    if (!aceitou) break;
  }

  const ym = media(ys);
  let sst = 0;
  for (const y of ys) sst += (y - ym) * (y - ym);
  const s2 = atual / Math.max(n - (fixo ? 2 : 3), 1);
  let ep = [NaN, NaN, NaN];
  if (JTJ && fixo) {
    const det = JTJ[1][1] * JTJ[2][2] - JTJ[1][2] * JTJ[2][1];
    if (det > 0) ep = [0, Math.sqrt(JTJ[2][2] / det * s2), Math.sqrt(JTJ[1][1] / det * s2)];
  } else if (JTJ) {
    const inv = inversa3(JTJ);
    if (inv) ep = inv.map((linha, i) => Math.sqrt(Math.max(linha[i] * s2, 0)));
  }
  const [r, a, k] = p;
  return {
    r, a, k, rFixo: fixo,
    tau: 1 / k,                       // horas
    meiaVida: LN2 / k,                // horas
    r2: sst > 0 ? 1 - atual / sst : NaN,
    desvio: Math.sqrt(s2),
    n,
    ep: { r: ep[0], a: ep[1], k: ep[2], tau: ep[2] / (k * k) },
  };
}

export const valorModelo = (aj, tHoras) => aj.r + aj.a * Math.exp(-aj.k * tHoras);

// Em quantas horas (desde o início do trecho) o modelo chega ao limiar.
// Infinity se nunca chega (o solo estaciona acima dele).
export function horasAteLimiar(aj, limiar) {
  if (limiar <= aj.r) return Infinity;
  if (limiar >= aj.r + aj.a) return 0;
  return -Math.log((limiar - aj.r) / aj.a) / aj.k;
}

// Bootstrap em blocos móveis dos resíduos: refaz o ajuste B vezes com
// resíduos sorteados em blocos de `blocoH` horas (os resíduos de horas
// vizinhas se parecem — o solo seca em degraus —, e sortear um a um daria um
// intervalo otimista demais). Devolve quantis de τ e do tempo até o limiar.
export function bootstrapBlocos(ts, ys, aj, { B = 200, blocoH = 12, limiar = null, semente = 7 } = {}) {
  const opcoes = aj.rFixo ? { rFixo: aj.r } : {};
  const n = ts.length;
  const ychap = ts.map((t) => valorModelo(aj, t));
  const res = ys.map((y, i) => y - ychap[i]);
  const passo = mediana(ts.slice(1).map((t, i) => t - ts[i])) || 0.5;
  const L = Math.max(2, Math.min(n - 1, Math.round(blocoH / passo)));
  const sortear = sorteador(semente);
  const taus = [], horas = [], amostras = [];
  let nunca = 0, validos = 0;
  for (let b = 0; b < B; b++) {
    const e = [];
    while (e.length < n) {
      const s = Math.floor(sortear() * (n - L + 1));
      for (let j = s; j < s + L && e.length < n; j++) e.push(res[j]);
    }
    const yb = ychap.map((y, i) => y + e[i]);
    const ab = ajustarExponencial(ts, yb, aj, opcoes);
    if (!ab) continue;
    validos++;
    taus.push(ab.tau);
    amostras.push({ r: ab.r, a: ab.a, k: ab.k });
    if (limiar !== null) {
      const h = horasAteLimiar(ab, limiar);
      if (Number.isFinite(h)) horas.push(h); else { horas.push(Infinity); nunca++; }
    }
  }
  const q = (v) => ({ p05: quantil(v, 0.05), p50: quantil(v, 0.5), p95: quantil(v, 0.95) });
  return {
    B: validos,
    blocoH: L * passo,
    tau: q(taus),
    horas: horas.length ? { p05: quantilComInfinito(horas, 0.05), p50: quantilComInfinito(horas, 0.5), p95: quantilComInfinito(horas, 0.95) } : null,
    nunca: validos ? nunca / validos : 0,
    amostras,
  };
}

// Faixa de 90% das curvas do bootstrap em cada instante (horas do trecho).
export function faixaDoModelo(amostras, tsHoras) {
  return tsHoras.map((t) => {
    const v = amostras.map((p) => p.r + p.a * Math.exp(-p.k * t));
    return [t, quantil(v, 0.05), quantil(v, 0.95)];
  });
}

// Velocidade relativa de secagem por hora do dia: −Δln(θ − θr)/Δt, em % da
// água disponível por hora. Mostra que o solo seca de dia (sol) e quase
// para à noite — o que o modelo exponencial simples não captura.
export function secagemPorHora(pts, regas, r, { passoMaxMin = 45, drenagemH = DRENAGEM_H } = {}) {
  const fora = (t) => regas.some((g) => t >= g.t - HORA && t <= g.t + drenagemH * HORA);
  const soma = new Array(24).fill(0), cont = new Array(24).fill(0);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dt = (b.t - a.t) / HORA;
    if (dt <= 0 || dt * 60 > passoMaxMin || fora(a.t) || fora(b.t)) continue;
    const da = a.y - r, db = b.y - r;
    if (da <= 1 || db <= 1) continue;
    const taxa = -(Math.log(db) - Math.log(da)) / dt * 100;
    const h = horaLocal(a.t);
    soma[h] += taxa; cont[h]++;
  }
  return soma.map((s, h) => ({ hora: h, taxa: cont[h] ? s / cont[h] : null, n: cont[h] }));
}

// ---------------------------------------------------------------------------
// Luz
// ---------------------------------------------------------------------------

// Integral diária de luz (DLI, mol·m⁻²·dia⁻¹) a partir de médias de lux em
// intervalos de `passoMin`. Cobertura = fração do dia com dado.
export function luzDiaria(pts, { passoMin = 10, fator = FATOR_PPFD_SOL } = {}) {
  const dias = new Map();
  for (const p of pts) {
    const d = diaLocal(p.t);
    const x = dias.get(d) || { dia: d, soma: 0, intervalos: 0, origens: new Set() };
    x.soma += p.y * passoMin * 60;
    x.intervalos++;
    x.origens.add(p.origem);
    dias.set(d, x);
  }
  return [...dias.values()].map((x) => ({
    dia: x.dia,
    dli: x.soma * fator / 1e6,
    cobertura: Math.min(1, x.intervalos * passoMin / 1440),
    origem: x.origens.size === 1 ? [...x.origens][0] : 'misto',
  }));
}

// ---------------------------------------------------------------------------
// Ar
// ---------------------------------------------------------------------------

// Déficit de pressão de vapor (kPa): quanto o ar "puxa" água das folhas.
export function vpd(tC, ur) {
  const es = 0.6108 * Math.exp((17.27 * tC) / (tC + 237.3));
  return es * (1 - ur / 100);
}

// Maré atmosférica: a média móvel de 24 h tira as mudanças do tempo
// (frentes) e deixa só o ciclo diário; nele ajustamos senos de 24 h (S1) e
// 12 h (S2) por mínimos quadrados. Pede pressão em médias horárias.
export function mareAtmosferica(pts) {
  const porHora = new Map(pts.map((p) => [Math.round(p.t / HORA), p.y]));
  const horas = [...porHora.keys()].sort((a, b) => a - b);
  const resid = [];
  for (const h of horas) {
    let s = 0, c = 0;
    for (let k = -12; k < 12; k++) {
      const v = porHora.get(h + k);
      if (v !== undefined) { s += v; c++; }
    }
    if (c === 24) resid.push({ t: h * HORA, r: porHora.get(h) - s / 24 });
  }
  if (resid.length < 72) return null;
  const w = (2 * Math.PI) / 24;
  const base = (t) => {
    const hl = horaLocal(t) + (new Date(t).getUTCMinutes() / 60);
    return [Math.cos(w * hl), Math.sin(w * hl), Math.cos(2 * w * hl), Math.sin(2 * w * hl)];
  };
  const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const b = [0, 0, 0, 0];
  let ss = 0;
  for (const { t, r } of resid) {
    const x = base(t);
    for (let i = 0; i < 4; i++) {
      b[i] += x[i] * r;
      for (let j = 0; j < 4; j++) A[i][j] += x[i] * x[j];
    }
    ss += r * r;
  }
  const c = resolver(A, b);
  if (!c) return null;
  let sse = 0;
  for (const { t, r } of resid) {
    const x = base(t);
    const e = r - (c[0] * x[0] + c[1] * x[1] + c[2] * x[2] + c[3] * x[3]);
    sse += e * e;
  }
  const hora = (a, s, ciclos) => (((Math.atan2(s, a) / (2 * Math.PI)) * (24 / ciclos)) % (24 / ciclos) + 24 / ciclos) % (24 / ciclos);
  const h2 = hora(c[2], c[3], 2);
  return {
    s1: { amplitude: Math.hypot(c[0], c[1]), horaMax: hora(c[0], c[1], 1) },
    s2: { amplitude: Math.hypot(c[2], c[3]), horasMax: [h2, h2 + 12] },
    explicado: ss > 0 ? 1 - sse / ss : NaN,
    horas: resid.length,
  };
}

// ---------------------------------------------------------------------------
// Qualidade dos dados
// ---------------------------------------------------------------------------

// A partir de uma série em intervalos (com n leituras em cada), compara o
// que chegou com o esperado pelo intervalo da placa e acha o maior buraco.
export function qualidade(pts, { desde, ate, intervaloS = 600, passoMin = 30 }) {
  const esperadas = Math.max(0, Math.floor((ate - desde) / (intervaloS * 1000)));
  const recebidas = pts.reduce((s, p) => s + (p.n || 0), 0);
  let maiorBuraco = 0, inicioBuraco = null;
  let anterior = desde - passoMin * 60000;
  for (const p of pts) {
    const buraco = p.t - anterior - passoMin * 60000;
    if (buraco > maiorBuraco) { maiorBuraco = buraco; inicioBuraco = anterior + passoMin * 60000; }
    anterior = p.t;
  }
  const finalBuraco = ate - anterior - passoMin * 60000;
  if (finalBuraco > maiorBuraco) { maiorBuraco = finalBuraco; inicioBuraco = anterior + passoMin * 60000; }
  const origens = {};
  for (const p of pts) origens[p.origem] = (origens[p.origem] || 0) + (p.n || 0);
  return {
    esperadas, recebidas,
    faltando: Math.max(0, esperadas - recebidas),
    fracaoFaltando: esperadas ? Math.max(0, esperadas - recebidas) / esperadas : 0,
    maiorBuracoH: Math.max(0, maiorBuraco) / HORA,
    inicioMaiorBuraco: inicioBuraco,
    origens,
  };
}

// ---------------------------------------------------------------------------
// Tudo o que a página precisa do solo, de uma vez
// ---------------------------------------------------------------------------
export function analisarSolo(pts, { limiar, agora = Date.now(), B = 200 } = {}) {
  const regas = detectarRegas(pts);
  const trechos = trechosDeSecagem(pts, regas);
  const atual = trechos[trechos.length - 1] || null;
  const resultado = { regas, trechos, atual: null, ciclos: [] };

  for (const tr of trechos) {
    if (tr === atual) continue;
    const ts = tr.pontos.map((p) => (p.t - tr.inicio) / HORA);
    const aj = ajustarExponencial(ts, tr.pontos.map((p) => p.y));
    tr.ajuste = aj;
    if (aj) resultado.ciclos.push({ rega: tr.rega, inicio: tr.inicio, duracaoH: ts[ts.length - 1], ajuste: aj });
  }
  // O "fundo" do solo (θr) é propriedade do solo, igual em todo ciclo: os
  // ciclos completos anteriores o determinam muito melhor que os poucos dias
  // do ciclo atual. Com eles, o trecho atual só ajusta A e τ.
  const bons = resultado.ciclos.filter((c) => c.ajuste.r2 >= 0.95 && c.duracaoH >= 72 && c.ajuste.r > -10);
  resultado.rFundo = bons.length ? Math.min(30, mediana(bons.map((c) => c.ajuste.r))) : null;
  resultado.ciclosNoFundo = bons.length;
  if (atual) {
    const ts = atual.pontos.map((p) => (p.t - atual.inicio) / HORA);
    const ys = atual.pontos.map((p) => p.y);
    atual.ajuste = (resultado.rFundo !== null && ajustarExponencial(ts, ys, null, { rFixo: resultado.rFundo }))
      || ajustarExponencial(ts, ys);
  }

  if (atual && atual.ajuste) {
    const ts = atual.pontos.map((p) => (p.t - atual.inicio) / HORA);
    const ys = atual.pontos.map((p) => p.y);
    const boot = bootstrapBlocos(ts, ys, atual.ajuste, { B, limiar });
    const h = horasAteLimiar(atual.ajuste, limiar);
    const agoraH = (agora - atual.inicio) / HORA;
    resultado.atual = {
      inicio: atual.inicio,
      rega: atual.rega,
      pontos: atual.pontos,
      ajuste: atual.ajuste,
      bootstrap: boot,
      // horas a partir de AGORA até o limiar (mediana e intervalo de 90%)
      faltamH: Number.isFinite(h) ? h - agoraH : Infinity,
      faltamIntervaloH: boot.horas ? [boot.horas.p05 - agoraH, boot.horas.p95 - agoraH] : null,
      chanceNunca: boot.nunca,
    };
  } else if (atual) {
    const horasDeDado = atual.pontos.length > 1 ? (atual.pontos[atual.pontos.length - 1].t - atual.pontos[0].t) / HORA : 0;
    resultado.aprendendo = { desde: atual.inicio, horasDeDado };
  }
  return resultado;
}
