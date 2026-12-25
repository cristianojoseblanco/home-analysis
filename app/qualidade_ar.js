// Home Analysis — o ar do quarto (contas da página de CO₂).
//
// O CO₂ de um cômodo fechado segue um balanço de massa:
//   dC/dt = G·10⁶/V + λ·(C_fora − C)
// Sem ninguém respirando lá dentro (G = 0), sobra só a troca com o ar de
// fora, e a diferença C − C_fora cai exponencialmente:
//   C(t) − C_fora = (C₀ − C_fora)·e^(−λt)
// Então ln(C − C_fora) contra o tempo é uma reta, e a inclinação é −λ: as
// trocas de ar por hora do quarto naquele momento (porta fechada ≈ 0,3 a 1;
// porta aberta ≈ 1,5 a 3; janela aberta ≈ 3 ou mais). É o mesmo método
// "do gás traçador" que engenheiros usam para medir ventilação, só que o gás
// é o CO₂ que a gente mesmo solta à noite.
// Sem dependências: roda no app e nos testes (Node).

const HORA = 3600000;

export const C_FORA = 425;    // ppm: ar de fora numa cidade grande

export const FAIXAS_CO2 = [
  { ate: 800, chave: 'otimo', nome: 'Ótimo', cor: '#1F7A4D', dica: 'Ar bem renovado.' },
  { ate: 1000, chave: 'bom', nome: 'Bom', cor: '#6BAF5B', dica: 'Dentro do recomendado para dormir e estudar.' },
  { ate: 1400, chave: 'abafado', nome: 'Abafado', cor: '#E2B33C', dica: 'Vale abrir a porta ou uma fresta da janela.' },
  { ate: 2000, chave: 'ruim', nome: 'Ruim', cor: '#E07B39', dica: 'Muito CO₂: dá sono, dor de cabeça e piora o sono. Areje.' },
  { ate: Infinity, chave: 'muito_alto', nome: 'Muito alto', cor: '#B8322F', dica: 'Areje agora: abra a janela por alguns minutos.' },
];

export function faixaCo2(ppm) {
  return FAIXAS_CO2.find((f) => ppm <= f.ate) || FAIXAS_CO2[FAIXAS_CO2.length - 1];
}

// Rótulo do λ para quem não é engenheiro.
export function comoEstava(lambda) {
  if (lambda < 1) return 'porta e janela fechadas';
  if (lambda < 3) return 'porta aberta';
  return 'janela aberta';
}

function ajusteLinear(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
    syy += (ys[i] - my) ** 2;
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  const a = my - b * mx;
  const ssr = xs.reduce((s, x, i) => s + (ys[i] - (a + b * x)) ** 2, 0);
  return { a, b, r2: syy > 0 ? 1 - ssr / syy : 1 };
}

// Acha as quedas de CO₂ (gente saiu ou porta/janela abriu) e mede λ em cada uma.
// serie: [{ t (ms), y (ppm) }] em ordem. Aceita uma subida pequena no meio (ruído).
// Devolve [{ inicio, fim, lambda (1/h), r2, n, c0, c1 }] da mais nova para a mais velha.
export function decaimentos(serie, { cFora = C_FORA, minPontos = 4, minQueda = 150, folga = 15, maxPasso = 20 * 60000 } = {}) {
  const pts = (serie || []).filter((p) => Number.isFinite(p.y)).sort((a, b) => a.t - b.t);
  const achados = [];
  let i = 0;
  while (i < pts.length - 1) {
    // começa num pico local, bem acima do ar de fora
    if (!(pts[i].y - cFora > 150 && pts[i + 1].y < pts[i].y)) { i++; continue; }
    let j = i + 1;
    let menor = pts[i + 1].y;
    while (j + 1 < pts.length && pts[j + 1].t - pts[j].t <= maxPasso && pts[j + 1].y <= menor + folga && pts[j + 1].y - cFora > 40) {
      j++;
      menor = Math.min(menor, pts[j].y);
    }
    const trecho = pts.slice(i, j + 1);
    if (trecho.length >= minPontos && trecho[0].y - trecho[trecho.length - 1].y >= minQueda) {
      const xs = trecho.map((p) => (p.t - trecho[0].t) / HORA);
      const ys = trecho.map((p) => Math.log(Math.max(1, p.y - cFora)));
      const aj = ajusteLinear(xs, ys);
      const lambda = -aj.b;
      if (aj.r2 >= 0.9 && lambda > 0.05 && lambda < 30) {
        achados.push({ inicio: trecho[0].t, fim: trecho[trecho.length - 1].t, lambda, r2: aj.r2, n: trecho.length,
                       c0: trecho[0].y, c1: trecho[trecho.length - 1].y });
      }
    }
    i = Math.max(j, i + 1);
  }
  return achados.reverse();
}

// Uma noite = das 20h às 10h de Brasília. Devolve o resumo de cada noite da série.
const noiteDe = (t) => new Date(t - 3 * HORA - 10 * HORA).toISOString().slice(0, 10);   // a noite "de 24/12" vai até 10h do dia 25
const horaLocal = (t) => new Date(t - 3 * HORA).getUTCHours();

export function noites(serie, { passoMin = 5 } = {}) {
  const grupos = new Map();
  for (const p of serie || []) {
    if (!Number.isFinite(p.y)) continue;
    const h = horaLocal(p.t);
    if (h >= 10 && h < 20) continue;
    const k = noiteDe(p.t);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(p);
  }
  return [...grupos.entries()].map(([noite, ps]) => {
    const pico = ps.reduce((a, b) => (b.y > a.y ? b : a));
    const passo = passoMin / 60;
    return {
      noite, leituras: ps.length,
      media: ps.reduce((s, p) => s + p.y, 0) / ps.length,
      maximo: pico.y, hora_pico: pico.t,
      horas_acima_1000: ps.filter((p) => p.y > 1000).length * passo,
      horas_acima_1400: ps.filter((p) => p.y > 1400).length * passo,
    };
  }).sort((a, b) => (a.noite < b.noite ? 1 : -1));
}
