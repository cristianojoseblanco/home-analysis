// Testes das contas da Ciência: node --test testes/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  sorteador, quantil, quantilComInfinito, resolver, dePontos, detectarRegas, ajustarExponencial, horasAteLimiar,
  bootstrapBlocos, valorModelo, luzDiaria, vpd, mareAtmosferica, qualidade, analisarSolo,
  secagemPorHora, horaLocal, diaLocal,
} from '../app/ciencia.js';

const HORA = 3600000;
const dados = JSON.parse(readFileSync(new URL('./dados/simulado_30d.json', import.meta.url)));

function gauss(rnd) {
  const u = Math.max(rnd(), 1e-12), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

test('sorteador é determinístico', () => {
  const a = sorteador(42), b = sorteador(42);
  for (let i = 0; i < 5; i++) assert.equal(a(), b());
  const c = sorteador(43);
  assert.notEqual(sorteador(42)(), c());
});

test('quantil e resolver', () => {
  assert.equal(quantil([3, 1, 2], 0.5), 2);
  assert.equal(quantil([0, 10], 0.25), 2.5);
  const x = resolver([[2, 1, -1], [-3, -1, 2], [-2, 1, 2]], [8, -11, -3]);
  [2, 3, -1].forEach((v, i) => assert.ok(Math.abs(x[i] - v) < 1e-9));
});

test('horário local de São Paulo', () => {
  const t = Date.UTC(2026, 11, 24, 15, 30); // 12:30 em Brasília
  assert.equal(horaLocal(t), 12);
  assert.equal(diaLocal(Date.UTC(2026, 11, 25, 2, 0)), '2026-12-24'); // 23h do dia 24
});

test('ajuste exponencial recupera os parâmetros', () => {
  const rnd = sorteador(1);
  const ts = [], ys = [];
  for (let t = 0; t <= 240; t += 0.5) { ts.push(t); ys.push(10 + 55 * Math.exp(-t / 90) + 0.4 * gauss(rnd)); }
  const aj = ajustarExponencial(ts, ys);
  assert.ok(aj, 'ajustou');
  assert.ok(Math.abs(aj.tau - 90) < 3, `tau ${aj.tau}`);
  assert.ok(Math.abs(aj.r - 10) < 1, `r ${aj.r}`);
  assert.ok(Math.abs(aj.a - 55) < 1, `a ${aj.a}`);
  assert.ok(aj.r2 > 0.99);
  assert.ok(aj.ep.tau > 0 && aj.ep.tau < 3);
  // tempo até 20%: −90·ln(10/55)
  const h = horasAteLimiar(aj, 20);
  assert.ok(Math.abs(h - 90 * Math.log(55 / 10)) < 6, `h ${h}`);
  assert.equal(horasAteLimiar(aj, 5), Infinity);
  assert.equal(horasAteLimiar(aj, 80), 0);
  assert.ok(Math.abs(valorModelo(aj, 0) - (aj.r + aj.a)) < 1e-9);
});

test('ajuste com o fundo (θr) fixo pelos ciclos anteriores', () => {
  const rnd = sorteador(3);
  const ts = [], ys = [];
  for (let t = 0; t <= 96; t += 0.5) { ts.push(t); ys.push(4 + 60 * Math.exp(-t / 140) + 0.5 * gauss(rnd)); }
  const livre = ajustarExponencial(ts, ys);
  const fixo = ajustarExponencial(ts, ys, null, { rFixo: 4 });
  assert.equal(fixo.rFixo, true);
  assert.equal(fixo.r, 4);
  assert.ok(Math.abs(fixo.tau - 140) < 6, `tau ${fixo.tau}`);
  assert.ok(fixo.ep.tau < livre.ep.tau, 'fixar o fundo estreita a incerteza de τ');
  assert.equal(ajustarExponencial(ts, ys, null, { rFixo: 80 }), null);   // fundo acima dos dados: recusa
});

test('ajuste recusa dados de menos', () => {
  assert.equal(ajustarExponencial([0, 1, 2], [3, 2, 1]), null);
  const ts = Array.from({ length: 20 }, (_, i) => i * 0.5);        // só 9,5 h
  assert.equal(ajustarExponencial(ts, ts.map((t) => 50 - t)), null);
});

test('bootstrap em blocos cobre o valor verdadeiro', () => {
  const rnd = sorteador(9);
  const ts = [], ys = [];
  let ar = 0;
  for (let t = 0; t <= 200; t += 0.5) {
    ar = 0.9 * ar + 0.3 * gauss(rnd);                                 // resíduos autocorrelacionados
    ts.push(t); ys.push(8 + 60 * Math.exp(-t / 110) + ar);
  }
  const aj = ajustarExponencial(ts, ys);
  const bs = bootstrapBlocos(ts, ys, aj, { B: 150, limiar: 20 });
  const verdade = 110 * Math.log(60 / 12);
  assert.ok(bs.B > 100);
  assert.ok(bs.horas.p05 < verdade && verdade < bs.horas.p95, JSON.stringify(bs.horas));
  assert.ok(bs.tau.p05 < 110 && 110 < bs.tau.p95, JSON.stringify(bs.tau));
  // determinístico: mesma semente, mesmo resultado
  assert.deepEqual(bootstrapBlocos(ts, ys, aj, { B: 30, limiar: 20 }), bootstrapBlocos(ts, ys, aj, { B: 30, limiar: 20 }));
});

test('quantil com infinito (reamostragens que nunca chegam)', () => {
  assert.equal(quantilComInfinito([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantilComInfinito([4, Infinity, 1, 3, 2], 0.05), 1.2);
  assert.equal(quantilComInfinito([1, 2, 3, Infinity], 0.95), Infinity);
  assert.equal(quantilComInfinito([1, 2, 3, Infinity], 0.5), 2.5);
  assert.equal(quantilComInfinito([Infinity, Infinity], 0.5), Infinity);
  assert.ok(Number.isNaN(quantilComInfinito([], 0.5)));
  assert.equal(quantil([1, 2, 3, Infinity], 0.95), 2.9);       // o quantil comum ignora os infinitos
});

test('bootstrap: quando parte das curvas nunca chega ao limiar, o intervalo fica aberto', () => {
  // Trecho curto (3 dias) com fundo perto do limiar: várias reamostragens estacionam acima dele.
  const rnd = sorteador(21);
  const ts = [], ys = [];
  let ar = 0;
  for (let t = 0; t <= 72; t += 0.5) {
    ar = 0.92 * ar + 0.5 * gauss(rnd);
    ts.push(t); ys.push(13 + 45 * Math.exp(-t / 70) + ar);
  }
  const aj = ajustarExponencial(ts, ys);
  const bs = bootstrapBlocos(ts, ys, aj, { B: 150, limiar: 15 });
  assert.ok(bs.nunca > 0.05, `nunca ${bs.nunca}`);
  assert.equal(bs.horas.p95, Infinity);
  assert.ok(Number.isFinite(bs.horas.p05));
});

test('detecta regas e ignora picos isolados', () => {
  const pts = [];
  const t0 = Date.UTC(2026, 10, 1);
  const regas = [3, 15, 27].map((d) => t0 + d * 86400000 + 10 * HORA);
  let y = 40;
  for (let k = 0; k < 30 * 48; k++) {
    const t = t0 + k * 30 * 60000;
    if (regas.some((r) => t >= r && t - r < 30 * 60000)) y = 88;
    y = 6 + (y - 6) * Math.exp(-0.5 / 120);
    let v = y;
    if (k % 211 === 0) v += 6;                                       // pico de interferência (some no ponto seguinte)
    pts.push({ t, y: v });
  }
  const achadas = detectarRegas(pts);
  assert.equal(achadas.length, 3);
  achadas.forEach((a, i) => assert.ok(Math.abs(a.t - regas[i]) <= HORA, `rega ${i}`));
});

test('dados do simulador: acha as regas certas e prevê a próxima', () => {
  const pts = dePontos(dados.solo_30d_passo30);
  const regas = detectarRegas(pts);
  assert.equal(regas.length, dados.regas_reais.length);
  regas.forEach((r, i) => assert.ok(Math.abs(r.t - dados.regas_reais[i] * 1000) <= HORA, `rega ${i}`));
  const an = analisarSolo(pts, { limiar: 15, agora: dados.fim * 1000, B: 120 });
  assert.ok(an.atual, 'tem trecho atual ajustado');
  assert.ok(an.atual.ajuste.r2 > 0.9, `R² ${an.atual.ajuste.r2}`);
  const tauDias = an.atual.ajuste.tau / 24;
  assert.ok(tauDias > 2 && tauDias < 15, `τ ${tauDias} dias`);
  assert.ok(Number.isFinite(an.atual.faltamH) && an.atual.faltamH > 0, `faltam ${an.atual.faltamH}`);
  const [lo, hi] = an.atual.faltamIntervaloH;
  assert.ok(lo <= an.atual.faltamH && an.atual.faltamH <= hi);
  assert.ok(an.ciclos.length >= 1);
});

test('dados do simulador: seca mais de dia do que de noite', () => {
  const pts = dePontos(dados.solo_30d_passo30);
  const regas = detectarRegas(pts);
  const por = secagemPorHora(pts, regas, 5);
  const dia = por.filter((x) => x.hora >= 9 && x.hora < 16).map((x) => x.taxa);
  const noite = por.filter((x) => x.hora >= 22 || x.hora < 5).map((x) => x.taxa);
  const m = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  assert.ok(m(dia) > 2 * m(noite), `dia ${m(dia)} noite ${m(noite)}`);
});

test('luz diária (DLI)', () => {
  const pts = [];
  const t0 = Date.UTC(2026, 11, 20, 3, 0);                            // meia-noite em Brasília
  for (let k = 0; k < 144; k++) pts.push({ t: t0 + k * 600000, y: k >= 36 && k < 108 ? 10000 : 0, origem: 'simulado' });
  const [d] = luzDiaria(pts, { passoMin: 10 });
  assert.equal(d.dia, '2026-12-20');
  assert.ok(Math.abs(d.dli - 10000 * 12 * 3600 * 0.0185 / 1e6) < 1e-9);
  assert.equal(d.cobertura, 1);
  assert.equal(d.origem, 'simulado');
  const sim = luzDiaria(dePontos(dados.luz_7d_passo10)).filter((x) => x.cobertura > 0.9);
  sim.forEach((x) => assert.ok(x.dli > 3 && x.dli < 25, `${x.dia} ${x.dli}`));
});

test('VPD', () => {
  assert.ok(Math.abs(vpd(25, 50) - 1.584) < 0.01);
  assert.equal(vpd(20, 100), 0);
});

test('maré atmosférica sintética', () => {
  const pts = [];
  const t0 = Date.UTC(2026, 11, 1, 3);
  for (let h = 0; h < 24 * 8; h++) {
    const t = t0 + h * HORA;
    const hl = horaLocal(t);
    pts.push({ t, y: 925 + 0.02 * h + 1.0 * Math.cos(4 * Math.PI * (hl - 10) / 24) + 0.4 * Math.cos(2 * Math.PI * (hl - 6) / 24) });
  }
  const m = mareAtmosferica(pts);
  assert.ok(Math.abs(m.s2.amplitude - 1.0) < 0.03, `S2 ${m.s2.amplitude}`);
  assert.ok(Math.abs(m.s2.horasMax[0] - 10) < 0.2, `hora ${m.s2.horasMax[0]}`);
  assert.ok(Math.abs(m.s1.amplitude - 0.4) < 0.03);
  assert.ok(Math.abs(m.s1.horaMax - 6) < 0.3);
  assert.ok(m.explicado > 0.98);
});

test('maré atmosférica nos dados do simulador', () => {
  const m = mareAtmosferica(dePontos(dados.pressao_7d_passo60));
  assert.ok(m, 'calculou');
  assert.ok(m.s2.amplitude > 0.7 && m.s2.amplitude < 1.4, `S2 ${m.s2.amplitude}`);
  assert.ok(Math.abs(m.s2.horasMax[0] - 10) < 1.2, `hora ${m.s2.horasMax[0]}`);
});

test('qualidade dos dados', () => {
  const desde = Date.UTC(2026, 11, 1, 3), ate = desde + 86400000;
  const pts = [];
  for (let k = 0; k < 48; k++) if (k < 20 || k >= 26) pts.push({ t: desde + k * 30 * 60000, n: 3, origem: 'simulado' });
  const q = qualidade(pts, { desde, ate, intervaloS: 600, passoMin: 30 });
  assert.equal(q.esperadas, 144);
  assert.equal(q.recebidas, 126);
  assert.equal(q.faltando, 18);
  assert.ok(Math.abs(q.maiorBuracoH - 3) < 1e-9);
  assert.deepEqual(q.origens, { simulado: 126 });
});
