// SOS sem internet (app/sos.js) e botões do modo fácil (app/facil.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarTelefone, formatarTelefone, linkSms, textoSos, pendenteValido, ehErroDeRede, ehIphone, EMERGENCIAS } from '../app/sos.js';
import { botoesFacil } from '../app/facil.js';

test('celular: aceita como as pessoas digitam e guarda no formato internacional', () => {
  assert.equal(normalizarTelefone('(11) 91234-5678'), '+5511912345678');
  assert.equal(normalizarTelefone('11912345678'), '+5511912345678');
  assert.equal(normalizarTelefone('011 91234 5678'), '+5511912345678');
  assert.equal(normalizarTelefone('+55 11 91234-5678'), '+5511912345678');
  assert.equal(normalizarTelefone('55 11 91234-5678'), '+5511912345678');
  assert.equal(normalizarTelefone('(11) 3456-7890'), '+551134567890', 'fixo também');
  assert.equal(normalizarTelefone('(55) 99123-4567'), '+5555991234567', 'DDD 55 (Santa Maria) não vira código do país');
  assert.equal(normalizarTelefone('+1 415 555 0123'), '+14155550123', 'de fora do Brasil');
  for (const ruim of ['', '91234-5678', '123', '+0 11 91234 5678', 'abc', null, undefined, '+55 11 91234-5678 99999 99']) {
    assert.equal(normalizarTelefone(ruim), null, `recusa ${ruim}`);
  }
});

test('celular: mostra do jeito brasileiro', () => {
  assert.equal(formatarTelefone('+5511912345678'), '(11) 91234-5678');
  assert.equal(formatarTelefone('+551134567890'), '(11) 3456-7890');
  assert.equal(formatarTelefone('+14155550123'), '+14155550123');
});

test('SMS: iPhone separa o texto com &, Android com ?', () => {
  const t = 'SOS: preciso de ajuda agora.';
  assert.equal(linkSms('+5511912345678', t, true), 'sms:+5511912345678&body=SOS%3A%20preciso%20de%20ajuda%20agora.');
  assert.equal(linkSms('+5511912345678', t, false), 'sms:+5511912345678?body=SOS%3A%20preciso%20de%20ajuda%20agora.');
  assert.equal(ehIphone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)', 5), true);
  assert.equal(ehIphone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true, 'iPad se diz Mac, mas tem toque');
  assert.equal(ehIphone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false);
  assert.equal(ehIphone('Mozilla/5.0 (Linux; Android 14; SM-A546E)', 5), false);
});

test('texto do SMS: localização só quando vem', () => {
  assert.equal(textoSos({ nome: 'Evelyn' }), 'SOS de Evelyn: preciso de ajuda agora.');
  assert.equal(textoSos({}), 'SOS: preciso de ajuda agora.');
  assert.equal(textoSos({ nome: 'Evelyn', coords: { latitude: -23.691234567, longitude: -46.56, accuracy: 12.4 } }),
    'SOS de Evelyn: preciso de ajuda agora. Estou aqui: https://www.google.com/maps?q=-23.69123,-46.56000 (±12 m)');
  assert.equal(textoSos({ coords: { latitude: NaN, longitude: 1 } }), 'SOS: preciso de ajuda agora.');
});

test('pedido que não saiu vale por 12 horas', () => {
  const agora = Date.UTC(2026, 11, 29, 15, 0);
  assert.equal(pendenteValido({ quando: agora - 3600000 }, agora), true);
  assert.equal(pendenteValido({ quando: agora - 13 * 3600000 }, agora), false);
  assert.equal(pendenteValido({ quando: agora + 60000 }, agora), false, 'no futuro: relógio mexido');
  assert.equal(pendenteValido(null, agora), false);
});

test('erro de rede: sem internet ou falha de conexão; erro do banco não', () => {
  assert.equal(ehErroDeRede(new Error('qualquer'), false), true);
  assert.equal(ehErroDeRede({ message: 'TypeError: Failed to fetch' }, true), true);
  assert.equal(ehErroDeRede({ message: 'Load failed' }, true), true, 'Safari');
  assert.equal(ehErroDeRede(new Error('tempo esgotado'), true), true);
  assert.equal(ehErroDeRede({ message: 'new row violates row-level security policy' }, true), false);
});

test('emergência: polícia, SAMU e bombeiros', () => {
  assert.deepEqual(EMERGENCIAS.map(([n]) => n), ['190', '192', '193']);
});

test('modo fácil: só o botão do que a pessoa vê', () => {
  assert.deepEqual(botoesFacil(null), ['sos', 'saidas', 'ajuda', 'banho', 'encomendas'], 'sem saber ainda: tudo');
  assert.deepEqual(botoesFacil({ banho: {}, encomendas: {} }), ['banho', 'encomendas']);
  assert.deepEqual(botoesFacil({ fora: {}, banho: {} }), ['sos', 'saidas', 'banho']);
  assert.deepEqual(botoesFacil({}), []);
});
