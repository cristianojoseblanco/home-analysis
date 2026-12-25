// Placa × fontes oficiais (app/comparar.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlEra5, seriesEra5, seriesInmet, parearPorHora, estatisticas, viesPorHora, km } from '../app/comparar.js';

const H = 3600e3;
const T0 = Date.UTC(2026, 11, 20, 3);  // 20/12 0h em Brasília

test('endereço do ERA5 e conversão da resposta', () => {
  const u = urlEra5(-23.694, -46.561, T0, T0 + 3 * 86400e3);
  assert.match(u, /^https:\/\/archive-api\.open-meteo\.com\/v1\/archive\?latitude=-23\.69&longitude=-46\.56&start_date=2026-12-20&end_date=2026-12-23/);
  assert.match(u, /models=era5/);
  const s = seriesEra5({ elevation: 771, hourly: { time: [T0 / 1000, T0 / 1000 + 3600], temperature_2m: [20.5, null], relative_humidity_2m: [80, 82], pressure_msl: [1014, 1013.6], surface_pressure: [925, 924.7] } });
  assert.deepEqual(s.temperatura, [{ t: T0, y: 20.5 }], 'hora sem dado (null) some');
  assert.equal(s.pressaoMar.length, 2);
  assert.equal(s.elevacao, 771);
  assert.deepEqual(seriesEra5(null).temperatura, []);
});

test('INMET vindo do banco', () => {
  const s = seriesInmet([[T0 / 1000, 22.1, 70, 924.3, 16.2, 0], [T0 / 1000 + 3600, null, 72, 924.5, null, 0.4]]);
  assert.deepEqual(s.temperatura, [{ t: T0, y: 22.1 }]);
  assert.equal(s.chuva[1].y, 0.4);
});

test('pares por hora: média das leituras da placa perto da hora cheia', () => {
  const placa = [{ t: T0 - 10 * 60e3, y: 21 }, { t: T0 + 10 * 60e3, y: 23 }, { t: T0 + H + 5 * 60e3, y: 25 }, { t: T0 + 5 * H, y: 99 }];
  const ref = [{ t: T0, y: 20 }, { t: T0 + H, y: 24 }, { t: T0 + 2 * H, y: 24 }];
  const p = parearPorHora(placa, ref);
  assert.deepEqual(p, [{ t: T0, placa: 22, ref: 20 }, { t: T0 + H, placa: 25, ref: 24 }]);
});

test('estatísticas: viés, erro, correlação e a reta', () => {
  const pares = Array.from({ length: 48 }, (_, k) => {
    const ref = 20 + 5 * Math.sin((2 * Math.PI * k) / 24);
    return { t: T0 + k * H, ref, placa: 1.5 + 1.1 * ref };
  });
  const e = estatisticas(pares);
  assert.equal(e.n, 48);
  assert.ok(Math.abs(e.a - 1.5) < 1e-9 && Math.abs(e.b - 1.1) < 1e-9, `${e.a} ${e.b}`);
  assert.ok(Math.abs(e.r - 1) < 1e-12);
  assert.ok(Math.abs(e.vies - (1.5 + 0.1 * 20)) < 1e-9, 'viés = média da diferença');
  assert.equal(estatisticas([{ t: 0, placa: 1, ref: 1 }]), null);
});

test('viés por hora: sol na caixinha aparece só de dia', () => {
  const pares = Array.from({ length: 72 }, (_, k) => {
    const h = k % 24;
    return { t: T0 + k * H, ref: 20, placa: 20 + 0.3 + (h >= 9 && h < 13 ? 3 : 0) };
  });
  const v = viesPorHora(pares);
  assert.equal(v.length, 24);
  assert.ok(Math.abs(v[3].vies - 0.3) < 1e-9);
  assert.ok(Math.abs(v[10].vies - 3.3) < 1e-9);
  assert.equal(v[10].n, 3);
});

test('distância de São Bernardo a Interlagos', () => {
  const d = km(-23.69, -46.56, -23.7244, -46.6775);
  assert.ok(d > 11 && d < 13, String(d));
});
