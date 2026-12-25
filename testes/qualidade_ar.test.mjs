// Ar do quarto (app/qualidade_ar.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decaimentos, noites, faixaCo2, comoEstava, C_FORA } from '../app/qualidade_ar.js';

const H = 3600e3, MIN = 60e3;
const T0 = Date.UTC(2026, 11, 24, 10);   // 24/12 7h em Brasília

test('faixas de CO₂', () => {
  assert.equal(faixaCo2(600).chave, 'otimo');
  assert.equal(faixaCo2(1000).chave, 'bom');
  assert.equal(faixaCo2(1200).chave, 'abafado');
  assert.equal(faixaCo2(1800).chave, 'ruim');
  assert.equal(faixaCo2(2500).chave, 'muito_alto');
  assert.equal(comoEstava(0.5), 'porta e janela fechadas');
  assert.equal(comoEstava(2), 'porta aberta');
  assert.equal(comoEstava(5), 'janela aberta');
});

function serieDecai(lambda, { c0 = 2000, passo = 5, ruido = 0, antes = 1700, n = 18 } = {}) {
  const s = [];
  // sobe até o pico (noite) e depois cai (a casa acordou e abriu a porta)
  for (let k = 0; k < 6; k++) s.push({ t: T0 - (6 - k) * passo * MIN, y: antes + k * ((c0 - antes) / 6) });
  for (let k = 0; k < n; k++) {
    const t = (k * passo) / 60;
    const r = ruido ? ruido * Math.sin(k * 12.9898) : 0;
    s.push({ t: T0 + k * passo * MIN, y: C_FORA + (c0 - C_FORA) * Math.exp(-lambda * t) + r });
  }
  return s;
}

test('decaimento sem ruído devolve as trocas de ar', () => {
  const d = decaimentos(serieDecai(2.0));
  assert.equal(d.length, 1);
  assert.ok(Math.abs(d[0].lambda - 2.0) < 1e-6, String(d[0].lambda));
  assert.equal(d[0].inicio, T0);
  assert.ok(d[0].r2 > 0.999);
});

test('decaimento com ruído do sensor (±8 ppm) fica perto', () => {
  const d = decaimentos(serieDecai(0.6, { n: 30, ruido: 8 }));
  assert.equal(d.length, 1);
  assert.ok(Math.abs(d[0].lambda - 0.6) < 0.08, String(d[0].lambda));
});

test('janela aberta: queda rápida também é achada; perto do ar de fora para', () => {
  const d = decaimentos(serieDecai(5.0, { n: 20 }));
  assert.equal(d.length, 1);
  assert.ok(Math.abs(d[0].lambda - 5) < 0.3, String(d[0].lambda));
  assert.ok(d[0].c1 - C_FORA > 40, 'não usa os pontos colados no ar de fora (o log explode no ruído)');
});

test('sem queda de verdade: nada', () => {
  const plano = Array.from({ length: 30 }, (_, k) => ({ t: T0 + k * 5 * MIN, y: 700 + 5 * Math.sin(k) }));
  assert.deepEqual(decaimentos(plano), []);
  assert.deepEqual(decaimentos([]), []);
});

test('noites: pico, média e horas acima de 1.000 e 1.400', () => {
  const s = [];
  const inicio = Date.UTC(2026, 11, 24, 23);   // 24/12 20h em Brasília
  for (let k = 0; k < 14 * 12; k++) {          // 14 horas de 5 em 5 minutos
    const t = inicio + k * 5 * MIN;
    const h = k / 12;
    s.push({ t, y: h < 4 ? 600 : h < 12 ? 1500 : 800 });
  }
  const r = noites(s);
  assert.equal(r.length, 1);
  assert.equal(r[0].noite, '2026-12-24');
  assert.equal(r[0].maximo, 1500);
  assert.ok(Math.abs(r[0].horas_acima_1400 - 8) < 1e-9, 'das 0h às 8h');
  assert.ok(Math.abs(r[0].horas_acima_1000 - 8) < 1e-9);
  assert.equal(r[0].leituras, 14 * 12, 'das 20h às 10h, de 5 em 5 minutos');
  const comDia = [...s, { t: Date.UTC(2026, 11, 25, 16), y: 3000 }];   // 13h: fora da noite
  assert.equal(noites(comDia)[0].maximo, 1500, 'leitura de dia não entra na noite');
  assert.equal(H, 3600e3);
});
