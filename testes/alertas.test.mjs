// Aba Alertas (app/alertas.js): dias, horas e filtros das caixinhas.
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chaveDia, rotuloDia, agruparPorDia, horaDoAviso, filtrosDisponiveis, filtrar, tipoDe, TIPOS } from '../app/alertas.js';

const agora = new Date('2026-12-29T15:00:00Z'); // terça, 12:00 em São Paulo

test('o dia é o do calendário da casa (São Paulo), não o de Greenwich', () => {
  assert.equal(chaveDia('2026-12-29T02:30:00Z'), '2026-12-28', '23:30 de segunda em São Paulo');
  assert.equal(chaveDia('2026-12-29T03:00:00Z'), '2026-12-29');
});

test('Hoje, Ontem e depois o dia da semana', () => {
  assert.equal(rotuloDia('2026-12-29', agora), 'Hoje');
  assert.equal(rotuloDia('2026-12-28', agora), 'Ontem');
  assert.equal(rotuloDia('2026-12-22', agora), 'Ter, 22 de dez');
  // logo depois da meia-noite em São Paulo, "hoje" já é o dia novo
  const madrugada = new Date('2026-12-30T03:10:00Z');
  assert.equal(rotuloDia('2026-12-30', madrugada), 'Hoje');
  assert.equal(rotuloDia('2026-12-29', madrugada), 'Ontem');
});

test('agrupa por dia mantendo a ordem (mais novos primeiro)', () => {
  const lista = [
    { id: 1, criada_em: '2026-12-29T14:00:00Z' },
    { id: 2, criada_em: '2026-12-29T04:00:00Z' },
    { id: 3, criada_em: '2026-12-29T02:00:00Z' }, // 23:00 de ontem
    { id: 4, criada_em: '2026-12-20T12:00:00Z' },
  ];
  const g = agruparPorDia(lista, agora);
  assert.deepEqual(g.map((x) => x.rotulo), ['Hoje', 'Ontem', 'Dom, 20 de dez']);
  assert.deepEqual(g.map((x) => x.itens.map((n) => n.id)), [[1, 2], [3], [4]]);
  assert.deepEqual(agruparPorDia([], agora), []);
});

test('hora do aviso: "agora", "há N min" e depois só a hora', () => {
  assert.equal(horaDoAviso('2026-12-29T14:59:40Z', agora), '11:59 · agora');
  assert.equal(horaDoAviso('2026-12-29T14:55:00Z', agora), '11:55 · há 5 min');
  assert.equal(horaDoAviso('2026-12-29T10:07:00Z', agora), '07:07');
});

test('filtros: todos, urgentes só se houver, e um por projeto sem repetir', () => {
  const lista = [
    { tipo: 'rega' }, { tipo: 'sos', urgente: true }, { tipo: 'chegada' }, { tipo: 'rega' }, { tipo: 'desconhecido' },
  ];
  assert.deepEqual(filtrosDisponiveis(lista), ['Todos', 'Urgentes', 'Plantas', 'Fora de casa', 'Avisos']);
  assert.deepEqual(filtrosDisponiveis([{ tipo: 'banho' }]), ['Todos', 'Banho']);
  assert.equal(filtrar(lista, 'Todos').length, 5);
  assert.equal(filtrar(lista, null).length, 5);
  assert.deepEqual(filtrar(lista, 'Urgentes'), [lista[1]]);
  assert.deepEqual(filtrar(lista, 'Fora de casa'), [lista[1], lista[2]]);
});

test('todo tipo de aviso do banco tem projeto, ícone e rota', () => {
  // tipos que o banco cria (privado.avisar) — se aparecer um novo, ele precisa entrar em TIPOS
  for (const t of ['sos', 'chegada', 'quarto', 'encomenda', 'banho', 'rega', 'placa', 'internet', 'chuva', 'guarda_chuva', 'ar', 'relatorio', 'teste']) {
    assert.ok(TIPOS[t], `falta o tipo ${t}`);
    assert.match(TIPOS[t].url, /^#\/[a-z0-9/_-]*$/);
  }
  assert.equal(tipoDe('nao-existe').projeto, 'Avisos');
});
