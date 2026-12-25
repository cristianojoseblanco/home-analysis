// Leituras do INMET (supabase/functions/notificar/inmet.js).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linhasInmet, urlInmet, ESTACOES_PERTO } from '../supabase/functions/notificar/inmet.js';

// Formato da API (os números vêm como texto; hora em UTC).
const resposta = [
  { CD_ESTACAO: 'A771', DT_MEDICAO: '2026-12-24', HR_MEDICAO: '1300', TEM_INS: '23.4', UMD_INS: '71', PRE_INS: '924.1', PTO_INS: '17.8', CHUVA: '0', RAD_GLO: '1520.3', VEN_VEL: '2.1' },
  { CD_ESTACAO: 'A771', DT_MEDICAO: '2026-12-24', HR_MEDICAO: '1400', TEM_INS: '24,0', UMD_INS: null, PRE_INS: '923.8', PTO_INS: null, CHUVA: '1.2', RAD_GLO: null, VEN_VEL: '3' },
  { CD_ESTACAO: 'A771', DT_MEDICAO: '2026-12-24', HR_MEDICAO: '1200', TEM_INS: '9999', UMD_INS: '-5', PRE_INS: '0', PTO_INS: '', CHUVA: null, RAD_GLO: null, VEN_VEL: null },
  { CD_ESTACAO: 'A771', DT_MEDICAO: '2026-12-24', HR_MEDICAO: '1300', TEM_INS: '23.5', UMD_INS: '70', PRE_INS: '924.0', PTO_INS: '17.7', CHUVA: '0', RAD_GLO: '1519', VEN_VEL: '2.0' },
  { CD_ESTACAO: 'A771', DT_MEDICAO: '2026-12-25', HR_MEDICAO: '0', TEM_INS: '19.0', UMD_INS: '88' },
  { DT_MEDICAO: 'lixo', HR_MEDICAO: '1300', TEM_INS: '20' },
  null,
];

test('converte a resposta: hora UTC, números com vírgula, faixas e repetidas', () => {
  const l = linhasInmet(resposta);
  assert.equal(l.length, 3, 'a hora só com valores impossíveis some; a repetida fica uma vez');
  assert.deepEqual(l.map((x) => new Date(x.t * 1000).toISOString()), [
    '2026-12-24T13:00:00.000Z', '2026-12-24T14:00:00.000Z', '2026-12-25T00:00:00.000Z']);
  assert.deepEqual(l[0], { t: Date.UTC(2026, 11, 24, 13) / 1000, temperatura: 23.5, umidade: 70, pressao: 924, orvalho: 17.7, chuva: 0, radiacao: 1519, vento: 2 },
    'a última versão da hora vale');
  assert.equal(l[1].temperatura, 24, 'vírgula decimal');
  assert.equal(l[1].umidade, null);
  assert.equal(l[2].pressao, null, 'campo que não veio fica vazio');
});

test('erros da API viram mensagem clara', () => {
  assert.throws(() => linhasInmet({ message: 'Token inválido' }), /o INMET respondeu: Token inválido/);
  assert.throws(() => linhasInmet('texto'), /fora do formato/);
  assert.deepEqual(linhasInmet([]), []);
});

test('endereço: datas, código e token codificado', () => {
  const url = urlInmet('A771', Date.UTC(2026, 10, 25, 15), Date.UTC(2026, 11, 25, 15), 'abc/def', 'https://x.test/token/estacao/');
  assert.equal(url, 'https://x.test/token/estacao/2026-11-25/2026-12-25/A771/abc%2Fdef');
  assert.throws(() => urlInmet('a771', 0, 0, 't'), /código de estação inválido/);
  assert.throws(() => urlInmet('A771/../x', 0, 0, 't'), /código de estação inválido/);
});

test('estações perto: a de Interlagos é a mais perto de São Bernardo', () => {
  const dist = (e) => Math.hypot(e.lat + 23.69, (e.lon + 46.56) * Math.cos(23.69 * Math.PI / 180));
  const perto = [...ESTACOES_PERTO].sort((a, b) => dist(a) - dist(b));
  assert.equal(perto[0].codigo, 'A771');
  assert.ok(ESTACOES_PERTO.every((e) => /^[A-Z][0-9]{3}$/.test(e.codigo)));
});
