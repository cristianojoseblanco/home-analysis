// De onde vem cada número da Estação (app/fontes.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rotuloFonte, dicaFonte, sensor, modelo, externo, juntarOrigens, TIPOS_FONTE, SENSORES, MODELOS, EXTERNAS } from '../app/fontes.js';

test('etiquetas: sensor e modelo dizem quando é fictício; externo diz o nome', () => {
  assert.equal(rotuloFonte(sensor('real')), 'Nosso sensor');
  assert.equal(rotuloFonte(sensor('simulado')), 'Nosso sensor · fictício');
  assert.equal(rotuloFonte(modelo('real')), 'Nosso modelo');
  assert.equal(rotuloFonte(modelo('simulado')), 'Nosso modelo · fictício');
  assert.equal(rotuloFonte(externo('Open-Meteo')), 'Open-Meteo');
  assert.equal(rotuloFonte(externo()), 'Fonte externa');
  assert.equal(rotuloFonte(null), '');
  assert.equal(rotuloFonte({ tipo: 'outro' }), '');
});

test('sem origem, sensor e modelo ficam como fictícios (nunca passam por reais)', () => {
  assert.equal(rotuloFonte(sensor()), 'Nosso sensor · fictício');
  assert.equal(rotuloFonte(modelo(undefined)), 'Nosso modelo · fictício');
});

test('conta com uma origem fictícia é fictícia', () => {
  assert.equal(juntarOrigens('real', 'real'), 'real');
  assert.equal(juntarOrigens('real', 'simulado'), 'simulado');
  assert.equal(juntarOrigens(), 'real');
});

test('dicas explicam cada tipo', () => {
  assert.match(dicaFonte(sensor('simulado')), /simulador/);
  assert.match(dicaFonte(externo('ERA5')), /ERA5/);
  assert.equal(Object.keys(TIPOS_FONTE).join(), 'sensor,modelo,externo');
});

test('catálogo das fontes completo', () => {
  assert.deepEqual(SENSORES.map((s) => s.nome), ['BME280', 'BH1750']);
  assert.ok(MODELOS.length >= 10 && MODELOS.every((m) => m.nome && m.como));
  for (const k of ['Open-Meteo', 'ERA5', 'INMET']) {
    const f = EXTERNAS[k];
    assert.ok(f.oque && f.como && f.quando && f.licenca && /^https:\/\//.test(f.url), k);
  }
});
