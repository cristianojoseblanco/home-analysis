// Ciência da Estação do tempo (app/atmosfera.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  pontoDeOrvalho, nivelDoMar, classificarTendencia, tendencia3h, zambretti, detectarFrentes,
  perfilMare, compararSeries, solPorHora,
} from '../app/atmosfera.js';
import { sorteador } from '../app/ciencia.js';

const H = 3600e3;
const E = JSON.parse(readFileSync(new URL('./dados/simulado_estacao.json', import.meta.url)));
const serie = (k) => E.t.map((t, i) => ({ t: t * 1000, y: E[k][i] }));

test('ponto de orvalho (Magnus)', () => {
  assert.ok(Math.abs(pontoDeOrvalho(25, 60) - 16.69) < 0.05);
  assert.ok(Math.abs(pontoDeOrvalho(20, 100) - 20) < 1e-9);
  assert.ok(pontoDeOrvalho(30, 20) < 6 && pontoDeOrvalho(30, 20) > 4);
  assert.ok(Number.isNaN(pontoDeOrvalho(25, 0)));
});

test('pressão ao nível do mar a 760 m', () => {
  const p0 = nivelDoMar(925.3, 760, 20);
  assert.ok(Math.abs(p0 - 1010.3) < 0.5, `p0 ${p0}`);
  assert.equal(nivelDoMar(1013, 0, 20), 1013);
});

test('tendência de 3 horas nos termos da OMM', () => {
  assert.equal(classificarTendencia(0.05).texto, 'estável');
  assert.equal(classificarTendencia(1.2).texto, 'subindo devagar');
  assert.equal(classificarTendencia(-2.5).texto, 'caindo');
  assert.equal(classificarTendencia(4).texto, 'subindo rápido');
  assert.equal(classificarTendencia(-7).texto, 'caindo muito rápido');
  const t0 = Date.UTC(2026, 11, 20, 12);
  const pts = [0, 1, 2, 3, 4].map((k) => ({ t: t0 + k * H, y: 930 - 0.8 * k }));
  const r = tendencia3h(pts);
  assert.ok(Math.abs(r.dp + 2.4) < 1e-9 && r.sentido === 'desce' && r.texto === 'caindo');
  assert.equal(tendencia3h(pts.slice(0, 2)), null, 'sem 3 h de dados: não diz nada');
});

test('Zambretti: os casos do disco', () => {
  assert.equal(zambretti(1030, 'estavel', 7).texto, 'Tempo firme e bom');
  assert.equal(zambretti(1000, 'desce', 7).texto, 'Chuva de vez em quando, piorando');
  assert.equal(zambretti(1000, 'sobe', 7).texto, 'Razoável, com pancadas no começo');
  // verão no hemisfério sul (janeiro): subindo conta como pressão mais alta
  assert.equal(zambretti(1000, 'sobe', 1).texto, 'Razoável, melhorando');
  assert.equal(zambretti(940, 'desce', 7).excepcional, true);
  assert.equal(zambretti(NaN, 'sobe', 1), null);
});

// Série sintética: frentes conhecidas, maré e ruído, para testar o detector
// com mais frentes do que o simulador costuma pôr.
function sintetica(frentesH, { dias = 60, semente = 3, ar = true } = {}) {
  const r = sorteador(semente);
  const t0 = Date.UTC(2026, 9, 1, 3);
  const P = [], T = [], U = [];
  let deriva = 0;
  const es = (x) => 6.112 * Math.exp((17.62 * x) / (243.12 + x));
  for (let h = 0; h < dias * 24; h++) {
    deriva = 0.98 * deriva + (r() - 0.5) * 0.3;
    let dp = 0, dT = 0, dTd = 0;
    for (const f of frentesH) {
      const dh = h - f;
      if (dh < -48 || dh > 240) continue;
      const depois = Math.exp(-Math.max(0, dh) / 70);
      const queda = (1 / (1 + Math.exp(-dh / 4))) * Math.exp(-Math.max(0, dh) / 45);
      dp += -2 * Math.exp(-(((dh + 10) / 9) ** 2)) + (5.5 / (1 + Math.exp(-dh / 7))) * depois;
      if (ar) { dT += -3.2 * queda; dTd += -4.5 * queda; }
    }
    const hl = (h + 21) % 24;   // hora local (UTC−3)
    const mare = 1.05 * Math.cos((4 * Math.PI * (hl - 10)) / 24) + 0.45 * Math.cos((2 * Math.PI * (hl - 6)) / 24);
    P.push({ t: t0 + h * H, y: 925 + deriva + dp + mare + (r() - 0.5) * 0.1 });
    const temp = 21 + dT + 3.4 * Math.cos((2 * Math.PI * (hl - 15)) / 24) + (r() - 0.5) * 0.3;
    const orv = Math.min(temp - 0.3, 15.5 + dTd + (r() - 0.5) * 0.6);
    T.push({ t: t0 + h * H, y: temp });
    U.push({ t: t0 + h * H, y: (100 * es(orv)) / es(temp) });
  }
  return { P, T, U, t0 };
}

test('frentes frias: acha as frentes de uma série sintética, sem alarme falso', () => {
  const frentes = [100, 300, 470, 700, 900, 1250];
  const { P, T, U, t0 } = sintetica(frentes);
  const achadas = detectarFrentes(P, T, U);
  assert.equal(achadas.length, frentes.length, `achou ${achadas.length}`);
  for (const f of frentes) {
    const perto = achadas.find((a) => Math.abs(a.t - (t0 + f * H)) <= 12 * H);
    assert.ok(perto, `frente da hora ${f} não achada`);
    assert.ok(perto.subida > 3 && perto.quedaOrvalho < -1);
  }
  // sem umidade, decide pela temperatura
  assert.equal(detectarFrentes(P, T).length, frentes.length);
  // a mesma pressão, mas sem o ar esfriar e secar: não é frente fria
  const s = sintetica(frentes, { ar: false });
  assert.equal(detectarFrentes(s.P, s.T, s.U).length, 0, 'pressão subindo sozinha não é frente');
});

test('frentes frias: acha as do simulador e nada mais em 60 dias', () => {
  const achadas = detectarFrentes(serie('press'), serie('temp'), serie('umid'));
  assert.equal(achadas.length, E.frentes.length, achadas.map((a) => new Date(a.t).toISOString()).join(' '));
  for (const f of E.frentes) assert.ok(achadas.some((a) => Math.abs(a.t - f * 1000) <= 12 * H));
});

test('maré atmosférica: recupera a do simulador (S2 ≈ 1,05 hPa, máximos perto das 10h e 22h)', () => {
  const m = perfilMare(serie('press'));
  assert.ok(Math.abs(m.s2.amplitude - E.mare.s2_amplitude) < 0.25, `S2 ${m.s2.amplitude}`);
  // hora solar 10 em São Bernardo ≈ 10h06 no relógio (fuso de −45°, cidade a −46,56°)
  assert.ok(Math.abs(m.s2.horasMax[0] - 10.1) < 1, `máximo às ${m.s2.horasMax[0]}`);
  assert.equal(m.medio.length, 24);
  assert.ok(m.medio.every(Number.isFinite));
  assert.ok(Math.abs(m.ajuste(10.1) - Math.max(...m.medio)) < 0.6);
  assert.ok(m.dias >= 30);
});

test('placa × modelo: viés, espalhamento e correlação', () => {
  const t0 = Date.UTC(2026, 11, 1);
  const placa = [], modelo = { t: [], v: [] };
  const r = sorteador(9);
  for (let h = 0; h < 72; h++) {
    const real = 20 + 5 * Math.sin(h / 4);
    placa.push({ t: t0 + h * H, y: real + 1.5 + (r() - 0.5) * 0.4 });
    modelo.t.push(t0 + h * H);
    modelo.v.push(real);
  }
  const c = compararSeries(placa, modelo);
  assert.equal(c.n, 72);
  assert.ok(Math.abs(c.vies - 1.5) < 0.1 && c.desvio < 0.2 && c.r > 0.99);
  assert.equal(compararSeries(placa.slice(0, 5), modelo).n, 5, 'pouco dado: só conta');
});

test('sol na varanda: fração da luz por hora', () => {
  const t0 = Date.UTC(2026, 11, 20, 3);  // meia-noite em Brasília
  const luz = [], prev = { t: [], ghi: [] };
  for (let d = 0; d < 3; d++) {
    for (let h = 0; h < 24; h++) {
      const t = t0 + (d * 24 + h) * H;
      const ghi = h >= 6 && h <= 18 ? 600 * Math.sin((Math.PI * (h - 6)) / 12) : 0;
      const fr = h >= 8 && h < 12 ? 0.9 : 0.15;   // sol direto de manhã, sombra à tarde
      luz.push({ t, y: ghi * fr * 120 });
      prev.t.push(t);
      prev.ghi.push(ghi);
    }
  }
  const s = solPorHora(luz, prev, { agora: t0 + 3 * 24 * H });
  const de = (h) => s.find((x) => x.hora === h).fracao;
  assert.ok(Math.abs(de(9) - 0.9) < 1e-9 && Math.abs(de(15) - 0.15) < 1e-9);
  assert.ok(!s.some((x) => x.hora === 2), 'noite fica de fora');
});

// ---------------------------------------------------------------------------
// Grandezas novas da Estação (abas Dia a dia e Ciência)
// ---------------------------------------------------------------------------
import {
  pressaoSaturacao, umidadeAbsoluta, indiceDeCalor, sensacaoDeCalor, conforto, descreverLuz, proximaChuva, extremosDoDia, extremosPrevistos,
} from '../app/atmosfera.js';

test('pressão de vapor de saturação e umidade absoluta', () => {
  assert.ok(Math.abs(pressaoSaturacao(20) - 23.37) < 0.05, `eₛ(20 °C) ≈ 23,4 hPa (veio ${pressaoSaturacao(20)})`);
  assert.ok(Math.abs(pressaoSaturacao(0) - 6.112) < 1e-9, 'eₛ(0 °C) = 6,112 hPa');
  assert.ok(Math.abs(umidadeAbsoluta(25, 50) - 11.5) < 0.1, `25 °C e 50%: ≈ 11,5 g/m³ (veio ${umidadeAbsoluta(25, 50)})`);
  assert.ok(Math.abs(umidadeAbsoluta(30, 100) - 30.4) < 0.3, '30 °C saturado: ≈ 30,4 g/m³');
  assert.ok(Number.isNaN(umidadeAbsoluta(NaN, 50)) && Number.isNaN(umidadeAbsoluta(20, -1)));
});

test('índice de calor bate com a tabela da NOAA', () => {
  const f2c = (f) => ((f - 32) * 5) / 9;
  // (°F, %UR, índice em °F) da tabela do serviço de meteorologia dos EUA
  for (const [tf, ur, hiF] of [[90, 70, 106], [80, 40, 80], [96, 50, 108], [86, 90, 105], [100, 40, 109]]) {
    const hi = indiceDeCalor(f2c(tf), ur);
    assert.ok(Math.abs(hi - f2c(hiF)) < 0.9, `${tf} °F e ${ur}%: tabela ${hiF} °F, veio ${(hi * 9) / 5 + 32}`);
  }
  // com o ar fresco, fica perto da temperatura (fórmula de Steadman)
  assert.ok(Math.abs(indiceDeCalor(20, 60) - 20) < 1.5);
});

test('sensação térmica só quando o calor úmido pesa', () => {
  assert.equal(sensacaoDeCalor(22, 60), null, 'dia fresco: vale a temperatura');
  const s = sensacaoDeCalor(32, 70);
  assert.ok(s > 38 && s < 43, `32 °C e 70%: sensação perto de 40 °C (veio ${s})`);
});

test('conforto pelo ponto de orvalho', () => {
  assert.equal(conforto(22, 70).palavra, 'Muito abafado');
  assert.equal(conforto(19, 70).palavra, 'Abafado');
  assert.equal(conforto(14, 60).palavra, 'Confortável');
  assert.equal(conforto(8, 40).palavra, 'Ar seco');
  assert.equal(conforto(15, 25).palavra, 'Ar seco', 'umidade abaixo de 30% é ar seco de qualquer jeito');
  assert.equal(conforto(NaN, NaN), null);
});

test('luz em palavras', () => {
  assert.deepEqual([3, 500, 5000, 20000, 60000].map(descreverLuz), ['Escuro', 'Pouca luz', 'Nublado ou sombra', 'Sol entre nuvens', 'Sol forte']);
  assert.equal(descreverLuz(NaN), '');
});

test('próxima chuva: pula as horas que passaram e acha a primeira com chance alta', () => {
  const t0 = Date.UTC(2026, 11, 29, 15, 0); // 12h em Brasília
  const prev = { t: [0, 1, 2, 3, 4, 5].map((k) => t0 + k * H), prob: [90, 10, 20, 60, 80, 95], mm: [5, 0, 0, 1.2, 3, 4] };
  const agora = t0 + 1.5 * H; // 13h30: a hora das 13h ainda conta
  assert.deepEqual(proximaChuva(prev, { agora, horas: 12, prob: 50 }), { t: t0 + 3 * H, prob: 60, mm: 1.2 });
  assert.equal(proximaChuva(prev, { agora, horas: 1, prob: 50 }), null, 'nada na próxima hora');
  assert.equal(proximaChuva(null), null);
  assert.equal(proximaChuva({ t: prev.t, prob: prev.prob }, { agora: t0 + 2 * H }).mm, null, 'sem chuva em mm: null');
});

test('mínima e máxima de hoje no calendário de Brasília', () => {
  const agora = Date.UTC(2026, 11, 29, 18, 0); // 15h em Brasília
  const pts = [
    { t: Date.UTC(2026, 11, 29, 2, 0), y: 10 },  // 23h de ontem em Brasília: fora
    { t: Date.UTC(2026, 11, 29, 9, 0), y: 17 },  // 6h
    { t: Date.UTC(2026, 11, 29, 16, 0), y: 29 }, // 13h
    { t: Date.UTC(2026, 11, 29, 17, 0), y: NaN },
    { t: Date.UTC(2026, 11, 29, 19, 0), y: 40 }, // depois de agora: fora
  ];
  const e = extremosDoDia(pts, agora);
  assert.equal(e.min.y, 17);
  assert.equal(e.max.y, 29);
  assert.equal(extremosDoDia([], agora), null);
  const prev = { t: [Date.UTC(2026, 11, 29, 9, 0), Date.UTC(2026, 11, 29, 18, 0), Date.UTC(2026, 11, 30, 18, 0)], temp: [16, 30, 35] };
  assert.deepEqual(extremosPrevistos(prev, agora), { min: 16, max: 30 });
  assert.equal(extremosPrevistos(null, agora), null);
});
