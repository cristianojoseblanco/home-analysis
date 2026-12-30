// Home Analysis — Estação do tempo e Lembrete de guarda-chuva.
// A estação usa os sensores de ar que já estão na placa das plantas
// (BME280: temperatura, umidade e pressão; BH1750: luz), faz as contas com
// eles (nosso modelo) e compara com fontes externas (Open-Meteo, ERA5 e
// INMET). Tem duas abas: Dia a dia, para todo mundo, e Ciência, com os
// dados, os modelos e as equações. O guarda-chuva usa só a previsão.

import { grafico, barras, chipFonte, fmt, comUnidade, CORES } from './graficos.js';
import { previsaoHoraria, CREDITO, descreverCodigo } from './previsao.js';
import { miniCard, cartao, explicacao, serie, haQuanto } from './plantas.js';
import { LUX_POR_WM2, vpd } from './ciencia.js';
import {
  pontoDeOrvalho, nivelDoMar, tendencia3h, zambretti, detectarFrentes, perfilMare, compararSeries, solPorHora, METROS_POR_HPA,
  pressaoSaturacao, umidadeAbsoluta, indiceDeCalor, sensacaoDeCalor, conforto, descreverLuz, proximaChuva, extremosDoDia, extremosPrevistos,
} from './atmosfera.js';
import { sensor, modelo, externo, juntarOrigens, SENSORES, MODELOS, EXTERNAS } from './fontes.js';
import { decidirGuardaChuva, decidirChuvaChegando, diaLocal, horaLocal, REGRA, REGRA_CHUVA } from './guarda_chuva.js';
import { cartaoOficiais } from './oficiais.js';

const HORA = 3600000;
const DIA = 24 * HORA;
const fmtDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const fmtSemana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit' });
const GRANDEZAS = ['temperatura', 'umidade_ar', 'pressao', 'luz'];
// "+1,2", "−0,4" e "0,0" (sem sinal quando arredonda para zero)
const sinal = (x, d = 1) => `${Number(Math.abs(x).toFixed(d)) === 0 ? '' : x > 0 ? '+' : '−'}${fmt(Math.abs(x), d)}`;

// ---------------------------------------------------------------------------
// Peças comuns
// ---------------------------------------------------------------------------
function heroi(ctx, img, titulo, subtitulo) {
  const { el } = ctx;
  return el('section', { class: 'hero-planta' },
    el('button', { type: 'button', class: 'botao-icone claro voltar', 'aria-label': 'Voltar', onclick: () => ctx.ir('#/inicio') }, ctx.icone('voltar', { tam: 20 })),
    ctx.img3d(img, 150, 'position:absolute;right:6px;bottom:-6px'),
    el('div', { style: 'position:relative;z-index:1;max-width:62%' },
      el('span', { class: 'mini' }, subtitulo),
      el('h1', { class: 'sora', style: 'font-size:26px;margin:2px 0 0' }, titulo)));
}

function tela(ctx, img, titulo, subtitulo, ...filhos) {
  return ctx.el('div', { class: 'tela sem-nav' }, heroi(ctx, img, titulo, subtitulo),
    ctx.el('div', { class: 'conteudo', style: 'margin-top:14px' }, ...filhos));
}

function linha(ctx, rotulo, valor) {
  return ctx.el('div', { class: 'linha-lista' }, ctx.el('span', {}, rotulo), ctx.el('strong', {}, valor));
}

function credito(ctx) {
  const { el } = ctx;
  return el('p', { class: 'mini', style: 'margin:0' }, 'Previsão: ',
    el('a', { href: CREDITO.url, target: '_blank', rel: 'noopener' }, CREDITO.nome), ` (${CREDITO.licenca}), dados reais para a localização da casa.`);
}

// Real com leitura nos últimos 7 dias vence o simulado (igual às plantas).
function escolher(sensores) {
  const por = {};
  const recente = (s) => s.ultima && Date.now() - new Date(s.ultima.medido_em).getTime() < 7 * DIA;
  const nota = (s) => (s.origem === 'real' && recente(s) ? 2 : 0) + (s.ultima ? 1 : 0);
  for (const s of sensores) {
    const a = por[s.grandeza];
    if (!a || nota(s) > nota(a) || (nota(s) === nota(a) && (s.ultima?.medido_em || '') > (a.ultima?.medido_em || ''))) por[s.grandeza] = s;
  }
  return por;
}

function faixaEstacao(ctx, escolhidos) {
  const { el } = ctx;
  const usados = Object.values(escolhidos).filter((s) => s.ultima);
  if (!usados.length) return null;
  const origens = new Set(usados.map((s) => s.origem));
  const placas = [...new Set(usados.map((s) => `${s.origem === 'simulado' ? 'placa simulada' : 'placa'} “${s.dispositivo}”`))].join(' e ');
  const ultima = usados.reduce((m, s) => (s.ultima.medido_em > m ? s.ultima.medido_em : m), '');
  const rodape = el('span', { class: 'mini-faixa' }, `Sensores da ${placas} · última leitura ${haQuanto(ultima)}. As fontes externas (Open-Meteo, ERA5, INMET) são sempre reais.`);
  if (origens.size > 1) {
    return el('section', { class: 'faixa-origem misto', role: 'note' }, el('strong', {}, 'Dados mistos: parte fictícia, parte real'),
      el('span', {}, 'Cada número e cada linha mostra de onde veio.'), rodape);
  }
  if (origens.has('simulado')) {
    return el('section', { class: 'faixa-origem ficticio', role: 'note' }, el('strong', {}, 'Dados fictícios na placa'),
      el('span', {}, 'Os números da placa vêm do simulador, não de um sensor. As contas são as mesmas que vão rodar com o sensor real.'), rodape);
  }
  return el('section', { class: 'faixa-origem real', role: 'note' }, el('strong', {}, 'Dados reais'),
    el('span', {}, 'Medidos pelos sensores de ar da placa.'), rodape);
}

const pontos = (lista) => lista.filter((p) => Number.isFinite(p.y)).map((p) => [p.t, p.y]);

// ---------------------------------------------------------------------------
// Tela: Estação do tempo — aba "Dia a dia" (para todo mundo) e aba "Ciência"
// (dados, modelos e equações). Em todo número fica claro de onde ele vem:
// nosso sensor, nosso modelo (conta feita aqui) ou fonte externa (fontes.js).
// ---------------------------------------------------------------------------
const CHAVE_ABA = 'ha.estacao.aba';

function abaAtual(ctx) {
  if (ctx.S.abaEstacao) return ctx.S.abaEstacao;
  try { return localStorage.getItem(CHAVE_ABA) === 'ciencia' ? 'ciencia' : 'dia'; } catch { return 'dia'; }
}

function trocarAba(ctx, aba) {
  ctx.S.abaEstacao = aba;
  try { localStorage.setItem(CHAVE_ABA, aba); } catch { /* sem armazenamento */ }
  ctx.render();
  window.scrollTo(0, 0);
}

function abasEstacao(ctx, aba) {
  const { el } = ctx;
  return el('div', { class: 'abas', role: 'tablist', 'aria-label': 'Modo da página' },
    [['dia', 'Dia a dia'], ['ciencia', 'Ciência']].map(([v, rotulo]) => el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(aba === v), class: aba === v ? 'ativa' : '', onclick: () => trocarAba(ctx, v),
    }, rotulo)));
}

// Cartão com as etiquetas de fonte logo abaixo do título.
function cartaoFonte(ctx, titulo, fontes, ...filhos) {
  const { el } = ctx;
  return el('section', { class: 'card' },
    el('div', { class: 'titulo-fonte' }, el('h2', { style: 'font-size:17px;margin:0' }, titulo),
      el('div', { class: 'chips-fonte' }, fontes.filter(Boolean).map((f) => chipFonte(f, { pequeno: true })))),
    ...filhos);
}

// Quadradinho com um número e a etiqueta da fonte embaixo.
function bloco(ctx, { titulo, valor, unidade, detalhe, fonte, cor }) {
  const { el } = ctx;
  return el('div', { class: `mini-card fonte-borda-${fonte.tipo}` },
    el('span', { class: 'mini' }, titulo),
    el('div', { class: 'mini-card-valor', style: cor ? `color:${cor}` : '' }, valor, unidade ? el('small', {}, unidade === '%' ? '%' : ` ${unidade}`) : null),
    detalhe ? el('span', { class: 'mini' }, detalhe) : null,
    el('div', { class: 'mini-card-pe' }, chipFonte(fonte, { pequeno: true })));
}

// Legenda das três fontes (recolhida no Dia a dia, aberta na Ciência).
function legendaFontes(ctx, origem, { aberta = false } = {}) {
  const { el } = ctx;
  const item = (f, texto) => el('div', { class: 'legenda-fonte' }, chipFonte(f, { pequeno: true }), el('span', {}, texto));
  return el('details', { class: 'card legenda-fontes', open: aberta },
    el('summary', {}, el('span', { class: 'legenda-chips' }, chipFonte(sensor(origem), { pequeno: true }), chipFonte(modelo(origem), { pequeno: true }),
      chipFonte(externo('Fonte externa'), { pequeno: true })), el('span', { class: 'mini' }, 'De onde vem cada número: toque para ver o que cada cor quer dizer')),
    item(sensor(origem), 'medido aqui, pela nossa placa.'),
    item(modelo(origem), 'calculado pelo app com os números do nosso sensor.'),
    item(externo('Open-Meteo, ERA5, INMET'), 'vem de fora da casa: previsão do tempo, reanálise ou estação oficial.'),
    origem === 'simulado' ? el('span', { class: 'mini' }, 'Enquanto a placa for simulada, o que é do sensor e do modelo aparece como fictício. As fontes externas são sempre reais.') : null);
}

const horaCurta = (t) => `${horaLocal(t)}h`;
const fmtHM = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

function indiceDaHora(prev, t) {
  for (let i = 0; i < prev.t.length; i++) if (prev.t[i] <= t && t < prev.t[i] + HORA) return i;
  return -1;
}

function iconeTempo(codigo, dia) {
  if (codigo === null || codigo === undefined) return dia ? 'parcial' : 'lua';
  if (codigo === 0) return dia ? 'sol' : 'lua';
  if (codigo <= 2) return dia ? 'parcial' : 'lua';
  if (codigo === 3) return 'nublado';
  if (codigo <= 48) return 'neblina';
  if (codigo >= 95) return 'raio';
  if ((codigo >= 51 && codigo <= 67) || (codigo >= 80 && codigo <= 82)) return 'nuvem';
  return 'nublado';
}

function quandoBuscou(prev) {
  if (!prev) return '';
  return `buscada às ${fmtHM.format(prev.buscadoEm)}${prev.velha ? ' (sem internet: a última que o app guardou)' : ''}`;
}

// Os números de agora, medidos e calculados.
function agoraDe(esc, prev) {
  const u = (g) => esc[g]?.ultima || null;
  const o = (g) => esc[g]?.origem || 'simulado';
  const t = u('temperatura')?.valor, ur = u('umidade_ar')?.valor, p = u('pressao')?.valor, l = u('luz')?.valor;
  const altitude = Number.isFinite(prev?.elevacao) ? prev.elevacao : 760;
  const usados = GRANDEZAS.map((g) => u(g)).filter(Boolean);
  return {
    t, ur, p, l, altitude, altitudeExterna: Number.isFinite(prev?.elevacao),
    orvalho: pontoDeOrvalho(t, ur), pMar: nivelDoMar(p, altitude, t), hi: indiceDeCalor(t, ur), ua: umidadeAbsoluta(t, ur),
    es: pressaoSaturacao(t), vpd: Number.isFinite(t) && Number.isFinite(ur) ? vpd(t, ur) : NaN,
    oT: o('temperatura'), oU: o('umidade_ar'), oP: o('pressao'), oL: o('luz'),
    oTU: juntarOrigens(o('temperatura'), o('umidade_ar')),
    em: usados.reduce((m, x) => (x.medido_em > m ? x.medido_em : m), ''),
  };
}

export async function telaEstacao(ctx) {
  const { el } = ctx;
  const aba = abaAtual(ctx);
  let painel;
  try {
    painel = ctx.ok(await ctx.sb.rpc('painel_estacao', { p_casa: ctx.S.casaId }));
  } catch (e) {
    const semBanco = /painel_estacao|function|schema cache/i.test(e?.message || '');
    return tela(ctx, 'estacao', 'Estação do tempo', 'O tempo na casa',
      cartao(ctx, semBanco ? 'Falta o SQL 013' : 'Sem acesso',
        explicacao(ctx, semBanco ? 'Rode supabase/013_avisos_estacao_vigia.sql no Supabase.' : 'A Estação do tempo não está liberada para você nesta casa.')));
  }
  const esc = escolher(painel.sensores || []);
  if (!GRANDEZAS.some((g) => esc[g]?.ultima)) {
    return tela(ctx, 'estacao', 'Estação do tempo', 'O tempo na casa',
      cartao(ctx, 'Ainda sem sensores de ar',
        explicacao(ctx, 'A estação usa o BME280 (temperatura, umidade e pressão) e o BH1750 (luz) da placa das plantas. Assim que uma placa com eles mandar leituras, os números aparecem aqui.'),
        ctx.ehDono() ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir('#/placas') }, 'Configurar placas') : null));
  }

  const casa = ctx.casa() || {};
  const temLocal = Number.isFinite(Number(casa.latitude)) && casa.latitude !== null;
  const [press, temp, umid, luz, prev, tempFina] = await Promise.all([
    serie(ctx, esc.pressao?.id, 14, 60), serie(ctx, esc.temperatura?.id, 14, 60),
    serie(ctx, esc.umidade_ar?.id, 14, 60), serie(ctx, esc.luz?.id, 14, 60),
    temLocal ? previsaoHoraria(Number(casa.latitude), Number(casa.longitude)).catch(() => null) : Promise.resolve(null),
    aba === 'dia' ? serie(ctx, esc.temperatura?.id, 2, 10).catch(() => []) : Promise.resolve([]),
  ]);
  const x = { esc, press, temp, umid, luz, prev, tempFina, casa, temLocal, agora: Date.now(), a: agoraDe(esc, prev) };
  const blocos = aba === 'ciencia' ? await blocosCiencia(ctx, x) : blocosDia(ctx, x);
  return tela(ctx, 'estacao', 'Estação do tempo', aba === 'ciencia' ? 'Dados, modelos e equações' : 'O tempo na casa, agora',
    abasEstacao(ctx, aba), faixaEstacao(ctx, esc), ...blocos);
}

// ---------------------------------------------------------------------------
// Aba Dia a dia
// ---------------------------------------------------------------------------
function blocosDia(ctx, x) {
  const { el } = ctx;
  const { a, prev, press, temp, umid, tempFina, agora, esc } = x;
  const blocos = [legendaFontes(ctx, a.oT)];

  // 1. Agora
  const iAgora = prev ? indiceDaHora(prev, agora) : -1;
  const ceu = iAgora >= 0 ? descreverCodigo(prev.codigo[iAgora]) : '';
  const conf = conforto(a.orvalho, a.ur);
  const sens = sensacaoDeCalor(a.t, a.ur);
  const medido = extremosDoDia(tempFina.length ? tempFina : temp, agora);
  const previsto = extremosPrevistos(prev, agora);
  blocos.push(el('section', { class: 'card card-agora' },
    el('div', { class: 'linha-entre' }, el('span', { class: 'mini' }, `Agora na casa · ${haQuanto(a.em)}`)),
    Number.isFinite(a.t) ? el('div', { class: 'agora-temp' },
      el('span', { class: 'agora-numero' }, fmt(a.t, 1), el('small', {}, '°C')),
      chipFonte(sensor(a.oT))) : null,
    el('div', { class: 'grade-mini' },
      ceu ? bloco(ctx, { titulo: 'Céu agora', valor: ceu, fonte: externo('Open-Meteo') }) : null,
      Number.isFinite(a.ur) ? bloco(ctx, { titulo: 'Umidade do ar', valor: fmt(a.ur, 0), unidade: '%', fonte: sensor(a.oU), cor: CORES.umid }) : null,
      sens ? bloco(ctx, { titulo: 'Sensação térmica', valor: fmt(sens, 0), unidade: '°C', detalhe: 'calor úmido', fonte: modelo(a.oTU), cor: CORES.temp })
        : conf ? bloco(ctx, { titulo: 'O ar está', valor: conf.palavra, fonte: modelo(a.oTU) }) : null,
      Number.isFinite(a.l) ? bloco(ctx, { titulo: 'Luz na varanda', valor: descreverLuz(a.l), fonte: sensor(a.oL) }) : null,
      medido ? bloco(ctx, { titulo: 'Hoje, medido', valor: `${fmt(medido.min.y, 1)}° a ${fmt(medido.max.y, 1)}°`, detalhe: `mín. às ${fmtHM.format(medido.min.t)} · máx. às ${fmtHM.format(medido.max.t)}`, fonte: sensor(a.oT) }) : null,
      previsto ? bloco(ctx, { titulo: 'Hoje, previsão', valor: `${fmt(previsto.min, 0)}° a ${fmt(previsto.max, 0)}°`, detalhe: 'mínima e máxima do dia', fonte: externo('Open-Meteo') }) : null)));

  // 2. Dicas
  const dicas = [];
  const chuva = proximaChuva(prev, { agora, horas: 12, prob: 50 });
  if (prev) {
    dicas.push(chuva
      ? { icone: 'nuvem', texto: `Chuva provável ${chuva.t <= agora ? 'agora' : `por volta das ${horaCurta(chuva.t)}`} (${fmt(chuva.prob, 0)}% de chance): leve guarda-chuva.`, fonte: externo('Open-Meteo') }
      : { icone: iAgora >= 0 && Number.isFinite(prev.ghi[iAgora]) && prev.ghi[iAgora] <= 5 ? 'lua' : 'sol', texto: 'Sem chuva prevista nas próximas 12 horas.', fonte: externo('Open-Meteo') });
  }
  if (sens && sens >= 30) dicas.push({ icone: 'termometro', texto: `Sensação de ${fmt(sens, 0)} °C: beba água e evite o sol forte.`, fonte: modelo(a.oTU) });
  else if (conf && conf.palavra === 'Ar seco' && Number.isFinite(a.ur) && a.ur < 30) dicas.push({ icone: 'gota', texto: `Ar seco (umidade de ${fmt(a.ur, 0)}%): beba água; um pano úmido no quarto ajuda à noite.`, fonte: sensor(a.oU) });
  else if (conf && conf.nivel === 'atencao') dicas.push({ icone: 'gota', texto: `${conf.palavra}: o suor seca devagar, prefira roupa leve.`, fonte: modelo(a.oTU) });
  const tend = press.length > 24 ? tendencia3h(press) : null;
  if (tend && tend.forca >= 2 && tend.dp < 0) dicas.push({ icone: 'vento', texto: `A pressão está ${tend.texto} (${sinal(tend.dp)} hPa em 3 h): o tempo pode virar nas próximas horas.`, fonte: modelo(a.oP) });
  else if (tend && tend.forca >= 2 && tend.dp > 0) dicas.push({ icone: 'vento', texto: `A pressão está ${tend.texto}: o tempo tende a firmar.`, fonte: modelo(a.oP) });
  const frente = detectarFrentes(press, temp, umid).filter((f) => f.t >= agora - 36 * HORA).pop();
  if (frente) dicas.push({ icone: 'vento', texto: `Passou uma frente fria (${fmtDiaHora.format(frente.t)}h): ar mais seco e fresco depois dela.`, fonte: modelo(a.oP) });
  if (dicas.length) {
    blocos.push(cartao(ctx, 'Para hoje',
      el('div', { class: 'lista-dicas' }, dicas.slice(0, 4).map((d) => el('div', { class: 'dica-tempo' },
        el('span', { class: 'dica-icone' }, ctx.icone(d.icone, { tam: 20 })),
        el('span', { class: 'dica-texto' }, d.texto, el('span', { class: 'dica-fonte' }, chipFonte(d.fonte, { pequeno: true }))))))));
  }

  // 3. Temperatura: 24 h medidas e 24 h previstas
  if (esc.temperatura) {
    const fina = (tempFina.length ? tempFina : temp).filter((p) => p.t >= agora - DIA);
    const futuro = prev ? prev.t.map((t, i) => [t, prev.temp[i]]).filter(([t, y]) => t >= agora - HORA && t <= agora + DIA && Number.isFinite(y)) : [];
    blocos.push(cartaoFonte(ctx, 'Temperatura: ontem e amanhã', [sensor(a.oT), futuro.length ? externo('Open-Meteo') : null],
      grafico({
        titulo: 'Temperatura', altura: 190, unidade: '°C', decimais: 1,
        series: [
          { nome: 'Medida aqui', pontos: pontos(fina), cor: CORES.temp, origem: a.oT, fonte: sensor(a.oT), unidade: '°C', decimais: 1 },
          ...(futuro.length ? [{ nome: 'Previsão', pontos: futuro, cor: CORES.tempo, tracejada: true, fonte: externo('Open-Meteo'), unidade: '°C', decimais: 1 }] : []),
        ],
        marcasV: [{ t: agora, rotulo: 'agora', cor: '#1C1A20' }],
        resumo: 'Temperatura medida pela nossa placa nas últimas 24 horas e a previsão do Open-Meteo para as próximas 24.',
      }),
      explicacao(ctx, 'À esquerda do “agora”, o que a nossa placa mediu; à direita, a previsão do Open-Meteo para a região da casa.')));
  }

  // 4. Próximas horas
  if (prev) {
    const prox = [];
    for (let i = Math.max(0, indiceDaHora(prev, agora)); i < prev.t.length && prox.length < 12; i++) {
      if (prev.t[i] + HORA <= agora) continue;
      prox.push(i);
    }
    if (prox.length) {
      blocos.push(cartaoFonte(ctx, 'Próximas horas', [externo('Open-Meteo')],
        el('div', { class: 'horas-previstas', role: 'list' }, prox.map((i, k) => {
          const dia = Number.isFinite(prev.ghi[i]) ? prev.ghi[i] > 5 : (horaLocal(prev.t[i]) >= 6 && horaLocal(prev.t[i]) < 18);
          const p = prev.prob[i];
          return el('div', { class: 'hora-prev', role: 'listitem' },
            el('span', { class: 'mini' }, k === 0 ? 'Agora' : horaCurta(prev.t[i])),
            ctx.icone(iconeTempo(prev.codigo[i], dia), { tam: 24 }),
            el('strong', {}, Number.isFinite(prev.temp[i]) ? `${fmt(prev.temp[i], 0)}°` : '–'),
            el('span', { class: `chance${p >= 50 ? ' alta' : ''}` }, Number.isFinite(p) ? `${fmt(p, 0)}%` : ''));
        })),
        el('span', { class: 'mini' }, `Temperatura e chance de chuva de cada hora. Previsão ${quandoBuscou(prev)}.`)));
    }
  }

  // 5. Próximos dias
  const lista = diasPrevistos(prev, agora);
  if (lista.length) {
    blocos.push(cartaoFonte(ctx, 'Próximos dias', [externo('Open-Meteo')],
      el('div', { class: 'tabela-dias' }, lista.map((d, i) => el('div', { class: 'linha-dia com-icone' },
        el('span', { class: 'dia-e-tempo' },
          el('span', { class: 'dia' }, i === 0 ? 'Hoje' : `${fmtSemana.format(d.t).replace('.', '')} ${fmtDia.format(d.t)}`),
          el('span', { class: 'tempo-texto' }, descreverCodigo(d.cod))),
        el('span', { class: 'icone-dia', 'aria-hidden': 'true' }, ctx.icone(iconeTempo(d.cod, true), { tam: 22 })),
        el('span', { class: 'temps' }, `${fmt(d.min, 0)}° / ${fmt(d.max, 0)}°`),
        el('span', { class: `chuva${d.prob >= REGRA.probLeve ? ' forte' : ''}` }, `${fmt(d.prob, 0)}%${d.mm >= 0.5 ? ` · ${fmt(d.mm, 0)} mm` : ''}`)))),
      explicacao(ctx, 'Mínima e máxima de cada dia e a maior chance de chuva durante o dia (com a chuva somada, quando passa de meio milímetro).')));
  } else if (!prev) {
    blocos.push(cartao(ctx, 'Previsão do tempo',
      explicacao(ctx, x.temLocal ? 'Sem previsão agora (sem internet?). Tente de novo daqui a pouco.'
        : (ctx.ehAdmin() ? 'Defina a localização da casa em Perfil → Previsão do tempo para ver a previsão aqui.'
          : 'Quando a localização da casa for definida, a previsão aparece aqui.'))));
  }

  blocos.push(el('button', { type: 'button', class: 'botao contorno', onclick: () => trocarAba(ctx, 'ciencia') }, 'Ver a ciência por trás destes números'));
  if (prev) blocos.push(credito(ctx));
  return blocos;
}

function diasPrevistos(prev, agora) {
  if (!prev) return [];
  const dias = new Map();
  const hoje = diaLocal(agora);
  prev.t.forEach((t, i) => {
    const d = diaLocal(t);
    if (d < hoje) return;
    if (!dias.has(d)) dias.set(d, { t, min: Infinity, max: -Infinity, prob: 0, mm: 0, cod: null });
    const x = dias.get(d);
    if (Number.isFinite(prev.temp[i])) { x.min = Math.min(x.min, prev.temp[i]); x.max = Math.max(x.max, prev.temp[i]); }
    if (Number.isFinite(prev.prob[i])) x.prob = Math.max(x.prob, prev.prob[i]);
    if (Number.isFinite(prev.mm[i])) x.mm += prev.mm[i];
    const h = horaLocal(t);
    if (h >= 7 && h < 20 && Number.isFinite(prev.codigo[i])) x.cod = Math.max(x.cod ?? -1, prev.codigo[i]);
  });
  return [...dias.values()].filter((x) => Number.isFinite(x.max)).slice(0, 7);
}

// ---------------------------------------------------------------------------
// Aba Ciência
// ---------------------------------------------------------------------------
function cartaoFontes(ctx, x) {
  const { el } = ctx;
  const { esc, a, prev } = x;
  const usados = Object.values(esc).filter((s) => s.ultima);
  const placas = [...new Set(usados.map((s) => `“${s.dispositivo}”${s.origem === 'simulado' && !/simulad/i.test(s.dispositivo || '') ? ' (simulada)' : ''}`))];
  const ext = (k, extra) => {
    const f = EXTERNAS[k];
    return el('div', { class: 'fonte-item' },
      el('div', { class: 'linha-entre' }, el('strong', {}, f.nome), chipFonte(externo(k === 'ERA5' ? 'ERA5' : k), { pequeno: true })),
      el('span', {}, f.oque),
      el('span', { class: 'mini' }, `${f.como} ${f.quando} Licença: ${f.licenca}.`),
      extra ? el('span', { class: 'mini' }, extra) : null,
      el('a', { class: 'mini', href: f.url, target: '_blank', rel: 'noopener' }, f.url.replace('https://', '')));
  };
  return el('section', { class: 'card' },
    el('h2', { style: 'font-size:17px;margin:0' }, 'De onde vem cada número'),
    el('span', { class: 'texto-suave' }, 'Toda linha, gráfico e número desta página leva uma etiqueta com a cor da fonte.'),
    el('div', { class: 'grupo-fonte fonte-borda-sensor' },
      el('div', { class: 'linha-entre' }, el('strong', {}, 'Nosso sensor'), chipFonte(sensor(a.oT), { pequeno: true })),
      el('span', {}, `Medido pela placa ${placas.join(' e ')}.`),
      SENSORES.map((s) => el('span', { class: 'mini' }, el('strong', {}, `${s.nome}: `), `${s.mede}. Precisão: ${s.precisao}.`)),
      el('span', { class: 'mini' }, `Última leitura ${haQuanto(a.em)}.${a.oT === 'simulado' ? ' Por enquanto os números vêm do simulador (fictícios).' : ''}`)),
    el('div', { class: 'grupo-fonte fonte-borda-modelo' },
      el('div', { class: 'linha-entre' }, el('strong', {}, 'Nosso modelo'), chipFonte(modelo(a.oT), { pequeno: true })),
      el('span', {}, 'Contas que o próprio app faz com os números do sensor. As equações estão mais abaixo.'),
      el('div', { class: 'lista-modelos' }, MODELOS.map((m) => el('span', { class: 'mini' }, el('strong', {}, `${m.nome}: `), `${m.como}.`)))),
    el('div', { class: 'grupo-fonte fonte-borda-externo' },
      el('div', { class: 'linha-entre' }, el('strong', {}, 'Fontes externas'), chipFonte(externo('Fonte externa'), { pequeno: true })),
      ext('Open-Meteo', prev ? `Previsão ${quandoBuscou(prev)}. A altitude da casa (${fmt(a.altitude, 0)} m) também vem daqui.` : 'Sem previsão agora.'),
      ext('ERA5'),
      ext('INMET', 'Só aparece quando o dono escolhe a estação e guarda o token (veja o cartão Placa × ERA5 e INMET).')));
}

function eq(ctx, titulo, fonte, linhas, valores, nota) {
  const { el } = ctx;
  return el('div', { class: 'equacao' },
    el('div', { class: 'linha-entre' }, el('strong', { style: 'font-size:14px' }, titulo), chipFonte(fonte, { pequeno: true })),
    linhas.map((l) => el('div', { class: 'equacao-linha' }, ...[].concat(l))),
    valores?.length ? el('div', { class: 'equacao-valores' }, valores.map((v) => el('span', {}, ...[].concat(v)))) : null,
    nota ? el('span', { class: 'mini' }, nota) : null);
}

function cartaoEquacoes(ctx, a) {
  const { el } = ctx;
  const sub = (t) => el('sub', {}, t);
  const sup = (t) => el('sup', {}, t);
  const temTU = Number.isFinite(a.t) && Number.isFinite(a.ur);
  const g = temTU ? Math.log(Math.min(a.ur, 100) / 100) + (17.62 * a.t) / (243.12 + a.t) : NaN;
  const e = temTU ? (a.ur / 100) * a.es : NaN;
  const partes = [];
  if (temTU) {
    partes.push(eq(ctx, 'Ponto de orvalho', modelo(a.oTU),
      [['γ = ln(UR/100) + 17,62·T / (243,12 + T)'], ['T', sub('d'), ' = 243,12·γ / (17,62 − γ)']],
      [`T = ${fmt(a.t, 1)} °C · UR = ${fmt(a.ur, 0)}%`, `γ = ${fmt(g, 3)}`, ['T', sub('d'), ` = ${fmt(a.orvalho, 1)} °C`]],
      'Fórmula de Magnus com as constantes de Sonntag (1990). É a temperatura em que o ar, se esfriasse, começaria a formar gotas: quanto mais perto da temperatura, mais úmido o ar parece.'));
    partes.push(eq(ctx, 'Umidade absoluta', modelo(a.oTU),
      [['e', sub('s'), ' = 6,112·exp(17,62·T / (243,12 + T))'], ['e = (UR/100)·e', sub('s')], ['ρ', sub('v'), ' = 216,7·e / (T + 273,15)']],
      [['e', sub('s'), ` = ${fmt(a.es, 1)} hPa · e = ${fmt(e, 1)} hPa`], ['ρ', sub('v'), ` = ${fmt(a.ua, 1)} g/m³`]],
      'Gramas de vapor de água em cada metro cúbico de ar (lei dos gases para o vapor, com Rv = 461,5 J/(kg·K)). A umidade relativa muda com a temperatura; a absoluta, não.'));
    partes.push(eq(ctx, 'Sensação térmica (índice de calor)', modelo(a.oTU),
      [['HI = −42,379 + 2,049·T + 10,143·R − 0,2248·T·R'], ['  − 6,838·10', sup('−3'), '·T² − 5,482·10', sup('−2'), '·R²'], ['  + 1,229·10', sup('−3'), '·T²·R + 8,528·10', sup('−4'), '·T·R² − 1,99·10', sup('−6'), '·T²·R²']],
      [`T = ${fmt(a.t * 9 / 5 + 32, 1)} °F · R = ${fmt(a.ur, 0)}%`, `HI = ${fmt(a.hi, 1)} °C`],
      'Regressão de Rothfusz (NOAA, 1990), com T em °F, com os ajustes para ar muito seco ou muito úmido. Abaixo de uns 27 °C vale a fórmula simples de Steadman, que fica perto da própria temperatura. É para a sombra e vento fraco; no frio, quem manda é o vento, que não medimos.'));
    partes.push(eq(ctx, 'Déficit de pressão de vapor (VPD)', modelo(a.oTU),
      [['VPD = e', sub('s'), '·(1 − UR/100)'], ['e', sub('s'), ' = 0,6108·exp(17,27·T / (T + 237,3))  (kPa)']],
      [`VPD = ${fmt(a.vpd, 2)} kPa`],
      'Quanto o ar “puxa” água das folhas e da pele (FAO-56). Perto de 1 kPa é o confortável para as plantas; acima de 1,6 kPa elas perdem água rápido.'));
  }
  if (Number.isFinite(a.p)) {
    partes.push(eq(ctx, 'Pressão ao nível do mar', modelo(a.oP),
      [['p', sub('0'), ' = p·(1 − 0,0065·h / (T + 0,0065·h + 273,15))', sup('−5,257')]],
      [`p = ${fmt(a.p, 1)} hPa · h = ${fmt(a.altitude, 0)} m${a.altitudeExterna ? ' (do Open-Meteo)' : ' (aproximada)'} · T = ${Number.isFinite(a.t) ? fmt(a.t, 1) : '15'} °C`, ['p', sub('0'), ` = ${fmt(a.pMar, 1)} hPa`]],
      'Fórmula hipsométrica com a atmosfera padrão, a mesma das estações meteorológicas. A pressão cai uns 8,3 hPa a cada 100 m de subida; corrigindo a altitude, dá para comparar com os mapas do tempo.'));
  }
  return cartao(ctx, 'As equações, com os números de agora', ...partes);
}

async function blocosCiencia(ctx, x) {
  const { el } = ctx;
  const { esc, a, prev, press, temp, umid, luz, agora, casa } = x;
  const blocos = [cartaoFontes(ctx, x)];

  // Agora, em números
  blocos.push(cartao(ctx, 'Agora, em números',
    el('span', { class: 'mini' }, `Última leitura ${haQuanto(a.em)}.`),
    el('div', { class: 'grade-mini' },
      Number.isFinite(a.t) ? bloco(ctx, { titulo: 'Temperatura', valor: fmt(a.t, 1), unidade: '°C', fonte: sensor(a.oT), cor: CORES.temp }) : null,
      Number.isFinite(a.ur) ? bloco(ctx, { titulo: 'Umidade relativa', valor: fmt(a.ur, 0), unidade: '%', fonte: sensor(a.oU), cor: CORES.umid }) : null,
      Number.isFinite(a.p) ? bloco(ctx, { titulo: 'Pressão na casa', valor: fmt(a.p, 1), unidade: 'hPa', fonte: sensor(a.oP), cor: CORES.press }) : null,
      Number.isFinite(a.l) ? bloco(ctx, { titulo: 'Luz', valor: fmt(a.l, 0), unidade: 'lx', fonte: sensor(a.oL), cor: CORES.luz }) : null,
      Number.isFinite(a.orvalho) ? bloco(ctx, { titulo: 'Ponto de orvalho', valor: fmt(a.orvalho, 1), unidade: '°C', fonte: modelo(a.oTU) }) : null,
      Number.isFinite(a.ua) ? bloco(ctx, { titulo: 'Umidade absoluta', valor: fmt(a.ua, 1), unidade: 'g/m³', fonte: modelo(a.oTU) }) : null,
      Number.isFinite(a.hi) ? bloco(ctx, { titulo: 'Índice de calor', valor: fmt(a.hi, 1), unidade: '°C', fonte: modelo(a.oTU) }) : null,
      Number.isFinite(a.vpd) ? bloco(ctx, { titulo: 'VPD', valor: fmt(a.vpd, 2), unidade: 'kPa', fonte: modelo(a.oTU) }) : null,
      Number.isFinite(a.pMar) ? bloco(ctx, { titulo: 'Pressão ao nível do mar', valor: fmt(a.pMar, 1), unidade: 'hPa', detalhe: a.altitudeExterna ? 'altitude do Open-Meteo' : 'altitude aproximada', fonte: modelo(a.oP) }) : null,
      Number.isFinite(a.l) ? bloco(ctx, { titulo: 'Radiação estimada', valor: fmt(a.l / LUX_POR_WM2, 0), unidade: 'W/m²', detalhe: `≈ lux ÷ ${LUX_POR_WM2}`, fonte: modelo(a.oL) }) : null)));
  blocos.push(cartaoEquacoes(ctx, a));

  // Pressão e frentes
  const tend = press.length > 24 ? tendencia3h(press) : null;
  if (press.length > 24) {
    const frentes = detectarFrentes(press, temp, umid);
    const mare = perfilMare(press);
    const desde7 = agora - 7 * DIA;
    let futura = null, ajuste = null;
    if (prev?.pressaoSup?.length) {
      const c = compararSeries(press.filter((p) => p.t >= desde7), { t: prev.t, v: prev.pressaoSup });
      if (c.n >= 24) {
        ajuste = c.vies;
        futura = prev.t.map((t, i) => [t, prev.pressaoSup[i] + c.vies]).filter(([t, y]) => t > agora - HORA && t < agora + 3 * DIA && Number.isFinite(y));
      }
    }
    const series = [{ nome: 'Pressão na placa', pontos: pontos(press.filter((p) => p.t >= desde7)), cor: CORES.press, origem: a.oP, fonte: sensor(a.oP), unidade: 'hPa', decimais: 1 }];
    if (futura?.length) series.push({ nome: 'Open-Meteo + nosso ajuste', pontos: futura, cor: CORES.previsao, tracejada: true, fonte: modelo(a.oP), unidade: 'hPa', decimais: 1 });
    const quedaPrevista = futura?.length ? Math.min(...futura.map(([, y]) => y)) - futura[0][1] : 0;
    const semMare = tend && mare ? tend.dp - (mare.ajuste(horaLocal(tend.ate)) - mare.ajuste(horaLocal(tend.de))) : null;
    blocos.push(cartaoFonte(ctx, 'Pressão e frentes', [sensor(a.oP), modelo(a.oP), futura?.length ? externo('Open-Meteo') : null],
      tend ? el('div', { class: 'destaque-linha' },
        el('strong', { class: 'sora', style: 'font-size:20px' }, `${sinal(tend.dp)} hPa em 3 h`),
        el('span', {}, ` · ${tend.texto}`)) : null,
      tend && semMare !== null ? explicacao(ctx, `Sem a maré atmosférica (que sozinha move a pressão até ~2 hPa ao longo do dia), a mudança seria de ${sinal(semMare)} hPa.`) : null,
      grafico({
        titulo: 'Pressão: 7 dias e a previsão', series, altura: 200, unidade: 'hPa', decimais: 1,
        marcasV: [...frentes.filter((f) => f.t >= desde7).map((f) => ({ t: f.t, rotulo: 'frente fria', cor: CORES.umid })), ...(futura?.length ? [{ t: agora, rotulo: 'agora', cor: '#1C1A20' }] : [])],
        resumo: 'Pressão dos últimos 7 dias medida pela placa, com as frentes frias marcadas e a previsão do Open-Meteo ajustada à placa para os próximos 3 dias.',
      }),
      frentes.length
        ? el('div', { class: 'lista' }, frentes.slice().reverse().slice(0, 4).map((f) => linha(ctx, `${fmtDiaHora.format(f.t)}h`,
          `pressão +${fmt(f.subida, 1)} hPa · orvalho ${Number.isFinite(f.quedaOrvalho) ? sinal(f.quedaOrvalho) : '–'} °C · ${Number.isFinite(f.quedaT) ? sinal(f.quedaT) : '–'} °C`)))
        : explicacao(ctx, 'Nenhuma frente fria nos últimos 14 dias.'),
      futura?.length && quedaPrevista <= -3 ? el('p', { class: 'aviso-suave' }, `A previsão mostra a pressão caindo ${fmt(-quedaPrevista, 1)} hPa nos próximos dias: pode vir uma frente.`) : null,
      explicacao(ctx, 'Nosso modelo de frente fria: a pressão chega a um fundo e sobe pelo menos 3 hPa em 36 horas e o ar fica mais seco (ponto de orvalho pelo menos 1 °C mais baixo no dia seguinte). É o ar frio e seco que vem do sul empurrando o ar quente.'),
      ajuste !== null ? explicacao(ctx, `A linha tracejada é a pressão prevista pelo Open-Meteo (fonte externa), deslocada ${sinal(ajuste)} hPa pelo nosso modelo para casar com a placa (diferença média dos últimos 7 dias). Cada 1 hPa equivale a uns ${fmt(METROS_POR_HPA, 0)} m de altura, e o BME280 erra até ±1 hPa.`) : null));

    // Maré atmosférica
    if (mare) {
      const medidos = mare.medio.map((v, h) => [h * HORA, v]).filter(([, v]) => Number.isFinite(v));
      const curva = Array.from({ length: 49 }, (_, i) => [i * HORA / 2, mare.ajuste(i / 2)]);
      const h2 = mare.s2.horasMax.map((h) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`);
      blocos.push(cartaoFonte(ctx, 'Maré atmosférica', [sensor(a.oP), modelo(a.oP)],
        el('div', { class: 'grade-mini' },
          bloco(ctx, { titulo: 'Maré de 12 h (S2)', valor: fmt(mare.s2.amplitude, 2), unidade: 'hPa', detalhe: `máximos às ${h2.join(' e ')}`, fonte: modelo(a.oP) }),
          bloco(ctx, { titulo: 'Maré de 24 h (S1)', valor: fmt(mare.s1.amplitude, 2), unidade: 'hPa', detalhe: `máximo perto das ${Math.round(mare.s1.horaMax)}h`, fonte: modelo(a.oP) })),
        grafico({
          titulo: 'O dia médio da pressão', eixoX: 'hora_do_dia', altura: 180, unidade: 'hPa', decimais: 2, xMin: 0, xMax: 24 * HORA,
          series: [
            { nome: 'Ajuste: 24 h + 12 h', pontos: curva, cor: CORES.modelo, fonte: modelo(a.oP), unidade: 'hPa', decimais: 2, espessura: 1.5, semDica: true },
            { nome: 'Medido (média por hora)', pontos: medidos, cor: CORES.press, tipo: 'pontos', raio: 3.4, origem: a.oP, fonte: sensor(a.oP), unidade: 'hPa', decimais: 2 },
          ],
          linhasH: [{ y: 0, cor: '#B9B2AA' }],
          resumo: 'Pressão média de cada hora do dia, sem as frentes, com o ajuste de senos de 24 e 12 horas.',
        }),
        eq(ctx, 'O ajuste', modelo(a.oP),
          [['p(h) − p̄', el('sub', {}, '24h'), ' = A', el('sub', {}, '1'), '·cos(2π(h − φ', el('sub', {}, '1'), ')/24) + A', el('sub', {}, '2'), '·cos(2π(h − φ', el('sub', {}, '2'), ')/12)']],
          [['A', el('sub', {}, '1'), ` = ${fmt(mare.s1.amplitude, 2)} hPa · A`, el('sub', {}, '2'), ` = ${fmt(mare.s2.amplitude, 2)} hPa`], `explica ${fmt(100 * mare.explicado, 0)}% da variação que sobra (${mare.horas} horas, ${mare.dias} dias)`],
          'p̄₂₄ₕ é a média móvel de 24 horas (tira as frentes); os senos são ajustados por mínimos quadrados.'),
        explicacao(ctx, 'O Sol esquenta a atmosfera de um lado da Terra e isso cria ondas de pressão que dão a volta no planeta. Nos trópicos, a pressão sobe e desce duas vezes por dia, com máximos perto das 10h e das 22h e amplitude perto de 1 hPa.'),
        a.oP === 'simulado' ? explicacao(ctx, 'Nos dados fictícios, a maré foi colocada de propósito pelo simulador. Com o sensor real, este cartão mostra se ela aparece de verdade aqui.') : null));
    }
  }

  // Placa × Open-Meteo
  if (prev) {
    const desde7 = agora - 7 * DIA;
    const ct = esc.temperatura ? compararSeries(temp, { t: prev.t, v: prev.temp }, { desde: desde7, ate: agora }) : { n: 0 };
    const cu = esc.umidade_ar ? compararSeries(umid, { t: prev.t, v: prev.ur }, { desde: desde7, ate: agora }) : { n: 0 };
    const cp = esc.pressao ? compararSeries(press, { t: prev.t, v: prev.pressaoSup }, { desde: desde7, ate: agora }) : { n: 0 };
    const sol = esc.luz ? solPorHora(luz, prev, { agora }) : [];
    const modeloT = prev.t.map((t, i) => [t, prev.temp[i]]).filter(([t, y]) => t >= desde7 && t <= agora + 2 * DIA && Number.isFinite(y));
    const linhaStat = (rotulo, c, un, d) => (c.n >= 12
      ? linha(ctx, rotulo, `${comUnidade(sinal(c.vies, d), un)} em média · típico ±${comUnidade(fmt(c.desvio, d), un)} · r = ${fmt(c.r, 2)}`)
      : null);
    blocos.push(cartaoFonte(ctx, 'Placa × Open-Meteo', [sensor(a.oT), externo('Open-Meteo'), modelo(a.oT)],
      esc.temperatura ? grafico({
        titulo: 'Temperatura: placa e previsão', altura: 190, unidade: '°C', decimais: 1,
        series: [
          { nome: 'Placa', pontos: pontos(temp.filter((p) => p.t >= desde7)), cor: CORES.temp, origem: a.oT, fonte: sensor(a.oT), unidade: '°C', decimais: 1 },
          { nome: 'Open-Meteo', pontos: modeloT, cor: CORES.tempo, tracejada: true, fonte: externo('Open-Meteo'), unidade: '°C', decimais: 1 },
        ],
        marcasV: [{ t: agora, rotulo: 'agora', cor: '#1C1A20' }],
        resumo: 'Temperatura medida pela placa nos últimos 7 dias e a do Open-Meteo, com os próximos 2 dias.',
      }) : null,
      el('div', { class: 'lista' },
        linhaStat('Temperatura', ct, '°C', 1), linhaStat('Umidade', cu, '%', 0), linhaStat('Pressão (no chão)', cp, 'hPa', 1)),
      eq(ctx, 'As contas da comparação', modelo(a.oT),
        [['viés = (1/n)·Σ (placa − modelo)'], ['típico = desvio-padrão de (placa − modelo)'], ['r = Σ(x − x̄)(y − ȳ) / √(Σ(x − x̄)²·Σ(y − ȳ)²)']],
        ct.n >= 12 ? [`temperatura: n = ${ct.n} horas em comum, nos últimos 7 dias`] : null,
        '“Viés” é quanto a placa marca a mais (+) ou a menos (−) que o Open-Meteo; “típico” é o quanto essa diferença varia de hora em hora; r perto de 1 quer dizer que sobem e descem juntos. A caixinha da placa esquenta no sol direto, por isso a temperatura da tarde costuma passar a do modelo.'),
      sol.length ? barras({
        titulo: 'Sol na varanda por hora', unidade: '%', decimais: 0, cor: CORES.luz, altura: 160, rotuloCada: 2,
        itens: sol.filter((s) => s.hora >= 6 && s.hora <= 18).map((s) => ({ rotulo: `${s.hora}h`, valor: Math.min(130, 100 * s.fracao), origem: a.oL, dica: `${s.hora}h: ${fmt(100 * s.fracao, 0)}% da luz do céu aberto (${s.n} dias)` })),
        resumo: 'Quanto da luz do sol disponível chega ao sensor em cada hora do dia.',
      }) : null,
      sol.length ? el('div', { class: 'linha-entre', style: 'gap:8px;flex-wrap:wrap;justify-content:flex-start' }, chipFonte(sensor(a.oL), { pequeno: true }), el('span', { class: 'mini' }, '÷'), chipFonte(externo('Open-Meteo'), { pequeno: true }), el('span', { class: 'mini' }, '= nosso modelo')) : null,
      sol.length ? explicacao(ctx, 'Sol na varanda: a luz do nosso sensor (convertida para W/m², ÷ 120) dividida pela radiação do céu do Open-Meteo, em cada hora dos últimos 7 dias. Perto de 100% = sol direto; perto de 0 = sombra.') : null));
  } else {
    blocos.push(cartao(ctx, 'Placa × Open-Meteo',
      explicacao(ctx, x.temLocal ? 'Sem previsão do tempo agora (sem internet?). Tente de novo daqui a pouco.'
        : (ctx.ehAdmin() ? 'Defina a localização da casa em Perfil → Previsão do tempo para comparar a placa com o modelo.'
          : 'Quando a localização da casa for definida, aparece aqui a comparação com a previsão.'))));
  }

  // Placa × ERA5 e INMET
  blocos.push(await cartaoOficiais(ctx, { esc, temp, press, casa, altitude: a.altitude }));

  // Zambretti
  if (tend && Number.isFinite(a.pMar)) {
    const z = zambretti(a.pMar, tend.sentido, Number(new Intl.DateTimeFormat('en', { timeZone: 'America/Sao_Paulo', month: 'numeric' }).format(agora)));
    blocos.push(cartaoFonte(ctx, 'Previsão de bolso (1915)', [modelo(a.oP)],
      el('div', { class: 'destaque-linha' }, el('span', { class: 'letra-zambretti' }, z.letra), el('strong', {}, z.texto)),
      explicacao(ctx, `O “Zambretti” era um disco de papelão vendido com barômetros: com a pressão ao nível do mar (${fmt(a.pMar, 0)} hPa), se ela sobe, cai ou fica estável (${tend.sentido === 'sobe' ? 'sobe' : tend.sentido === 'desce' ? 'cai' : 'estável'}) e a estação do ano, ele aponta uma das 26 letras. Acerta mais do que parece em lugares de clima temperado; aqui é só curiosidade. A previsão de verdade é a do Open-Meteo.`)));
  }

  // Como os dados são tratados
  blocos.push(cartao(ctx, 'Como os dados são tratados',
    el('ul', { class: 'lista-metodo' },
      el('li', {}, 'A placa manda leituras a cada poucos minutos. Os gráficos de vários dias usam a média de cada hora; os de 24 horas, a média de cada 10 minutos.'),
      el('li', {}, 'Se a casa tiver placa real e simulada, vale a real que mandou leitura nos últimos 7 dias.'),
      el('li', {}, 'Tudo no horário de Brasília: “hoje” é o dia do calendário de Brasília.'),
      el('li', {}, 'A previsão fica guardada no aparelho por 1 hora. Sem internet, o app usa a última (até 12 horas) e avisa.'),
      el('li', {}, 'A localização da casa vai arredondada (uns 1 km) e só para o Open-Meteo.'),
      el('li', {}, 'Dado fictício sempre aparece diferente: linha tracejada, marca d’água “dados fictícios” e a etiqueta “fictício”.'))));
  return blocos;
}

// ---------------------------------------------------------------------------
// Tela: Lembrete de guarda-chuva
// ---------------------------------------------------------------------------
const NIVEIS = {
  leve: { cor: '#3B7DD8', fundo: '#E3EEFB', palavra: 'Leve' },
  talvez: { cor: '#A86A12', fundo: '#FBF0DC', palavra: 'Talvez' },
  nao: { cor: '#2F7D52', fundo: '#E4F2E9', palavra: 'Não precisa' },
  sem_previsao: { cor: '#6B6570', fundo: '#EFEAE4', palavra: 'Sem previsão' },
};

export async function telaGuardaChuva(ctx) {
  const { el, sb, ok } = ctx;
  const casa = ctx.casa() || {};
  const comLocal = ctx.S.vinculos.filter((v) => v.casas && v.casas.latitude !== null && v.casas.latitude !== undefined);
  const [pref, historico, aparelhos, colunaChuva] = await Promise.all([
    sb.from('preferencias_aviso').select('*').maybeSingle(),
    sb.from('guarda_chuva_avisos').select('dia, nivel, titulo, corpo, avisado, feito_em').order('dia', { ascending: false }).limit(10),
    sb.from('inscricoes_push').select('id').limit(1),
    sb.from('preferencias_aviso').select('chuva').limit(1),
  ]);
  const tem014 = !colunaChuva.error;
  const semBanco = pref.error && /preferencias_aviso|relation|schema cache/i.test(pref.error.message || '');
  const p = { guarda_chuva: false, guarda_chuva_sempre: false, hora_guarda_chuva: '06:30:00', casa_guarda_chuva: null, ...(tem014 ? { chuva: false } : {}), ...(pref.data || {}) };
  const casaPrev = comLocal.find((v) => v.casa_id === p.casa_guarda_chuva)?.casas || (casa.latitude !== null && casa.latitude !== undefined ? casa : comLocal[0]?.casas);

  const blocos = [];
  if (!casaPrev) {
    blocos.push(cartao(ctx, 'Falta a localização da casa',
      explicacao(ctx, ctx.ehAdmin() ? 'O lembrete usa a previsão de chuva para a casa. Defina a localização em Perfil → Previsão do tempo.' : 'O lembrete usa a previsão de chuva para a casa, e a localização ainda não foi definida.'),
      ctx.ehAdmin() ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir('#/perfil') }, 'Abrir o Perfil') : null));
    return tela(ctx, 'guarda_chuva', 'Guarda-chuva', 'Lembrete de manhã', ...blocos);
  }

  let prev = null;
  try { prev = await previsaoHoraria(Number(casaPrev.latitude), Number(casaPrev.longitude)); } catch { prev = null; }
  const agora = Date.now();
  if (prev) {
    const s = prev.t.map((t, i) => ({ t, prob: prev.prob[i], mm: prev.mm[i] }));
    const hoje = decidirGuardaChuva(s, { agora });
    const amanha = decidirGuardaChuva(s, { dia: diaLocal(agora + DIA) });
    const n = NIVEIS[hoje.nivel];
    blocos.push(el('section', { class: 'card cartao-chuva', style: `background:${n.fundo};border-color:${n.cor}33` },
      el('span', { class: 'etiqueta', style: `background:${n.cor};color:#fff` }, `Hoje · ${n.palavra}`),
      el('strong', { class: 'sora', style: `font-size:22px;color:${n.cor}` }, hoje.titulo),
      el('span', {}, hoje.corpo),
      el('span', { class: 'mini' }, `Previsão real do Open-Meteo para ${casaPrev.nome || 'a casa'}${prev.velha ? ' (guardada de algumas horas atrás, sem internet agora)' : ''}.`)));

    // próximas horas: a mesma regra do aviso "chuva chegando"
    const chegando = decidirChuvaChegando(prev.t.map((t, i) => ({ t, prob: prev.prob[i], mm: prev.mm[i], codigo: prev.codigo[i] })), { agora });
    const proximas = chegando.proximas.slice(0, 6);
    if (proximas.length) {
      blocos.push(el('section', { class: `card${chegando.vai ? ' cartao-chegando' : ''}` },
        el('h2', { style: 'font-size:17px' }, chegando.vai ? chegando.titulo : 'Próximas horas'),
        el('span', {}, chegando.vai ? chegando.corpo.replace(' Previsão de modelo, hora a hora.', '')
          : chegando.motivo === 'noite' ? 'Tem chuva prevista para a madrugada; o aviso de chuva chegando só sai das 6h às 23h.'
            : 'Sem chuva prevista para a próxima hora.'),
        el('div', { class: 'horas-chuva' }, proximas.map((h) => el('span', { class: `hora-chuva${h.chuvosa ? ' chuvosa' : ''}` },
          el('strong', {}, `${h.hora}h`), `${fmt(h.prob ?? 0, 0)}%`, h.mm >= 0.1 ? el('span', { class: 'mini' }, `${fmt(h.mm, 1)} mm`) : null))),
        el('span', { class: 'mini' }, `Previsão de modelo do tempo, de hora em hora (não é radar): o aviso diz a hora, não o minuto. Hora chuvosa: chance de ${REGRA_CHUVA.probMin}% ou mais com pelo menos ${fmt(REGRA_CHUVA.mmMin, 1)} mm, ou ${fmt(REGRA_CHUVA.mmForte, 0)} mm ou mais.`)));
    }
    const horas = prev.t.map((t, i) => ({ t, prob: prev.prob[i], mm: prev.mm[i] }))
      .filter((x) => diaLocal(x.t) === diaLocal(agora) && horaLocal(x.t) >= 6 && horaLocal(x.t) <= 23 && Number.isFinite(x.prob));
    if (horas.length) {
      const idxAgora = horas.findIndex((x) => x.t + HORA > agora);
      blocos.push(cartao(ctx, 'Chance de chuva hoje, hora a hora',
        barras({
          titulo: 'Chance de chuva por hora', unidade: '%', decimais: 0, cor: CORES.umid, altura: 170, rotuloCada: 3, yMin: 0,
          itens: horas.map((x) => ({
            rotulo: `${horaLocal(x.t)}h`, valor: x.prob,
            cor: x.prob >= REGRA.probLeve ? '#3B7DD8' : x.prob >= REGRA.probTalvez ? '#8CB8E8' : '#C9D9EC',
            dica: `${horaLocal(x.t)}h: ${fmt(x.prob, 0)}% de chance${x.mm ? ` · ${fmt(x.mm, 1)} mm` : ''}`,
          })),
          linhasH: [{ y: REGRA.probLeve, rotulo: `leve a partir de ${REGRA.probLeve}%`, cor: '#3B7DD8' }],
          divisao: idxAgora > 0 ? { antesDe: idxAgora, rotulo: 'agora' } : null,
          valoresNoTopo: false,
          resumo: 'Chance de chuva em cada hora de hoje.',
        })));
    }
    const na = NIVEIS[amanha.nivel];
    blocos.push(cartao(ctx, 'Amanhã',
      el('div', { class: 'destaque-linha' }, el('span', { class: 'etiqueta', style: `background:${na.cor};color:#fff` }, na.palavra), el('strong', {}, amanha.titulo.replace('hoje', 'amanhã'))),
      el('span', { class: 'texto-suave' }, amanha.corpo.replace(' hoje', ' amanhã'))));
  } else {
    blocos.push(cartao(ctx, 'Sem previsão agora', explicacao(ctx, 'Não deu para buscar a previsão (sem internet?). Tente de novo daqui a pouco.')));
  }

  // preferências da pessoa
  if (!semBanco) {
    const salvar = async (mudanca) => {
      const novo = { ...p, ...mudanca, user_id: ctx.S.sessao.user.id, atualizado_em: new Date().toISOString() };
      ok(await sb.from('preferencias_aviso').upsert(novo));
      ctx.toast(mudanca.guarda_chuva === false ? 'Lembrete desligado.' : mudanca.chuva === true ? 'Aviso de chuva chegando ligado.' : 'Lembrete salvo.');
      ctx.render();
    };
    const horarios = [];
    for (let m = 5 * 60; m <= 10 * 60; m += 15) horarios.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
    const atual = p.hora_guarda_chuva.slice(0, 5);
    if (!horarios.includes(atual)) horarios.push(atual);
    blocos.push(cartao(ctx, 'Seu lembrete',
      el('div', { class: 'linha-toggle' },
        el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
          el('span', { style: 'font-weight:600' }, 'Me avisar de manhã'),
          el('span', { class: 'mini' }, 'Um aviso por dia, só se tiver chance de chuva.')),
        el('button', { type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(Boolean(p.guarda_chuva)), 'aria-label': 'Me avisar de manhã', onclick: () => salvar({ guarda_chuva: !p.guarda_chuva }) })),
      el('label', { class: 'campo' }, el('span', {}, 'Horário'),
        el('select', { class: 'input', onchange: (e) => salvar({ hora_guarda_chuva: e.target.value }) },
          horarios.sort().map((h) => el('option', { value: h, selected: h === atual }, h.replace(':', 'h'))))),
      tem014 ? el('div', { class: 'linha-toggle' },
        el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
          el('span', { style: 'font-weight:600' }, 'Avisar quando a chuva estiver chegando'),
          el('span', { class: 'mini' }, 'Até 1 hora antes, das 6h às 23h. Um aviso por chuva.')),
        el('button', { type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(Boolean(p.chuva)), 'aria-label': 'Avisar quando a chuva estiver chegando', onclick: () => salvar({ chuva: !p.chuva }) })) : null,
      el('div', { class: 'linha-toggle' },
        el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
          el('span', { style: 'font-weight:600' }, 'Avisar também sem chuva'),
          el('span', { class: 'mini' }, '“Sem chuva prevista hoje”, para ter certeza de que o lembrete está funcionando.')),
        el('button', { type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(Boolean(p.guarda_chuva_sempre)), 'aria-label': 'Avisar também sem chuva', onclick: () => salvar({ guarda_chuva_sempre: !p.guarda_chuva_sempre }) })),
      comLocal.length > 1 ? el('label', { class: 'campo' }, el('span', {}, 'Previsão de qual casa'),
        el('select', { class: 'input', onchange: (e) => salvar({ casa_guarda_chuva: e.target.value || null }) },
          el('option', { value: '', selected: !p.casa_guarda_chuva }, 'A primeira com localização'),
          comLocal.map((v) => el('option', { value: v.casa_id, selected: v.casa_id === p.casa_guarda_chuva }, v.casas.nome)))) : null,
      p.guarda_chuva && !(aparelhos.data || []).length ? el('p', { class: 'aviso-suave' }, 'Nenhum aparelho seu está com os avisos ligados. Ligue em Perfil → Avisos no celular.') : null));

    if ((historico.data || []).length) {
      blocos.push(cartao(ctx, 'Últimos dias',
        el('div', { class: 'lista' }, historico.data.map((h) => el('div', { class: 'linha-lista', style: 'align-items:flex-start' },
          el('span', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
            el('span', {}, h.titulo), el('span', { class: 'mini' }, h.corpo)),
          el('span', { class: 'mini', style: 'text-align:right;white-space:nowrap' }, `${h.dia.slice(8, 10)}/${h.dia.slice(5, 7)}`, el('br'), h.avisado ? 'avisado' : 'sem aviso'))))));
    }
  } else {
    blocos.push(cartao(ctx, 'Lembrete', explicacao(ctx, ctx.ehDono() ? 'Para receber o lembrete, rode o SQL 013 no Supabase.' : 'O lembrete ainda está sendo instalado.')));
  }

  blocos.push(cartao(ctx, 'Como decido',
    explicacao(ctx, `Olho a previsão das ${REGRA.inicio}h às ${REGRA.fim}h (as horas em que alguém sai de casa). “Leve” se alguma hora tiver ${REGRA.probLeve}% de chance de chuva ou mais, ou se a chuva somada passar de ${fmt(REGRA.mmLeve, 0)} mm. “Talvez” a partir de ${REGRA.probTalvez}% ou ${comUnidade(fmt(REGRA.mmTalvez, 1), 'mm')}. O período (“mais entre 15h e 18h”) junta as horas com ${REGRA.probHoraChuvosa}% ou mais. A mesma regra roda aqui e no servidor que manda o aviso.`),
    credito(ctx)));

  return tela(ctx, 'guarda_chuva', 'Guarda-chuva', 'Lembrete de manhã', ...blocos);
}
