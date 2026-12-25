// Plano grátis (app/plano.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { porExtenso, bytesTexto, projecao } from '../app/plano.js';

test('números por extenso', () => {
  assert.equal(porExtenso(950), '950');
  assert.equal(porExtenso(2500), '2,5 mil');
  assert.equal(porExtenso(12000), '12 mil');
  assert.equal(porExtenso(500000), '500 mil');
  assert.equal(porExtenso(1200000), '1,2 milhão');
  assert.equal(porExtenso(3400000), '3,4 milhões');
  assert.equal(porExtenso(2000000), '2 milhões');
  assert.equal(porExtenso(1000), '1 mil');
});

test('tamanhos', () => {
  assert.equal(bytesTexto(900), '900 bytes');
  assert.equal(bytesTexto(5 * 1024 * 1024 + 300000), '5,3 MB');
  assert.equal(bytesTexto(500 * 1024 * 1024), '500 MB');
});

test('projeção: leituras param de crescer em 90 dias; médias crescem devagar', () => {
  const uso = {
    banco_bytes: 40 * 1024 * 1024, limite_bytes: 500 * 1024 * 1024, guardar_dias: 90,
    leituras: { total: 100000, bytes: 12 * 1024 * 1024, bytes_por_linha: 120, por_dia: 3000, sensores_ativos: 21 },
    medias_hora: { total: 0, bytes: 16384, bytes_por_linha: null },
  };
  const p = projecao(uso);
  assert.ok(Math.abs(p.leiturasEstavel - 3000 * 90 * 120) < 1);
  assert.equal(p.crescimentoDia, 21 * 24 * 110);
  assert.ok(p.cabe);
  // folga ≈ 500 MB − (28 MB de outras tabelas + 32,4 MB de leituras estáveis) = ~440 MB; 55 kB por dia → ~23 anos
  assert.ok(p.anos > 20 && p.anos < 25, `cabe por mais de 20 anos (${p.anos})`);
  assert.ok(Math.abs(p.usoPct - 8) < 1e-9);
  const cheio = projecao({ ...uso, leituras: { ...uso.leituras, por_dia: 60000 } });
  assert.equal(cheio.cabe, false);
});
