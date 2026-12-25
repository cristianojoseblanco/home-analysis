// Previsão de rega que considera o tempo (app/ciencia.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  penmanMonteithHorario, demandaEvaporativa, calibrarPrevisao, montarDemanda, ajustarComTempo,
  analisarSolo, preverComTempo, detectarRegas, sEm, LUX_POR_WM2, sorteador,
} from '../app/ciencia.js';

const H = 3600e3;
const F = JSON.parse(readFileSync(new URL('./dados/simulado_tempo.json', import.meta.url)));
const P = (a) => a.map(([t, y]) => ({ t: t * 1000, y }));
const LUZ = P(F.luz_passo60), TEMP = P(F.temp_passo60), UMID = P(F.umid_passo60);
const R = F.tempo_real_passo60;
const REAL = { t: R.ghi.map(([t]) => t * 1000), ghi: R.ghi.map((x) => x[1]), temp: R.temp.map((x) => x[1]), ur: R.ur.map((x) => x[1]) };

function janela(prev, de, ate) {
  const idx = prev.t.map((_, i) => i).filter((i) => prev.t[i] >= de && prev.t[i] < ate);
  return { t: idx.map((i) => prev.t[i]), ghi: idx.map((i) => prev.ghi[i]), temp: idx.map((i) => prev.temp[i]), ur: idx.map((i) => prev.ur[i]) };
}

test('Penman-Monteith horário confere com o exemplo 19 da FAO-56', () => {
  // N'Diaye, Senegal: 14h–15h, 38 °C, 52%, vento 3,3 m/s, Rn 1,749 MJ/m²/h → 0,63 mm/h
  assert.ok(Math.abs(penmanMonteithHorario(1.749, 38, 52, { pressaoKpa: 101.2, vento: 3.3 }) - 0.63) < 0.005);
  // 2h–3h, 28 °C, 90%, vento 1,9 m/s, Rn −0,100 → 0,0 mm/h
  assert.ok(penmanMonteithHorario(-0.1, 28, 90, { pressaoKpa: 101.2, vento: 1.9 }) < 0.01);
});

test('demanda: sol, calor e ar seco aumentam; noite quase zero', () => {
  const dia = demandaEvaporativa(500, 28, 45);
  assert.ok(dia > 0.2 && dia < 0.8, `dia ${dia}`);
  assert.ok(demandaEvaporativa(500, 28, 45) > demandaEvaporativa(200, 28, 45));
  assert.ok(demandaEvaporativa(300, 32, 45) > demandaEvaporativa(300, 20, 45));
  assert.ok(demandaEvaporativa(300, 25, 30) > demandaEvaporativa(300, 25, 85));
  assert.ok(demandaEvaporativa(0, 20, 80) < 0.03);
});

test('calibra a previsão contra os sensores da placa', () => {
  const t0 = Date.UTC(2026, 11, 1);
  const prev = { t: [], ghi: [], temp: [], ur: [] };
  const luz = [], temp = [], umid = [];
  for (let h = 0; h < 72; h++) {
    const t = t0 + h * H;
    const ghi = Math.max(0, 800 * Math.sin(((h % 24) - 6) / 12 * Math.PI));
    prev.t.push(t); prev.ghi.push(ghi); prev.temp.push(22 + (h % 24) / 6); prev.ur.push(70);
    luz.push({ t, y: ghi * 0.3 * LUX_POR_WM2 });
    temp.push({ t, y: 22 + (h % 24) / 6 + 1.5 });
    umid.push({ t, y: 64 });
  }
  const cal = calibrarPrevisao(luz, temp, umid, prev);
  assert.ok(Math.abs(cal.fator - 0.3) < 1e-9);
  assert.ok(Math.abs(cal.ajusteT - 1.5) < 1e-9);
  assert.ok(Math.abs(cal.ajusteUR + 6) < 1e-9);
});

test('ajuste com o tempo recupera os parâmetros de dados sintéticos', () => {
  const t0 = Date.UTC(2026, 11, 1, 3);
  const luz = [], temp = [], umid = [];
  for (let h = 0; h < 24 * 12; h++) {
    const t = t0 + h * H, hl = (h + 21) % 24;
    const nublado = Math.floor(h / 24) % 3 === 1 ? 0.3 : 1;
    luz.push({ t, y: Math.max(0, 40000 * Math.sin((hl - 6) / 12 * Math.PI)) * nublado });
    temp.push({ t, y: 21 + 6 * Math.max(0, Math.sin((hl - 8) / 12 * Math.PI)) });
    umid.push({ t, y: 75 - 20 * Math.max(0, Math.sin((hl - 8) / 12 * Math.PI)) });
  }
  const linha = montarDemanda({ luz, temp, umid, desde: t0, agora: t0 + 12 * 24 * H, dias: 1 });
  const rnd = sorteador(3);
  const verdade = { r: 6, a: Math.log(60), k0: 0.05, k1: 0.12 };
  const pontos = [];
  for (let m = 0; m < 10 * 24 * 2; m++) {
    const t = t0 + m * 0.5 * H;
    const y = verdade.r + Math.exp(verdade.a - verdade.k0 * (t - t0) / (24 * H) - verdade.k1 * sEm(linha, t));
    pontos.push({ t, y: y + (rnd() - 0.5) * 0.4 });
  }
  const aj = ajustarComTempo(pontos, linha, t0, 6);
  assert.ok(Math.abs(aj.k0 - 0.05) < 0.01, `k0 ${aj.k0}`);
  assert.ok(Math.abs(aj.k1 - 0.12) < 0.01, `k1 ${aj.k1}`);
  assert.ok(aj.r2 > 0.99);
});

// Volta no tempo a cada 12 h dos ciclos simulados, prevê com e sem o tempo
// (previsão do tempo "perfeita": o tempo verdadeiro do simulador) e compara com
// quando o solo realmente chegou ao limiar.
function backtest(planta, limiar) {
  const solo = P(F.solo_passo30[planta]);
  const regas = detectarRegas(solo).map((r) => r.t ?? r);
  const ini = solo[0].t, fim = solo[solo.length - 1].t;
  const erros = { relogio: [], tempo: [] };
  for (let t0 = ini + 10 * 24 * H; t0 < fim - 12 * H; t0 += 12 * H) {
    const ate = solo.filter((p) => p.t <= t0);
    const analise = analisarSolo(ate, { limiar, agora: t0, B: 0 });
    if (!analise.atual || !Number.isFinite(analise.atual.faltamH) || t0 - analise.atual.inicio < 36 * H) continue;
    const prox = regas.find((r) => r > t0) ?? Infinity;
    const fut = solo.filter((p) => p.t > t0 && p.t < prox);
    let chegou = null;
    for (let i = 1; i < fut.length; i++) if (fut[i].y <= limiar && fut[i - 1].y <= limiar) { chegou = fut[i - 1].t; break; }
    if (chegou === null) continue;
    const r = preverComTempo({
      solo: ate, luz: LUZ.filter((p) => p.t < t0), temp: TEMP.filter((p) => p.t < t0), umid: UMID.filter((p) => p.t < t0),
      prev: janela(REAL, t0 - 7 * 24 * H, t0 + 10 * 24 * H), limiar, agora: t0, analise, B: 0,
    });
    if (!r || !Number.isFinite(r.chegada)) continue;
    erros.relogio.push({ e: (t0 + analise.atual.faltamH * H - chegou) / H, antecedencia: (chegou - t0) / H });
    erros.tempo.push({ e: (r.chegada - chegou) / H, antecedencia: (chegou - t0) / H });
  }
  const mae = (v, ate) => {
    const x = v.filter((o) => o.antecedencia <= ate);
    return { n: x.length, h: x.reduce((s, o) => s + Math.abs(o.e), 0) / x.length };
  };
  return {
    semana: { relogio: mae(erros.relogio, 168), tempo: mae(erros.tempo, 168) },
    tudo: { relogio: mae(erros.relogio, Infinity), tempo: mae(erros.tempo, Infinity) },
  };
}

// Resultado em 24/12/2026 (erro médio, previsões até 7 dias antes):
//   cacto 15%: relógio 6,6 h → tempo 1,1 h · cacto 20%: 24,3 h → 4,7 h · erva 35%: 6,0 h → 2,2 h
// Além da previsão do tempo (10 dias), o modelo usa o dia típico e fica tão
// incerto quanto o do relógio: o cacto a 15% com mais de 7 dias de
// antecedência erra mais (32 h × 20 h), por isso a faixa cresce tanto lá.
test('no simulador, olhar o tempo erra bem menos que olhar só o relógio (até 7 dias antes)', () => {
  for (const [p, l] of [['cacto', 15], ['cacto', 20], ['erva_baleeira', 35]]) {
    const { semana, tudo } = backtest(p, l);
    const txt = `${p} ${l}%: tempo ${semana.tempo.h.toFixed(1)} h × relógio ${semana.relogio.h.toFixed(1)} h`;
    assert.ok(semana.tempo.n >= 15, `${txt} (só ${semana.tempo.n} previsões)`);
    assert.ok(semana.tempo.h < 0.5 * semana.relogio.h, txt);
    assert.ok(semana.tempo.h < 6, txt);
    assert.ok(tudo.tempo.h < 1.25 * tudo.relogio.h, `${p} ${l}% (todas): ${tudo.tempo.h.toFixed(1)} × ${tudo.relogio.h.toFixed(1)}`);
  }
});

test('previsão completa: intervalo em volta da estimativa e origem das horas', () => {
  const todos = P(F.solo_passo30.cacto);
  const agora = todos[todos.length - 1].t - 6 * 24 * H;   // deixa 6 dias de "futuro" para a previsão
  const solo = todos.filter((p) => p.t <= agora);
  const antes = (v) => v.filter((p) => p.t < agora);
  const analise = analisarSolo(solo, { limiar: 15, agora, B: 0 });
  const r = preverComTempo({
    solo, luz: antes(LUZ), temp: antes(TEMP), umid: antes(UMID), prev: janela(REAL, agora - 7 * 24 * H, agora + 10 * 24 * H),
    limiar: 15, agora, analise, B: 80,
  });
  assert.ok(r && r.temPrevisao);
  assert.ok(r.B >= 70);
  assert.ok(Number.isFinite(r.faltamH) && r.faltamH > 0);
  assert.ok(r.intervaloH[0] <= r.faltamH && r.faltamH <= r.intervaloH[1]);
  assert.ok(r.calibracao.ciclos >= 1);
  assert.ok([0.5, 0.75, 1].includes(r.calibracao.beta));
  assert.ok(r.base.medidas > 24 * 20 && r.base.previstas > 24 * 5);
  assert.ok(r.base.calibracao.fator > 0.05 && r.base.calibracao.fator < 1);
});
