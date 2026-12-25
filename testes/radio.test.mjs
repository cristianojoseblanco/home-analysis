// Mapa do Wi-Fi (app/radio.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ajustarLogDistancia, prever, interpolarMapa, faixaSinal, corSinal, demonstracao, distancia, D_MIN } from '../app/radio.js';

const rot = { x: 0, y: 0 };

test('ajuste log-distância devolve P0 e n de dados sem ruído', () => {
  const pontos = [1, 2, 3, 5, 8, 12].map((d) => ({ x: d, y: 0, rssi: -40 - 10 * 2.7 * Math.log10(d) }));
  const m = ajustarLogDistancia(pontos, rot);
  assert.ok(Math.abs(m.P0 + 40) < 1e-9 && Math.abs(m.n - 2.7) < 1e-9, `${m.P0} ${m.n}`);
  assert.ok(m.sigma < 1e-9 && Math.abs(m.r2 - 1) < 1e-12);
  assert.equal(m.residuos.length, 6);
  assert.ok(Math.abs(prever(m, 10) - (-67)) < 1e-9);
});

test('com ruído: n perto do verdadeiro e σ perto do ruído', () => {
  let s = 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const pontos = [];
  for (let i = 0; i < 300; i++) {
    const d = 1 + 14 * rnd();
    pontos.push({ x: d, y: 0, rssi: -38 - 10 * 3 * Math.log10(d) + 3 * gauss() });
  }
  const m = ajustarLogDistancia(pontos, rot);
  assert.ok(Math.abs(m.n - 3) < 0.25, String(m.n));
  assert.ok(Math.abs(m.sigma - 3) < 0.4, String(m.sigma));
  assert.ok(m.epN > 0 && m.epN < 0.2);
});

test('poucos pontos ou todos à mesma distância: sem ajuste', () => {
  assert.equal(ajustarLogDistancia([{ x: 1, y: 0, rssi: -50 }, { x: 2, y: 0, rssi: -55 }], rot), null);
  assert.equal(ajustarLogDistancia([{ x: 3, y: 0, rssi: -50 }, { x: 0, y: 3, rssi: -55 }, { x: -3, y: 0, rssi: -52 }], rot), null);
  assert.equal(distancia({ x: 0.1, y: 0 }, rot), D_MIN);
});

test('mapa de calor passa pelos pontos medidos e segue o modelo longe deles', () => {
  const pontos = [{ x: 1.125, y: 1.125, rssi: -50 }, { x: 5.125, y: 3.125, rssi: -80 }, { x: 3.125, y: 0.625, rssi: -60 }];
  const m = { P0: -40, n: 2.5 };
  const g = interpolarMapa(pontos, rot, m, { largura: 8, altura: 4, passo: 0.25 });
  assert.equal(g.nx, 32);
  assert.equal(g.ny, 16);
  const em = (x, y) => g.valores[Math.floor(y / 0.25) * g.nx + Math.floor(x / 0.25)];
  assert.ok(Math.abs(em(1.125, 1.125) + 50) < 1e-4, 'célula do ponto = medida');
  assert.ok(Math.abs(em(5.125, 3.125) + 80) < 1e-4);
  // longe dos pontos, a correção dos resíduos vai sumindo e sobra o modelo
  const maiorResiduo = Math.max(...pontos.map((p) => Math.abs(p.rssi - prever(m, Math.hypot(p.x, p.y)))));
  const longe = em(7.875, 0.125);
  assert.ok(Math.abs(longe - prever(m, Math.hypot(7.875, 0.125))) < 0.5 * maiorResiduo, 'longe dos pontos fica mais perto do modelo');
  const semModelo = interpolarMapa(pontos, null, null, { largura: 8, altura: 4 });
  assert.ok(Math.abs(semModelo.valores[Math.floor(1.125 / 0.25) * semModelo.nx + Math.floor(1.125 / 0.25)] + 50) < 1e-4);
});

test('faixas e cores do sinal', () => {
  assert.equal(faixaSinal(-50).chave, 'excelente');
  assert.equal(faixaSinal(-67).chave, 'bom');
  assert.equal(faixaSinal(-70).chave, 'razoavel');
  assert.equal(faixaSinal(-80).chave, 'fraco');
  assert.equal(faixaSinal(-95).chave, 'ruim');
  assert.deepEqual(corSinal(-120), [184, 50, 47]);
  assert.deepEqual(corSinal(-40), [31, 122, 77]);
});

test('demonstração: fictícia, determinística, e as paredes aparecem nos resíduos', () => {
  const a = demonstracao(7), b = demonstracao(7);
  assert.deepEqual(a.pontos, b.pontos);
  assert.ok(a.pontos.every((p) => p.origem === 'simulado'));
  assert.match(a.mapa.nome, /fictício/);
  const m = ajustarLogDistancia(a.pontos, { x: a.mapa.roteador_x, y: a.mapa.roteador_y });
  assert.ok(m.n > 2.4, 'paredes deixam o expoente maior que o do espaço livre');
  const pior = m.residuos.reduce((x, y) => (y.residuo < x.residuo ? y : x));
  assert.ok(pior.x > 5, 'o pior resíduo fica do outro lado das paredes');
});
