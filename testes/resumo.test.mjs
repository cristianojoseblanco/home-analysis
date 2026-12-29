// Destaques do Relatório (app/resumo.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destaques, duracao, plural, secoesVisiveis, secoesEscolhidas, origensDoRelatorio, num } from '../app/resumo.js';

const periodo = (secoes, horas = 12) => ({
  de: new Date(Date.UTC(2026, 11, 29, 3, 0)).toISOString(),
  ate: new Date(Date.UTC(2026, 11, 29, 3 + horas, 0)).toISOString(),
  secoes,
});

test('durações e plurais em português', () => {
  assert.equal(duracao(20), '1 min');
  assert.equal(duracao(37 * 60), '37 min');
  assert.equal(duracao(2 * 3600 + 10 * 60), '2 h 10 min');
  assert.equal(duracao(3 * 3600), '3 h');
  assert.equal(duracao(27 * 3600), '1 dia e 3 h');
  assert.equal(duracao(48 * 3600), '2 dias');
  assert.equal(plural(1, 'vez', 'vezes'), '1 vez');
  assert.equal(plural(2, 'vez', 'vezes'), '2 vezes');
  assert.equal(num(1520), '1.520');
  assert.equal(num(21.46, 1), '21,5');
});

test('sem dados: nenhum destaque', () => {
  assert.deepEqual(destaques(null, null), []);
  assert.deepEqual(destaques(periodo({}), periodo({})), []);
});

test('internet: queda vem com o período anterior; sem queda é boa notícia', () => {
  const atual = periodo({ internet: { origem: 'real', horas_observadas: 168, horas_fora: 37 / 60, quedas: 2, curtas: 1, maior_s: 1800, placa: 'P' } }, 168);
  const ant = periodo({ internet: { origem: 'real', horas_observadas: 168, horas_fora: 0.3, quedas: 1, curtas: 0, placa: 'P' } }, 168);
  const [d] = destaques(atual, ant, 'os 7 dias anteriores');
  assert.equal(d.secao, 'internet');
  assert.equal(d.nivel, 'atencao');
  assert.equal(d.texto, 'A internet caiu 2 vezes (37 min fora); os 7 dias anteriores: 1 vez');
  assert.equal(d.ficticio, false);
  const ok = destaques(periodo({ internet: { origem: 'simulado', horas_observadas: 720, horas_fora: 0, quedas: 0, curtas: 0 } }, 720), null);
  assert.equal(ok[0].nivel, 'bom');
  assert.equal(ok[0].texto, 'Internet no ar o tempo todo: 100% (720 de 720 h)');
  assert.equal(ok[0].ficticio, true, 'simulado vem marcado');
  const pouco = destaques(periodo({ internet: { origem: 'real', horas_observadas: 0.5, horas_fora: 0, quedas: 0, curtas: 0 } }, 1), null);
  assert.equal(pouco[0].texto, 'Internet no ar o tempo todo: nas 30 min observadas');
});

test('SOS aberto é o primeiro; quarto e banho comparam com o anterior (sem parte = zero)', () => {
  const atual = periodo({
    banho: { banhos: 5, minutos_medio: 9.4, voce: { banhos: 2 } },
    quarto: { chamadas: 2, atendidas: 2, minutos_ate_atender: 3.25 },
    fora: { sos: 1, resolvidos: 0 },
  });
  const ant = periodo({ banho: { banhos: 4, minutos_medio: 8 } });
  const lista = destaques(atual, ant, 'ontem até esta hora');
  assert.equal(lista[0].secao, 'fora');
  assert.equal(lista[0].nivel, 'alerta');
  assert.equal(lista[0].texto, '1 pedido de SOS, 1 ainda aberto');
  const quarto = lista.find((d) => d.secao === 'quarto');
  assert.equal(quarto.texto, '2 chamadas de ajuda no quarto; alguém foi em 3,3 min, em média; ontem até esta hora: 0');
  const banho = lista.find((d) => d.secao === 'banho');
  assert.equal(banho.texto, '5 banhos na casa, 9 min em média; você: 2; ontem até esta hora: 4');
  const rapido = destaques(periodo({ quarto: { chamadas: 1, atendidas: 1, minutos_ate_atender: 0.2 } }), null);
  assert.equal(rapido[0].texto, '1 chamada de ajuda no quarto; alguém foi em menos de 1 min, em média', 'sem período anterior, sem comparação');
  const resolvido = destaques(periodo({ fora: { sos: 2, resolvidos: 2 } }), null);
  assert.equal(resolvido[0].nivel, 'atencao');
  assert.equal(resolvido[0].texto, '2 pedidos de SOS, todos resolvidos');
});

test('placas: buraco é atenção, origem por origem; tudo certo é bom', () => {
  const lista = destaques(periodo({
    vigia: [
      { nome: 'Placa das plantas', origem: 'real', buracos: 1, minutos_sem_medir: 70 },
      { nome: 'Ar do quarto', origem: 'simulado', buracos: 0, minutos_sem_medir: 0 },
    ],
  }), null);
  assert.equal(lista[0].texto, 'A placa “Placa das plantas” ficou 1 h 10 min sem medir (1 vez): faltou energia ou ela travou');
  assert.equal(lista[0].ficticio, false);
  const bom = lista.find((d) => d.nivel === 'bom');
  assert.equal(bom.texto, 'A placa “Ar do quarto” mediu sem interrupção');
  assert.equal(bom.ficticio, true);
});

test('CO₂, plantas e estação', () => {
  const atual = periodo({
    ar: { origem: 'simulado', media: 1150, maximo: 2240, horas_acima_1000: 6, horas_acima_1400: 3 },
    plantas: [{ projeto: 'cacto', origem: 'real', regas: 1, minimo: 12, maximo: 41, limiar: 15, horas_abaixo: 5 }],
    estacao: {
      temperatura: { origem: 'real', media: 24, minimo: { valor: 17.24, em: '2026-12-29T08:40:00Z' }, maximo: { valor: 29.8, em: '2026-12-29T18:10:00Z' } },
      pressao: { origem: 'real', media: 924, minimo: { valor: 920.1, em: '2026-12-29T09:00:00Z' }, maximo: { valor: 927.4, em: '2026-12-29T13:00:00Z' } },
    },
  });
  const ant = periodo({
    ar: { origem: 'simulado', media: 980, maximo: 1300, horas_acima_1000: 2, horas_acima_1400: 0 },
    estacao: { temperatura: { origem: 'real', media: 22.5, minimo: { valor: 16, em: '2026-12-28T08:00:00Z' }, maximo: { valor: 27, em: '2026-12-28T18:00:00Z' } } },
  });
  const lista = destaques(atual, ant, 'ontem até esta hora', { cacto: 'Cacto' });
  const ar = lista.find((d) => d.secao === 'ar');
  assert.equal(ar.texto, 'O CO₂ passou de 1.400 ppm por 3 h (pico de 2.240 ppm); ontem até esta hora: média de 980 ppm');
  assert.equal(ar.ficticio, true);
  const abaixo = lista.find((d) => d.secao === 'plantas' && d.nivel === 'atencao');
  assert.equal(abaixo.texto, 'Cacto: 5 h abaixo do ponto de rega (15%)');
  assert.equal(abaixo.url, '#/planta/cacto');
  const temp = lista.find((d) => d.secao === 'estacao' && d.texto.startsWith('Temperatura'));
  assert.equal(temp.texto, 'Temperatura de 17,2 °C (05:40) a 29,8 °C (15:10); em média 1,5 °C mais quente que ontem até esta hora');
  assert.ok(lista.some((d) => d.texto === 'A pressão variou 7,3 hPa: sinal de mudança no tempo'));
  // ordem: atenção antes de informação antes de boa notícia
  const niveis = lista.map((d) => ({ alerta: 0, atencao: 1, info: 2, bom: 3 })[d.nivel]);
  assert.deepEqual(niveis, [...niveis].sort((a, b) => a - b));
});

test('com menos de 2 horas de período, a temperatura não vira destaque', () => {
  const t = { origem: 'real', media: 21.8, minimo: { valor: 21.8, em: '2026-12-29T03:30:00Z' }, maximo: { valor: 21.9, em: '2026-12-29T03:00:00Z' } };
  assert.equal(destaques(periodo({ estacao: { temperatura: t } }, 1), null).length, 0);
  assert.equal(destaques(periodo({ estacao: { temperatura: t } }, 3), null).length, 1);
});

test('em período de vários dias a hora vem com o dia; pressão não vira destaque', () => {
  const atual = periodo({
    estacao: {
      temperatura: { origem: 'real', media: 24, minimo: { valor: 15, em: '2026-12-24T08:40:00Z' }, maximo: { valor: 30, em: '2026-12-27T18:10:00Z' } },
      pressao: { origem: 'real', media: 924, minimo: { valor: 915, em: '2026-12-24T09:00:00Z' }, maximo: { valor: 930, em: '2026-12-26T13:00:00Z' } },
    },
  }, 168);
  const lista = destaques(atual, null);
  assert.equal(lista.length, 1);
  assert.equal(lista[0].texto, 'Temperatura de 15,0 °C (24/12 05:40) a 30,0 °C (27/12 15:10)');
});

test('encomendas e guarda-chuva', () => {
  const lista = destaques(periodo({ encomendas: { recebidas: 3, atrasadas: 1, sem_aviso: 1, no_prazo: 1 }, guarda_chuva: { dias: 2, leve: 1, talvez: 1 } }), null);
  assert.deepEqual(lista.map((d) => d.texto), [
    '1 encomenda chegou depois do prazo',
    '3 encomendas chegaram (1 fora da lista)',
    'Lembrete de guarda-chuva em 2 dias',
  ]);
});

test('seções visíveis e escolhidas', () => {
  const todas = secoesVisiveis(null).map((s) => s.chave);
  assert.ok(todas.includes('plantas') && todas.includes('avisos'));
  const membro = secoesVisiveis({ banho: {}, encomendas: {} }).map((s) => s.chave);
  assert.deepEqual(membro, ['banho', 'encomendas', 'avisos'], 'só o que vê, e os avisos dele');
  assert.deepEqual([...secoesEscolhidas({ banho: {}, cacto: {} }, null)], ['plantas', 'banho', 'avisos'], 'sem escolha: todas as visíveis');
  assert.deepEqual([...secoesEscolhidas({ banho: {}, cacto: {} }, ['banho', 'internet'])], ['banho'], 'escolha de algo que não vê não passa');
});

test('origens do relatório', () => {
  const o = origensDoRelatorio({ plantas: [{ origem: 'real' }], estacao: { temperatura: { origem: 'simulado' } }, banho: { banhos: 1 } });
  assert.deepEqual([...o].sort(), ['real', 'simulado']);
  assert.equal(origensDoRelatorio({}).size, 0);
});
