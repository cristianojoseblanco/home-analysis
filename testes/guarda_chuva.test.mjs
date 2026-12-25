// Lembrete de guarda-chuva (app/guarda_chuva.js, o mesmo da função de avisos).
//   node --test testes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chuvaDoOpenMeteo, decidirGuardaChuva, decidirChuvaChegando, horaChuvosa, diaLocal, horaLocal, urlChuva, REGRA, REGRA_CHUVA } from '../app/guarda_chuva.js';
import { converter } from '../app/previsao.js';

const H = 3600e3;
const MEIA_NOITE = Date.UTC(2026, 11, 25, 3);   // 25/12 00:00 em Brasília

// Resposta do Open-Meteo (em UTC, valores da hora anterior) com chuva nas horas pedidas.
function openMeteo(chuva, { dias = 2 } = {}) {
  const time = [], prob = [], mm = [], temp = [], ur = [], ghi = [];
  for (let k = 0; k <= dias * 24; k++) {
    const t = MEIA_NOITE + k * H;
    time.push(t / 1000);
    const hl = ((k - 1) % 24 + 24) % 24;          // a hora (local) a que o valor se refere
    const c = chuva(hl, Math.floor((k - 1) / 24));
    prob.push(c.prob);
    mm.push(c.mm);
    temp.push(22); ur.push(70); ghi.push(0);
  }
  return { elevation: 760, hourly: { time, precipitation_probability: prob, precipitation: mm, temperature_2m: temp, relative_humidity_2m: ur, shortwave_radiation: ghi } };
}

test('o app e a função de avisos usam exatamente o mesmo arquivo', () => {
  const app = readFileSync(new URL('../app/guarda_chuva.js', import.meta.url), 'utf8');
  const funcao = readFileSync(new URL('../supabase/functions/notificar/guarda_chuva.js', import.meta.url), 'utf8');
  assert.equal(funcao, app, 'copie app/guarda_chuva.js para supabase/functions/notificar/');
});

test('hora e dia em Brasília; valor do Open-Meteo vale para a hora anterior', () => {
  assert.equal(diaLocal(MEIA_NOITE), '2026-12-25');
  assert.equal(diaLocal(MEIA_NOITE - 1), '2026-12-24');
  assert.equal(horaLocal(MEIA_NOITE + 15 * H), 15);
  const s = chuvaDoOpenMeteo({ hourly: { time: [(MEIA_NOITE + 16 * H) / 1000], precipitation_probability: [80], precipitation: [2] } });
  assert.deepEqual(s, [{ t: MEIA_NOITE + 15 * H, prob: 80, mm: 2, codigo: null }]);
  assert.match(urlChuva(-23.694, -46.561), /latitude=-23\.69&longitude=-46\.56&hourly=precipitation_probability%2Cprecipitation%2Cweather_code/);
  assert.deepEqual(chuvaDoOpenMeteo(null), []);
});

test('leve: chance alta à tarde, com o período e os milímetros', () => {
  const j = openMeteo((h) => (h >= 15 && h < 18 ? { prob: 70, mm: 1.2 } : { prob: 5, mm: 0 }));
  const d = decidirGuardaChuva(chuvaDoOpenMeteo(j), { dia: '2026-12-25' });
  assert.equal(d.nivel, 'leve');
  assert.equal(d.titulo, 'Leve o guarda-chuva');
  assert.equal(d.corpo, 'Chance de chuva de até 70% hoje, mais entre 15h e 18h (cerca de 3,6 mm no dia).');
  assert.equal(d.inicioChuva, 15);
  assert.equal(d.fimChuva, 18);
});

test('leve só pelos milímetros; talvez; não; e uma hora só', () => {
  const pela = (f) => decidirGuardaChuva(chuvaDoOpenMeteo(openMeteo(f)), { dia: '2026-12-25' });
  assert.equal(pela((h) => ({ prob: 25, mm: h === 12 ? 1.5 : 0 })).nivel, 'leve');
  const talvez = pela((h) => ({ prob: h === 16 ? 40 : 10, mm: 0 }));
  assert.equal(talvez.nivel, 'talvez');
  assert.equal(talvez.corpo, 'Chance de chuva de até 40% hoje, mais perto das 16h.');
  const nao = pela(() => ({ prob: 10, mm: 0 }));
  assert.equal(nao.nivel, 'nao');
  assert.equal(nao.corpo, `Chance de chuva de no máximo 10% entre ${REGRA.inicio}h e ${REGRA.fim}h.`);
  // chuva de madrugada (fora das 7h–22h) não conta
  assert.equal(pela((h) => ({ prob: h < 6 ? 90 : 0, mm: h < 6 ? 5 : 0 })).nivel, 'nao');
});

test('sem as horas do dia: sem previsão (a função tenta de novo)', () => {
  const j = openMeteo(() => ({ prob: 50, mm: 1 }));
  assert.equal(decidirGuardaChuva(chuvaDoOpenMeteo(j), { dia: '2027-01-10' }).nivel, 'sem_previsao');
  assert.equal(decidirGuardaChuva([], { dia: '2026-12-25' }).nivel, 'sem_previsao');
});

test('o app (previsao.js) e a função chegam na mesma decisão', () => {
  const j = openMeteo((h, d) => (d === 0 && h >= 9 && h < 11 ? { prob: 55, mm: 0.4 } : { prob: 8, mm: 0 }));
  const pelaFuncao = decidirGuardaChuva(chuvaDoOpenMeteo(j), { dia: '2026-12-25' });
  const p = converter(j);
  const pelaApp = decidirGuardaChuva(p.t.map((t, i) => ({ t, prob: p.prob[i], mm: p.mm[i] })), { dia: '2026-12-25' });
  assert.equal(pelaApp.nivel, 'leve');
  assert.deepEqual({ ...pelaApp, horas: pelaApp.horas.length }, { ...pelaFuncao, horas: pelaFuncao.horas.length });
});

// ---------------------------------------------------------------------------
// Chuva chegando
// ---------------------------------------------------------------------------
// Série já convertida (início de cada hora), das 0h de 25/12 em diante.
function serieHoras(f, horas = 36) {
  return Array.from({ length: horas }, (_, k) => ({ t: MEIA_NOITE + k * H, ...f(k % 24, k) }));
}
const MIN = 60e3;

test('hora chuvosa: chance e milímetros, chuva forte, trovoada', () => {
  assert.ok(horaChuvosa({ prob: 50, mm: 0.2 }));
  assert.ok(!horaChuvosa({ prob: 80, mm: 0.1 }), 'chance alta mas quase nada de chuva');
  assert.ok(!horaChuvosa({ prob: 45, mm: 0.5 }));
  assert.ok(horaChuvosa({ prob: 20, mm: 1.2 }), '1 mm ou mais conta sempre');
  assert.ok(horaChuvosa({ prob: 35, mm: 0, codigo: 95 }), 'trovoada com 30% ou mais');
  assert.ok(!horaChuvosa({ prob: 25, mm: 0, codigo: 95 }));
  assert.ok(!horaChuvosa({ prob: null, mm: null }));
});

test('chuva chegando: avisa até 1 hora antes, com a hora e a duração', () => {
  const s = serieHoras((h) => (h >= 15 && h < 17 ? { prob: 70, mm: 0.8, codigo: 61 } : { prob: 5, mm: 0, codigo: 2 }));
  const longe = decidirChuvaChegando(s, { agora: MEIA_NOITE + 13 * H + 30 * MIN });
  assert.equal(longe.vai, false, '13h30: a chuva das 15h ainda está longe');
  assert.equal(longe.motivo, 'seco');
  const d = decidirChuvaChegando(s, { agora: MEIA_NOITE + 14 * H + 10 * MIN });
  assert.equal(d.vai, true);
  assert.equal(d.motivo, 'em_breve');
  assert.equal(d.inicio, MEIA_NOITE + 15 * H);
  assert.equal(d.fim, MEIA_NOITE + 17 * H);
  assert.equal(d.titulo, 'Chuva chegando');
  assert.equal(d.corpo, 'A previsão indica chuva a partir das 15h, até umas 17h (chance de 70%, cerca de 1,6 mm). Se tem roupa no varal, é bom recolher. Previsão de modelo, hora a hora.');
  const ja = decidirChuvaChegando(s, { agora: MEIA_NOITE + 15 * H + 20 * MIN });
  assert.equal(ja.motivo, 'agora');
  assert.match(ja.corpo, /^Pode chover a qualquer momento, até umas 17h/);
  assert.equal(ja.proximas[0].hora, 15, 'a hora em curso entra nas próximas');
  assert.equal(ja.proximas[0].chuvosa, true);
});

test('chuva chegando: trovoada, uma hora só, madrugada e sem previsão', () => {
  const trov = decidirChuvaChegando(serieHoras((h) => (h === 18 ? { prob: 40, mm: 0.3, codigo: 95 } : { prob: 0, mm: 0, codigo: 1 })),
    { agora: MEIA_NOITE + 17 * H + 30 * MIN });
  assert.equal(trov.titulo, 'Trovoada chegando');
  assert.equal(trov.corpo, 'A previsão indica chuva a partir das 18h (chance de 40%). Se tem roupa no varal, é bom recolher. Previsão de modelo, hora a hora.');
  const noite = decidirChuvaChegando(serieHoras((h) => (h === 3 ? { prob: 90, mm: 3 } : { prob: 0, mm: 0 })), { agora: MEIA_NOITE + 2 * H + 30 * MIN });
  assert.equal(noite.vai, false);
  assert.equal(noite.motivo, 'noite', 'chuva às 3h da manhã não acorda ninguém');
  assert.equal(decidirChuvaChegando([], { agora: MEIA_NOITE }).motivo, 'sem_previsao');
  const velha = serieHoras(() => ({ prob: 90, mm: 3 }), 5);
  assert.equal(decidirChuvaChegando(velha, { agora: MEIA_NOITE + 30 * H }).motivo, 'sem_previsao', 'previsão antiga não serve');
  assert.equal(REGRA_CHUVA.antecedenciaMin, 60);
});

test('chuva chegando: junta no máximo 6 horas e para no buraco', () => {
  const s = serieHoras((h) => (h >= 10 && h !== 13 ? { prob: 80, mm: 2 } : { prob: 0, mm: 0 }));
  const d = decidirChuvaChegando(s, { agora: MEIA_NOITE + 9 * H + 30 * MIN });
  assert.equal(d.fim, MEIA_NOITE + 13 * H, 'para na hora seca das 13h');
  const longa = decidirChuvaChegando(serieHoras((h) => (h >= 8 ? { prob: 80, mm: 2 } : { prob: 0, mm: 0 })), { agora: MEIA_NOITE + 7 * H + 30 * MIN });
  assert.equal(longa.fim - longa.inicio, 6 * H);
});
