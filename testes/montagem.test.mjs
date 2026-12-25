// Modo ao vivo: montagem e calibração (app/montagem.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { situacaoSensor, janela, umidadeSolo, conferirCalibracao, leiturasDemo, CALADO_S } from '../app/montagem.js';

const AGORA = Date.UTC(2026, 11, 25, 15);
const s = (t) => AGORA / 1000 - t;

test('sensor respondendo, calado, esperando e fora do esperado', () => {
  assert.equal(situacaoSensor({ grandeza: 'temperatura', modelo: 'BME280', ao_vivo: [[s(3), 24.1, null]] }, AGORA).estado, 'ok');
  const calado = situacaoSensor({ grandeza: 'temperatura', modelo: 'BME280', ao_vivo: [[s(CALADO_S + 5), 24.1, null]] }, AGORA);
  assert.equal(calado.estado, 'calado');
  assert.match(calado.dica, /SDA no GPIO21/);
  assert.equal(situacaoSensor({ grandeza: 'luz', modelo: 'BH1750', ao_vivo: [] }, AGORA).estado, 'esperando');
  assert.equal(situacaoSensor({ grandeza: 'pressao', modelo: 'BME280', ao_vivo: [[s(2), 400, null]] }, AGORA).estado, 'estranho');
});

test('sensor de solo: pela leitura bruta', () => {
  const solo = (b) => situacaoSensor({ grandeza: 'umidade_solo', modelo: 'Capacitivo v1.2', ao_vivo: [[s(2), 50, b]] }, AGORA);
  assert.equal(solo(2100).estado, 'ok');
  assert.match(solo(4095).texto, /desligado/);
  assert.match(solo(80).texto, /curto/);
});

test('janela da calibração: mediana ignora pico; estável só com pouco desvio', () => {
  const j = janela([2780, 2784, 2779, 2790, 3400, 2781]);
  assert.equal(j.n, 6);
  assert.equal(j.mediana, 2782.5);
  assert.equal(j.estavel, false, 'o pico de 3400 aumenta o desvio');
  const ok = janela([2780, 2784, 2779, 2790, 2781]);
  assert.equal(ok.estavel, true);
  assert.equal(janela([]).mediana, null);
});

test('umidade do solo com a calibração (igual ao banco)', () => {
  assert.equal(umidadeSolo(2800, 2800, 1250), 0);
  assert.equal(umidadeSolo(1250, 2800, 1250), 100);
  assert.equal(umidadeSolo(2025, 2800, 1250), 50);
});

test('confere o passo antes de mandar', () => {
  assert.equal(conferirCalibracao('seco', 2790, 1260).ok, true);
  assert.match(conferirCalibracao('seco', 1500, 1260).motivo, /baixo demais/);
  assert.match(conferirCalibracao('molhado', 2600, 2790).motivo, /alto demais/);
  assert.match(conferirCalibracao('molhado', 1800, 2000).motivo, /300 abaixo/);
  assert.equal(conferirCalibracao('molhado', null, 2790).ok, false);
});

test('demonstração: o solo segue o passo (ar, água, terra)', () => {
  assert.ok(leiturasDemo(10, { solo: 'ar' }).umidade_solo_bruto > 2700);
  assert.ok(leiturasDemo(10, { solo: 'agua' }).umidade_solo_bruto < 1300);
  const t = leiturasDemo(10);
  assert.ok(t.sinal_wifi < -55 && t.sinal_wifi > -65);
});
