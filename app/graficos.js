// Home Analysis — gráficos em SVG, sem biblioteca.
// Dado fictício sempre aparece diferente: linha tracejada, barras
// listradas e a marca d'água "DADOS FICTÍCIOS" no fundo.

import { rotuloFonte, dicaFonte } from './fontes.js';

const NS = 'http://www.w3.org/2000/svg';
const HORA = 3600000;
const DIA = 24 * HORA;
let contador = 0;

export const CORES = {
  solo: '#2F7D52', luz: '#D9A21B', temp: '#C2532B', umid: '#3B7DD8', press: '#5B3E96',
  modelo: '#1C1A20', limiar: '#C2532B', ficticio: '#B7791F', grade: '#EDE5DB', texto: '#6B6570',
  tempo: '#1F7A8C', previsao: '#8CC3D3',
};

// "34%" (sem espaço, como no resto do app) e "24,6 °C" (com espaço).
export function comUnidade(texto, unidade) {
  if (!unidade) return texto;
  return unidade === '%' ? `${texto}%` : `${texto} ${unidade}`;
}

// Contorno da cor do cartão atrás do texto: o rótulo continua legível quando cruza uma linha.
const HALO = { stroke: '#FFFFFF', 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke' };

const formatadores = new Map();
export function fmt(valor, decimais = 0) {
  if (!Number.isFinite(valor)) return '–';
  if (!formatadores.has(decimais)) {
    formatadores.set(decimais, new Intl.NumberFormat('pt-BR', { minimumFractionDigits: decimais, maximumFractionDigits: decimais }));
  }
  return formatadores.get(decimais).format(valor);
}

const fmtData = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const fmtDataHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtHoraCurta = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

function svg(tag, attrs = {}, ...filhos) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  for (const f of filhos.flat(Infinity)) if (f !== null && f !== undefined && f !== false) e.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return e;
}

function html(tag, attrs = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else e.setAttribute(k, v);
  }
  for (const f of filhos.flat(Infinity)) if (f !== null && f !== undefined && f !== false) e.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return e;
}

// Marcas "bonitas" no eixo (1, 2, 2,5, 5 × 10ⁿ).
function marcas(min, max, alvo = 4) {
  if (!(max > min)) { max = min + 1; min -= 1; }
  const bruto = (max - min) / alvo;
  const p = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= bruto) || 10 * p;
  const ini = Math.floor(min / passo) * passo;
  const fim = Math.ceil(max / passo) * passo;
  const lista = [];
  for (let v = ini; v <= fim + passo / 2; v += passo) lista.push(Math.round(v / passo) * passo);
  return { lista, min: ini, max: fim, passo };
}

// Meia-noite de Brasília (o Brasil não tem horário de verão desde 2019).
const meiaNoiteLocal = (t) => Math.floor((t - 3 * HORA) / DIA) * DIA + 3 * HORA;

function marcasX(xmin, xmax, modo) {
  const span = xmax - xmin;
  const lista = [];
  if (modo === 'hora_do_dia') {                 // um dia médio: t = hora × 1 h
    for (let h = 0; h <= 24; h += 3) if (h * HORA >= xmin && h * HORA <= xmax) lista.push({ t: h * HORA, rotulo: `${h}h` });
    return lista;
  }
  if (modo === 'numero') {                      // eixo de números (gráfico de dispersão)
    const mk = marcas(xmin, xmax, 5);
    for (const v of mk.lista) if (v >= xmin - 1e-9 && v <= xmax + 1e-9) lista.push({ t: v, rotulo: fmt(v, Number.isInteger(mk.passo) ? 0 : 1) });
    return lista;
  }
  if (modo === 'horas') {                       // eixo relativo (horas desde um início)
    const passoH = span / HORA <= 72 ? 12 : span / HORA <= 240 ? 24 : 48;
    for (let h = Math.ceil(xmin / HORA / passoH) * passoH; h * HORA <= xmax; h += passoH) {
      lista.push({ t: h * HORA, rotulo: h === 0 ? '0' : h % 24 === 0 ? `${h / 24} d` : `${h} h` });
    }
    return lista;
  }
  if (span <= 1.6 * DIA) {
    for (let t = meiaNoiteLocal(xmin); t <= xmax; t += 6 * HORA) {
      if (t >= xmin) lista.push({ t, rotulo: fmtHoraCurta.format(t).replace(':00', 'h') });
    }
    return lista;
  }
  const passoD = span <= 9 * DIA ? 1 : span <= 20 * DIA ? 3 : 7;
  for (let t = meiaNoiteLocal(xmin) + DIA; t <= xmax; t += passoD * DIA) lista.push({ t, rotulo: fmtData.format(t) });
  return lista;
}

// Quebra a linha onde falta dado (intervalo maior que 2,5× o normal).
function trechos(pontos) {
  if (pontos.length < 2) return [pontos];
  const passos = pontos.slice(1).map((p, i) => p[0] - pontos[i][0]).sort((a, b) => a - b);
  const normal = passos[Math.floor(passos.length / 2)] || 1;
  const saida = [[pontos[0]]];
  for (let i = 1; i < pontos.length; i++) {
    if (pontos[i][0] - pontos[i - 1][0] > 2.5 * normal) saida.push([]);
    saida[saida.length - 1].push(pontos[i]);
  }
  return saida;
}

function marcaDagua(W, H) {
  return svg('text', {
    x: W / 2, y: H / 2, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
    transform: `rotate(-14 ${W / 2} ${H / 2})`, fill: CORES.ficticio, 'fill-opacity': '0.13',
    'font-size': '25', 'font-weight': '700', 'letter-spacing': '2', 'font-family': 'Sora, Inter, sans-serif',
    'pointer-events': 'none',
  }, 'DADOS FICTÍCIOS');
}

// De onde vem: nosso sensor, nosso modelo ou fonte externa (ver fontes.js).
export function chipFonte(fonte, { pequeno = false } = {}) {
  const fic = fonte.tipo !== 'externo' && fonte.origem === 'simulado';
  return html('span', { class: `fonte fonte-${fonte.tipo}${fic ? ' ficticio' : ''}${pequeno ? ' pequeno' : ''}`, title: dicaFonte(fonte) },
    html('span', { class: 'fonte-ponto', 'aria-hidden': 'true' }), rotuloFonte(fonte));
}

export function chipOrigem(origem, { pequeno = false } = {}) {
  const r = origem === 'real';
  return html('span', { class: `origem ${r ? 'origem-real' : 'origem-ficticio'}${pequeno ? ' pequeno' : ''}`, title: r ? 'Dado medido por sensor de verdade' : 'Dado inventado pelo simulador' },
    r ? 'real' : 'fictício');
}

function legenda(itens) {
  return html('div', { class: 'grafico-legenda' }, itens.map((it) => html('span', { class: 'item' },
    html('span', { class: `amostra${it.tracejada ? ' tracejada' : ''}${it.faixa ? ' faixa' : ''}${it.ponto ? ' ponto' : ''}${it.barra ? ' barra' : ''}${it.listrada ? ' listrada' : ''}`, style: `--cor:${it.cor}` }),
    it.nome,
    it.fonte ? chipFonte(it.fonte, { pequeno: true }) : it.origem ? chipOrigem(it.origem, { pequeno: true }) : null)));
}

// Em tela cheia, 1 unidade do desenho ≈ 1 px: o texto fica do mesmo tamanho e o
// gráfico ocupa a tela. Girando o celular, ele é redesenhado na horizontal.
function medidasCheio() {
  const largura = Math.max(300, Math.min(1100, window.innerWidth - 48));
  const altura = Math.max(220, Math.min(window.innerHeight - 170, largura * 1.3));
  return { largura: Math.round(largura), altura: Math.round(altura) };
}

function abrirCheio(titulo, desenhar) {
  let atual = desenhar(medidasCheio());
  let espera = 0;
  const redesenhar = () => {
    clearTimeout(espera);
    espera = setTimeout(() => { const novo = desenhar(medidasCheio()); atual.replaceWith(novo); atual = novo; }, 150);
  };
  const fechar = () => {
    fundo.remove(); clearTimeout(espera);
    document.removeEventListener('keydown', tecla); window.removeEventListener('resize', redesenhar);
    document.body.style.overflow = '';
  };
  const tecla = (e) => { if (e.key === 'Escape') fechar(); };
  const fundo = html('div', { class: 'grafico-cheio', role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo },
    html('div', { class: 'grafico-cheio-topo' },
      html('h2', {}, titulo),
      html('button', { type: 'button', class: 'botao-icone claro', 'aria-label': 'Fechar', onclick: fechar }, '✕')),
    atual);
  document.addEventListener('keydown', tecla);
  window.addEventListener('resize', redesenhar);
  document.body.style.overflow = 'hidden';
  document.body.append(fundo);
}

// ---------------------------------------------------------------------------
// Gráfico de linhas
// ---------------------------------------------------------------------------
// series: [{ nome, pontos: [[tMs, y], ...], cor, origem: 'simulado'|'real',
//            tipo: 'linha'|'pontos', area: bool, unidade, decimais }]
// faixas: [{ pontos: [[tMs, yBaixo, yAlto], ...], cor, nome }]
// linhasH: [{ y, rotulo, cor }] · marcasV: [{ t, rotulo, cor }]
export function grafico(opcoes) {
  const {
    titulo = 'Gráfico', series = [], faixas = [], linhasH = [], marcasV = [], altura = 190, largura = 340,
    yMin, yMax, xMin, xMax, unidade = '', decimais = 0, eixoX = 'data', expandir = true, mostrarLegenda = true,
  } = opcoes;
  const id = ++contador;
  const W = largura, H = altura;
  const m = { e: 38, d: 10, c: unidade ? 26 : 14, b: 22 };
  const pw = W - m.e - m.d, ph = H - m.c - m.b;

  const todosX = [];
  const todosY = [];
  for (const s of series) for (const [t, y] of s.pontos) { if (Number.isFinite(y)) { todosX.push(t); todosY.push(y); } }
  for (const f of faixas) for (const [t, a, b] of f.pontos) { todosX.push(t); if (Number.isFinite(a)) todosY.push(a); if (Number.isFinite(b)) todosY.push(b); }
  for (const l of linhasH) todosY.push(l.y);
  const vazio = !todosX.length;
  const x0 = xMin ?? (vazio ? 0 : Math.min(...todosX));
  const x1 = xMax ?? (vazio ? 1 : Math.max(...todosX));
  let ymin = yMin ?? (todosY.length ? Math.min(...todosY) : 0);
  let ymax = yMax ?? (todosY.length ? Math.max(...todosY) : 1);
  if (yMin === undefined || yMax === undefined) {
    const folga = (ymax - ymin) * 0.06 || 1;
    if (yMin === undefined) ymin -= folga;
    if (yMax === undefined) ymax += folga;
  }
  const mk = marcas(ymin, ymax, 4);
  if (yMin === undefined) ymin = mk.min;
  if (yMax === undefined) ymax = mk.max;
  const X = (t) => m.e + ((t - x0) / Math.max(x1 - x0, 1)) * pw;
  const Y = (y) => m.c + (1 - (y - ymin) / Math.max(ymax - ymin, 1e-9)) * ph;
  const ficticio = series.some((s) => s.origem === 'simulado' && s.pontos.length);

  const raiz = svg('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'grafico-svg', role: 'img', 'aria-label': opcoes.resumo || titulo,
    preserveAspectRatio: 'xMidYMid meet',
  });
  raiz.append(svg('defs', {}, svg('clipPath', { id: `area-${id}` }, svg('rect', { x: m.e, y: m.c - 2, width: pw, height: ph + 4 }))));

  // grade e eixos
  const grade = svg('g', { class: 'grade' });
  for (const v of mk.lista) {
    if (v < ymin - 1e-9 || v > ymax + 1e-9) continue;
    grade.append(svg('line', { x1: m.e, x2: W - m.d, y1: Y(v), y2: Y(v), stroke: CORES.grade, 'stroke-width': 1 }));
    grade.append(svg('text', { x: m.e - 6, y: Y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle', 'font-size': 10, fill: CORES.texto }, fmt(v, Number.isInteger(mk.passo) ? 0 : 1)));
  }
  for (const xm of marcasX(x0, x1, eixoX)) {
    grade.append(svg('line', { x1: X(xm.t), x2: X(xm.t), y1: m.c, y2: H - m.b, stroke: CORES.grade, 'stroke-width': 1 }));
    grade.append(svg('text', { x: X(xm.t), y: H - 6, 'text-anchor': 'middle', 'font-size': 10, fill: CORES.texto }, xm.rotulo));
  }
  if (unidade) grade.append(svg('text', { x: 4, y: 11, 'font-size': 10, 'font-weight': 600, fill: CORES.texto }, unidade));
  raiz.append(grade);
  if (ficticio) raiz.append(marcaDagua(W, H));
  if (vazio) raiz.append(svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', 'font-size': 12, fill: CORES.texto }, 'Sem dados neste período'));

  const plot = svg('g', { 'clip-path': `url(#area-${id})` });
  for (const f of faixas) {
    for (const tr of trechos(f.pontos)) {
      if (tr.length < 2) continue;
      const cima = tr.map(([t, , b]) => `${X(t).toFixed(1)},${Y(b).toFixed(1)}`);
      const baixo = tr.slice().reverse().map(([t, a]) => `${X(t).toFixed(1)},${Y(a).toFixed(1)}`);
      plot.append(svg('polygon', { points: [...cima, ...baixo].join(' '), fill: f.cor, 'fill-opacity': f.opacidade ?? 0.16, stroke: 'none' }));
    }
  }
  for (const l of linhasH) {
    plot.append(svg('line', { x1: m.e, x2: W - m.d, y1: Y(l.y), y2: Y(l.y), stroke: l.cor || CORES.limiar, 'stroke-width': 1.4, 'stroke-dasharray': '6 4' }));
  }
  for (const s of series) {
    const cor = s.cor || CORES.solo;
    const pts = s.pontos.filter(([, y]) => Number.isFinite(y));
    if (s.tipo === 'pontos') {
      const g = svg('g', { fill: cor, 'fill-opacity': s.origem === 'simulado' ? 0.55 : 0.8 });
      for (const [t, y] of pts) g.append(svg('circle', { cx: X(t).toFixed(1), cy: Y(y).toFixed(1), r: s.raio || 1.7 }));
      plot.append(g);
      continue;
    }
    for (const tr of trechos(pts)) {
      if (!tr.length) continue;
      const d = tr.map(([t, y], i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(y).toFixed(1)}`).join('');
      if (s.area && tr.length > 1) {
        plot.append(svg('path', { d: `${d}L${X(tr[tr.length - 1][0]).toFixed(1)} ${Y(ymin)}L${X(tr[0][0]).toFixed(1)} ${Y(ymin)}Z`, fill: cor, 'fill-opacity': 0.1 }));
      }
      plot.append(svg('path', {
        d, fill: 'none', stroke: cor, 'stroke-width': s.espessura || 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        'stroke-dasharray': s.origem === 'simulado' ? '5 3' : (s.tracejada ? '3 3' : null),
      }));
    }
  }
  raiz.append(plot);
  for (const l of linhasH) {
    if (l.rotulo) raiz.append(svg('text', { ...HALO, x: W - m.d - 2, y: Y(l.y) - 4, 'text-anchor': 'end', 'font-size': 10, 'font-weight': 600, fill: l.cor || CORES.limiar }, l.rotulo));
  }
  for (const v of marcasV) {
    if (v.t < x0 || v.t > x1) continue;
    raiz.append(svg('line', { x1: X(v.t), x2: X(v.t), y1: m.c, y2: H - m.b, stroke: v.cor || CORES.umid, 'stroke-width': 1.2, 'stroke-dasharray': '2 3' }));
    if (v.rotulo) raiz.append(svg('text', { ...HALO, x: X(v.t) + 3, y: m.c + 9, 'font-size': 9, 'font-weight': 600, fill: v.cor || CORES.umid }, v.rotulo));
  }

  // toque / mouse: linha-guia e valores do ponto mais próximo
  const principal = series.find((s) => s.tipo !== 'pontos' && s.pontos.length) || series.find((s) => s.pontos.length);
  if (principal) {
    const guia = svg('g', { visibility: 'hidden', 'pointer-events': 'none' });
    const linha = svg('line', { y1: m.c, y2: H - m.b, stroke: '#1C1A20', 'stroke-width': 1, 'stroke-opacity': 0.4 });
    const caixa = svg('rect', { rx: 6, fill: '#1C1A20', 'fill-opacity': 0.92 });
    const textos = svg('text', { 'font-size': 10.5, fill: '#fff' });
    const bolinhas = svg('g', {});
    guia.append(linha, bolinhas, caixa, textos);
    raiz.append(guia);
    const alvo = svg('rect', { x: m.e, y: m.c, width: pw, height: ph, fill: 'transparent', style: 'cursor:crosshair' });
    raiz.append(alvo);
    const perto = (lista, t) => {
      let lo = 0, hi = lista.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (lista[mid][0] < t) lo = mid; else hi = mid; }
      return Math.abs(lista[lo][0] - t) <= Math.abs(lista[hi][0] - t) ? lista[lo] : lista[hi];
    };
    const mostrar = (ev) => {
      const r = raiz.getBoundingClientRect();
      const t = x0 + ((((ev.clientX - r.left) / r.width) * W - m.e) / pw) * (x1 - x0);
      const p0 = perto(principal.pontos, t);
      const tx = X(p0[0]);
      linha.setAttribute('x1', tx); linha.setAttribute('x2', tx);
      bolinhas.replaceChildren();
      const linhas = [eixoX === 'numero' ? comUnidade(fmt(p0[0], opcoes.decimaisX ?? 1), opcoes.unidadeX || '')
        : eixoX === 'horas' ? `${fmt(p0[0] / HORA, 0)} h depois` : eixoX === 'hora_do_dia' ? `${fmt(p0[0] / HORA, 0)}h` : fmtDataHora.format(p0[0])];
      for (const s of series) {
        if (!s.pontos.length || s.semDica) continue;
        const p = perto(s.pontos, p0[0]);
        if (eixoX !== 'numero' && Math.abs(p[0] - p0[0]) > 3 * HORA) continue;
        if (eixoX === 'numero' && Math.abs(p[0] - p0[0]) > (x1 - x0) / 20) continue;
        bolinhas.append(svg('circle', { cx: X(p[0]), cy: Y(p[1]), r: 3.5, fill: s.cor || CORES.solo, stroke: '#fff', 'stroke-width': 1.5 }));
        linhas.push(`${s.nome}: ${comUnidade(fmt(p[1], s.decimais ?? decimais), s.unidade ?? unidade)}${s.origem === 'simulado' ? ' (fictício)' : ''}`);
      }
      textos.replaceChildren(...linhas.map((l, i) => svg('tspan', { x: 0, dy: i ? 13 : 0, 'font-weight': i ? 400 : 700 }, l)));
      const largTexto = Math.max(...linhas.map((l) => l.length)) * 5.6 + 14;
      const alturaCaixa = linhas.length * 13 + 8;
      const cx = tx + 10 + largTexto > W - m.d ? tx - 10 - largTexto : tx + 10;
      caixa.setAttribute('x', cx); caixa.setAttribute('y', m.c); caixa.setAttribute('width', largTexto); caixa.setAttribute('height', alturaCaixa);
      textos.setAttribute('transform', `translate(${cx + 7} ${m.c + 14})`);
      for (const ts of textos.childNodes) ts.setAttribute('x', 0);
      guia.setAttribute('visibility', 'visible');
    };
    const esconder = () => guia.setAttribute('visibility', 'hidden');
    alvo.addEventListener('pointerdown', (ev) => { mostrar(ev); });
    alvo.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || ev.buttons) mostrar(ev); });
    alvo.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') esconder(); });
  }

  const caixaGrafico = html('div', { class: 'grafico' });
  if (expandir) {
    caixaGrafico.append(html('button', {
      type: 'button', class: 'grafico-expandir', 'aria-label': `Expandir: ${titulo}`,
      onclick: () => abrirCheio(titulo, (med) => grafico({ ...opcoes, ...med, expandir: false })),
    }, '⤢'));
  }
  caixaGrafico.append(raiz);
  if (mostrarLegenda) {
    const itens = [
      ...series.filter((s) => s.nome && s.pontos.length).map((s) => ({ nome: s.nome, cor: s.cor, tracejada: s.origem === 'simulado' || s.tracejada, ponto: s.tipo === 'pontos', origem: s.origem, fonte: s.fonte })),
      ...faixas.filter((f) => f.nome).map((f) => ({ nome: f.nome, cor: f.cor, faixa: true })),
      ...linhasH.filter((l) => l.legenda).map((l) => ({ nome: l.legenda, cor: l.cor || CORES.limiar, tracejada: true })),
    ];
    if (itens.length) caixaGrafico.append(legenda(itens));
  }
  return caixaGrafico;
}

// ---------------------------------------------------------------------------
// Gráfico de barras (luz por dia, secagem por hora)
// ---------------------------------------------------------------------------
// itens: [{ rotulo, valor, origem, incompleto, dica }]
// faixa: { de, ate, cor, rotulo } (por exemplo, a luz ideal)
export function barras(opcoes) {
  const {
    titulo = 'Gráfico', itens = [], faixa = null, linhasH = [], altura = 170, largura = 340, cor = CORES.luz,
    unidade = '', decimais = 0, valoresNoTopo = true, yMin, expandir = true, rotuloCada = 1,
    divisao = null,          // { antesDe: índice, rotulo } — linha tracejada entre duas barras (ex.: "hoje")
    itensLegenda = null,     // [{ nome, cor, origem, faixa: true }]
  } = opcoes;
  const id = ++contador;
  const W = largura, H = altura;
  const m = { e: 34, d: 8, c: unidade ? 26 : 14, b: 20 };
  const pw = W - m.e - m.d, ph = H - m.c - m.b;
  const valores = itens.map((i) => i.valor).filter(Number.isFinite);
  const extremos = [...valores, ...(faixa ? [faixa.de, faixa.ate] : []), ...linhasH.map((l) => l.y), 0];
  const mk = marcas(yMin ?? Math.min(...extremos), Math.max(...extremos) * 1.08, 4);
  const ymin = yMin ?? Math.min(0, mk.min), ymax = mk.max;
  const Y = (y) => m.c + (1 - (y - ymin) / Math.max(ymax - ymin, 1e-9)) * ph;
  const larg = pw / Math.max(itens.length, 1);
  const ficticio = itens.some((i) => i.origem === 'simulado');

  const raiz = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafico-svg', role: 'img', 'aria-label': opcoes.resumo || titulo });
  raiz.append(svg('defs', {}, svg('pattern', { id: `listras-${id}`, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
    svg('rect', { width: 6, height: 6, fill: cor, 'fill-opacity': 0.55 }),
    svg('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: '#fff', 'stroke-width': 2.2, 'stroke-opacity': 0.75 }))));
  for (const v of mk.lista) {
    if (v < ymin - 1e-9 || v > ymax + 1e-9) continue;
    raiz.append(svg('line', { x1: m.e, x2: W - m.d, y1: Y(v), y2: Y(v), stroke: CORES.grade }));
    raiz.append(svg('text', { x: m.e - 6, y: Y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle', 'font-size': 10, fill: CORES.texto }, fmt(v, mk.passo < 1 ? 1 : 0)));
  }
  if (unidade) raiz.append(svg('text', { x: 4, y: 11, 'font-size': 10, 'font-weight': 600, fill: CORES.texto }, unidade));
  if (faixa) {
    raiz.append(svg('rect', { x: m.e, width: pw, y: Y(faixa.ate), height: Math.max(0, Y(faixa.de) - Y(faixa.ate)), fill: faixa.cor || CORES.solo, 'fill-opacity': 0.1 }));
    if (faixa.rotulo) raiz.append(svg('text', { ...HALO, x: W - m.d - 2, y: Y(faixa.ate) + 11, 'text-anchor': 'end', 'font-size': 10, 'font-weight': 600, fill: faixa.cor || CORES.solo }, faixa.rotulo));
  }
  if (ficticio) raiz.append(marcaDagua(W, H));
  itens.forEach((it, i) => {
    const x = m.e + i * larg + larg * 0.14, w = larg * 0.72;
    if (Number.isFinite(it.valor)) {
      const y0 = Y(Math.max(0, ymin)), y1 = Y(it.valor);
      const r = svg('rect', {
        x: x.toFixed(1), y: Math.min(y0, y1).toFixed(1), width: w.toFixed(1), height: Math.abs(y0 - y1).toFixed(1), rx: Math.min(3, w / 3),
        fill: it.origem === 'simulado' ? `url(#listras-${id})` : (it.cor || cor), 'fill-opacity': it.incompleto ? 0.45 : 1,
        stroke: it.origem === 'simulado' ? cor : 'none', 'stroke-width': it.origem === 'simulado' ? 1 : 0,
      });
      r.append(svg('title', {}, it.dica || `${it.rotulo}: ${comUnidade(fmt(it.valor, decimais), unidade)}${it.origem === 'simulado' ? ' (fictício)' : ''}`));
      raiz.append(r);
      if (valoresNoTopo && itens.length <= 16) {
        raiz.append(svg('text', { ...HALO, x: x + w / 2, y: Math.min(y0, y1) - 3, 'text-anchor': 'middle', 'font-size': 9, fill: '#1C1A20' }, fmt(it.valor, decimais) + (it.incompleto ? '*' : '')));
      }
    }
    if (i % rotuloCada === 0) raiz.append(svg('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle', 'font-size': 9.5, fill: CORES.texto }, it.rotulo));
  });
  for (const l of linhasH) {
    raiz.append(svg('line', { x1: m.e, x2: W - m.d, y1: Y(l.y), y2: Y(l.y), stroke: l.cor || CORES.limiar, 'stroke-dasharray': '6 4', 'stroke-width': 1.3 }));
    if (l.rotulo) raiz.append(svg('text', { ...HALO, x: W - m.d - 2, y: Y(l.y) - 4, 'text-anchor': 'end', 'font-size': 10, 'font-weight': 600, fill: l.cor || CORES.limiar }, l.rotulo));
  }
  if (divisao && divisao.antesDe > 0 && divisao.antesDe < itens.length) {
    const xd = m.e + divisao.antesDe * larg;
    raiz.append(svg('line', { x1: xd, x2: xd, y1: m.c - 6, y2: H - m.b, stroke: '#1C1A20', 'stroke-dasharray': '3 3', 'stroke-width': 1 }));
    if (divisao.rotulo) raiz.append(svg('text', { ...HALO, x: xd + 3, y: m.c - 8, 'font-size': 10, 'font-weight': 600, fill: '#1C1A20' }, divisao.rotulo));
  }
  const caixaGrafico = html('div', { class: 'grafico' });
  if (expandir) {
    caixaGrafico.append(html('button', {
      type: 'button', class: 'grafico-expandir', 'aria-label': `Expandir: ${titulo}`,
      onclick: () => abrirCheio(titulo, (med) => barras({ ...opcoes, ...med, altura: Math.min(med.altura, 420), expandir: false })),
    }, '⤢'));
  }
  caixaGrafico.append(raiz);
  if (itensLegenda) caixaGrafico.append(legenda(itensLegenda));
  return caixaGrafico;
}
