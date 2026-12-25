// Avisos no service worker (app/sw.js): como o texto da função vira notificação
// e o que acontece ao tocar nela. Roda o sw.js de verdade num "self" falso.
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const CODIGO = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');
const ESCOPO = 'https://cristianojoseblanco.github.io/home-analysis/';

function carregar() {
  const ouvintes = {}, mostradas = [], janelas = [], abertas = [];
  const self = {
    addEventListener: (tipo, fn) => { ouvintes[tipo] = fn; },
    registration: { scope: ESCOPO, showNotification: async (titulo, opcoes) => { mostradas.push({ titulo, opcoes }); } },
    clients: { matchAll: async () => janelas, openWindow: async (u) => { abertas.push(u); }, claim: async () => {} },
    location: { origin: 'https://cristianojoseblanco.github.io' },
    skipWaiting: () => {},
  };
  vm.runInContext(CODIGO, vm.createContext({ self, caches: {}, fetch: () => {}, URL, Date, console }));
  const disparar = async (tipo, evento) => {
    const esperas = [];
    ouvintes[tipo]({ ...evento, waitUntil: (p) => esperas.push(p) });
    await Promise.all(esperas);
  };
  return { ouvintes, mostradas, janelas, abertas, disparar };
}

const push = (obj) => ({ data: { json: () => (typeof obj === 'string' ? JSON.parse(obj) : obj), text: () => String(obj) } });

test('SOS: fica na tela, vibra, substitui pela mesma tag e abre o Fora de casa', async () => {
  const sw = carregar();
  await sw.disparar('push', push({ id: 7, titulo: 'SOS de Evelyn', corpo: 'Evelyn pediu ajuda às 14:32.', url: '#/fora', tag: 'sos-12', urgente: true, criada_em: '2026-12-25T17:32:00Z' }));
  const [n] = sw.mostradas;
  assert.equal(n.titulo, 'SOS de Evelyn');
  assert.equal(n.opcoes.body, 'Evelyn pediu ajuda às 14:32.');
  assert.equal(n.opcoes.requireInteraction, true);
  assert.ok(Array.isArray(n.opcoes.vibrate));
  assert.equal(n.opcoes.tag, 'sos-12');
  assert.equal(n.opcoes.renotify, true);
  assert.equal(n.opcoes.data.url, '#/fora');
  assert.equal(n.opcoes.timestamp, Date.parse('2026-12-25T17:32:00Z'));
});

test('aviso comum: sem tag não tem renotify; endereço estranho vira o Início', async () => {
  const sw = carregar();
  await sw.disparar('push', push({ titulo: 'Fictício · Hora de regar o cacto', corpo: 'x', url: 'javascript:alert(1)' }));
  const [n] = sw.mostradas;
  assert.equal(n.opcoes.requireInteraction, false);
  assert.equal('renotify' in n.opcoes, false);
  assert.equal(n.opcoes.data.url, '#/inicio');
});

test('texto que não é JSON ainda vira notificação', async () => {
  const sw = carregar();
  await sw.disparar('push', { data: { json: () => { throw new Error('não é JSON'); }, text: () => 'oi' } });
  assert.equal(sw.mostradas[0].titulo, 'Home Analysis');
  assert.equal(sw.mostradas[0].opcoes.body, 'oi');
});

test('tocar: com o app aberto, leva para a tela do aviso; fechado, abre o app nela', async () => {
  const sw = carregar();
  const recebidas = [];
  let focou = false;
  sw.janelas.push({ url: `${ESCOPO}#/inicio`, focus: async () => { focou = true; }, postMessage: (m) => recebidas.push(m) });
  let fechou = false;
  await sw.disparar('notificationclick', { notification: { data: { url: '#/banho' }, close: () => { fechou = true; } } });
  assert.ok(fechou && focou);
  assert.deepEqual(JSON.parse(JSON.stringify(recebidas)), [{ tipo: 'abrir', url: '#/banho' }]);
  const sw2 = carregar();
  await sw2.disparar('notificationclick', { notification: { data: { url: '#/planta/cacto' }, close: () => {} } });
  assert.deepEqual(sw2.abertas, [`${ESCOPO}#/planta/cacto`]);
});
