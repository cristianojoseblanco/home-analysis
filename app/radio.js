// Home Analysis — o Wi-Fi dentro de casa (contas do Mapa do Wi-Fi).
//
// Modelo log-distância: o sinal cai com o logaritmo da distância ao roteador,
//   RSSI(d) = P0 − 10·n·log10(d / 1 m) + X
// P0 é o sinal a 1 metro, n o "expoente de perda" (2 no espaço livre; 2,5 a 4
// dentro de casa, com paredes e móveis) e X o sombreamento: quanto cada lugar
// foge da curva (parede, armário, geladeira). Com os pontos medidos, uma
// regressão linear de RSSI contra −10·log10(d) dá P0 e n; o desvio padrão dos
// resíduos dá o σ do sombreamento.
//
// O mapa de calor junta as duas coisas: a curva do modelo em todo lugar, mais
// a correção de cada ponto medido espalhada pelo inverso da distância (IDW).
// Assim ele passa exatamente pelos pontos medidos e, longe deles, segue a física.
// Sem dependências: roda no app e nos testes (Node).

export const D_MIN = 0.5;   // metros: colado no roteador o modelo não vale

export function distancia(p, roteador) {
  return Math.max(D_MIN, Math.hypot(p.x - roteador.x, p.y - roteador.y));
}

export function prever(modelo, d) {
  return modelo.P0 - 10 * modelo.n * Math.log10(Math.max(D_MIN, d));
}

// pontos: [{ x, y, rssi }] (metros, dBm). Devolve null com menos de 3 pontos
// ou se todos estiverem à mesma distância.
export function ajustarLogDistancia(pontos, roteador) {
  const ps = (pontos || []).filter((p) => Number.isFinite(p.rssi) && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (ps.length < 3 || !roteador) return null;
  const us = ps.map((p) => -10 * Math.log10(distancia(p, roteador)));
  const ys = ps.map((p) => p.rssi);
  const n = ps.length;
  const mu = us.reduce((s, u) => s + u, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (us[i] - mu) ** 2;
    sxy += (us[i] - mu) * (ys[i] - my);
    syy += (ys[i] - my) ** 2;
  }
  if (sxx < 1e-6) return null;
  const expo = sxy / sxx;
  const P0 = my - expo * mu;
  const residuos = ps.map((p, i) => {
    const previsto = P0 + expo * us[i];
    return { ...p, d: distancia(p, roteador), previsto, residuo: p.rssi - previsto };
  });
  const ssr = residuos.reduce((s, r) => s + r.residuo ** 2, 0);
  const sigma = n > 2 ? Math.sqrt(ssr / (n - 2)) : 0;
  return {
    P0, n: expo, sigma, pontos: n,
    r2: syy > 0 ? 1 - ssr / syy : 1,
    epN: n > 2 ? sigma / Math.sqrt(sxx) : null,
    epP0: n > 2 ? sigma * Math.sqrt(1 / n + mu * mu / sxx) : null,
    residuos,
  };
}

// Grade com o sinal estimado em cada célula (centro da célula, em metros).
// Com modelo: curva + correção dos resíduos por IDW. Sem modelo: IDW puro.
export function interpolarMapa(pontos, roteador, modelo, { largura, altura, passo = 0.25, potencia = 2 } = {}) {
  const nx = Math.max(1, Math.round(largura / passo));
  const ny = Math.max(1, Math.round(altura / passo));
  const valores = new Float32Array(nx * ny);
  const base = (p) => (modelo && roteador ? prever(modelo, distancia(p, roteador)) : 0);
  const amostras = (pontos || []).map((p) => ({ x: p.x, y: p.y, v: p.rssi - base(p) }));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = { x: (i + 0.5) * passo, y: (j + 0.5) * passo };
      let num = 0, den = 0, exato = null;
      for (const a of amostras) {
        const d2 = (a.x - c.x) ** 2 + (a.y - c.y) ** 2;
        if (d2 < 1e-6) { exato = a.v; break; }
        const w = 1 / d2 ** (potencia / 2);
        num += w * a.v;
        den += w;
      }
      const correcao = exato !== null ? exato : den > 0 ? num / den : 0;
      // longe dos pontos a correção some aos poucos (volta para o modelo)
      let peso = 1;
      if (modelo && exato === null && amostras.length) {
        const dMin = Math.sqrt(Math.min(...amostras.map((a) => (a.x - c.x) ** 2 + (a.y - c.y) ** 2)));
        peso = Math.exp(-dMin / 3);
      }
      valores[j * nx + i] = base(c) + correcao * peso;
    }
  }
  return { nx, ny, passo, valores };
}

export const FAIXAS_SINAL = [
  { min: -55, chave: 'excelente', nome: 'Excelente', cor: '#1F7A4D' },
  { min: -67, chave: 'bom', nome: 'Bom', cor: '#6BAF5B' },
  { min: -75, chave: 'razoavel', nome: 'Razoável', cor: '#E2B33C' },
  { min: -85, chave: 'fraco', nome: 'Fraco', cor: '#E07B39' },
  { min: -Infinity, chave: 'ruim', nome: 'Muito fraco', cor: '#B8322F' },
];

export function faixaSinal(dbm) {
  return FAIXAS_SINAL.find((f) => dbm >= f.min) || FAIXAS_SINAL[FAIXAS_SINAL.length - 1];
}

// Cor contínua para o mapa de calor (de −90 a −45 dBm).
export function corSinal(dbm) {
  const t = Math.max(0, Math.min(1, (dbm + 90) / 45));
  const pontos = [[0, [184, 50, 47]], [0.35, [224, 123, 57]], [0.6, [226, 179, 60]], [0.8, [107, 175, 91]], [1, [31, 122, 77]]];
  let k = 1;
  while (k < pontos.length - 1 && pontos[k][0] < t) k++;
  const [t0, c0] = pontos[k - 1], [t1, c1] = pontos[k];
  const f = (t - t0) / (t1 - t0 || 1);
  return c0.map((v, i) => Math.round(v + (c1[i] - v) * f));
}

// ---------------------------------------------------------------------------
// Demonstração com dados FICTÍCIOS (para ver a tela antes de medir de verdade)
// ---------------------------------------------------------------------------
function cruza(a, b, c, d) {
  const det = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(det) < 1e-9) return false;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / det;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / det;
  return t > 0 && t < 1 && u > 0 && u < 1;
}

function aleatorio(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Uma casa de 12 × 8 m com o roteador na sala e quatro paredes (cada parede
// tira de 4 a 6 dB). O "sinal medido" vem da física com ruído: é inventado.
export function demonstracao(semente = 7) {
  const rnd = aleatorio(semente);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const mapa = { id: 'demo', nome: 'Exemplo (fictício)', largura_m: 12, altura_m: 8, roteador_x: 2, roteador_y: 2 };
  const paredes = [
    { a: { x: 5, y: 0 }, b: { x: 5, y: 5 }, perda: 5 },
    { a: { x: 5, y: 5 }, b: { x: 12, y: 5 }, perda: 4.5 },
    { a: { x: 8.5, y: 0 }, b: { x: 8.5, y: 5 }, perda: 5.5 },
    { a: { x: 0, y: 5.5 }, b: { x: 3.5, y: 5.5 }, perda: 4 },
  ];
  const roteador = { x: 2, y: 2 };
  const lugares = [[1, 1], [3.5, 1.5], [1.5, 4], [4, 4.5], [6.5, 1.5], [7, 4], [10, 1.5], [10.5, 3.8], [2, 7], [5, 7], [7.5, 6.5], [10.5, 7], [6.5, 6], [3, 3]];
  const pontos = lugares.map(([x, y], i) => {
    const d = Math.max(D_MIN, Math.hypot(x - roteador.x, y - roteador.y));
    const perdas = paredes.filter((w) => cruza(roteador, { x, y }, w.a, w.b)).reduce((s, w) => s + w.perda, 0);
    const rssi = Math.round((-36 - 10 * 2.4 * Math.log10(d) - perdas + 1.8 * gauss()) * 10) / 10;
    return { id: `demo-${i}`, x, y, rssi, n: 4, desvio: 1.2, origem: 'simulado' };
  });
  return { mapa, pontos, paredes };
}
