// Home Analysis — Vigia dos dispositivos e Monitor da internet.
// O Vigia olha cada placa: se está mandando, quantas leituras chegaram e os
// buracos (horas sem medir = faltou energia ou travou). A Internet usa o que
// a própria placa conta: há quanto tempo está sem falar com o app, o sinal
// do Wi-Fi e quanto demora cada envio.

import { grafico, chipOrigem, fmt, CORES } from './graficos.js';
import { cartao, explicacao, serie, haQuanto } from './plantas.js';

const HORA = 3600000;
const DIA = 24 * HORA;
const fmtDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const diaLocal = (t) => new Date(t - 3 * HORA).toISOString().slice(0, 10);
const horaLocal = (t) => new Date(t - 3 * HORA).getUTCHours();

export function duracaoTexto(seg) {
  const min = Math.round(Math.max(0, seg) / 60);
  if (seg < 90) return `${Math.round(Math.max(0, seg))} s`;
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60);
  return `${d} ${d === 1 ? 'dia' : 'dias'}${h ? ` e ${h} h` : ''}`;
}

function heroi(ctx, img, titulo, subtitulo) {
  const { el } = ctx;
  return el('section', { class: 'hero-planta' },
    el('button', { type: 'button', class: 'botao-icone claro voltar', 'aria-label': 'Voltar', onclick: () => ctx.ir('#/inicio') }, ctx.icone('voltar', { tam: 20 })),
    ctx.img3d(img, 150, 'position:absolute;right:6px;bottom:-6px'),
    el('div', { style: 'position:relative;z-index:1;max-width:62%' },
      el('span', { class: 'mini' }, subtitulo),
      el('h1', { class: 'sora', style: 'font-size:26px;margin:2px 0 0' }, titulo)));
}

const tela = (ctx, img, titulo, subtitulo, ...filhos) => ctx.el('div', { class: 'tela sem-nav' }, heroi(ctx, img, titulo, subtitulo),
  ctx.el('div', { class: 'conteudo', style: 'margin-top:14px' }, ...filhos));

const linha = (ctx, rotulo, valor) => ctx.el('div', { class: 'linha-lista' }, ctx.el('span', {}, rotulo), ctx.el('strong', {}, valor));

function faixaPlacas(ctx, placas) {
  const { el } = ctx;
  const origens = new Set(placas.map((p) => p.origem));
  if (!placas.length) return null;
  if (origens.size > 1) {
    return el('section', { class: 'faixa-origem misto', role: 'note' }, el('strong', {}, 'Placas reais e simuladas'),
      el('span', {}, 'Cada placa mostra se é real ou fictícia. As simuladas existem para testar o app.'));
  }
  return origens.has('simulado')
    ? el('section', { class: 'faixa-origem ficticio', role: 'note' }, el('strong', {}, 'Dados fictícios'),
      el('span', {}, 'Só há placa simulada por enquanto: quedas, sinal e atrasos abaixo são inventados pelo simulador (de propósito, para testar).'))
    : el('section', { class: 'faixa-origem real', role: 'note' }, el('strong', {}, 'Dados reais'), el('span', {}, 'Contados pelas placas de verdade.'));
}

async function erroOuSemAcesso(ctx, e, img, titulo, sub, nome) {
  const semBanco = /painel_|function|schema cache/i.test(e?.message || '');
  return tela(ctx, img, titulo, sub, cartao(ctx, semBanco ? 'Falta o SQL 013' : 'Sem acesso',
    explicacao(ctx, semBanco ? 'Rode supabase/013_avisos_estacao_vigia.sql no Supabase.' : `${nome} não está liberado para você nesta casa.`)));
}

// ---------------------------------------------------------------------------
// Tela: Vigia dos dispositivos
// ---------------------------------------------------------------------------
function estadoPlaca(p, agora) {
  if (!p.ativo) return { classe: 'neutro', texto: 'Pausada no app' };
  if (!p.ultimo_contato_em) return { classe: 'neutro', texto: 'Nunca mandou nada' };
  const sem = (agora - new Date(p.ultimo_contato_em).getTime()) / 1000;
  if (sem > p.limite_min * 60 || p.alerta_desde) {
    return { classe: 'alerta', texto: `Sem notícias há ${duracaoTexto(sem)}${p.alerta_desde ? ` · avisado às ${fmtHora.format(new Date(p.alerta_desde))}` : ''}` };
  }
  return { classe: 'ok', texto: `Funcionando · último contato ${haQuanto(p.ultimo_contato_em)}` };
}

// 7 linhas (dias) × 24 colunas (horas): verde = chegou tudo, claro = parte, vermelho = nada.
function faixaHoras(ctx, p, desde, agora) {
  const { el } = ctx;
  const esperadoHora = 3600 / p.intervalo_s;
  const criada = new Date(p.criado_em).getTime();
  const dias = new Map();
  p.horas.forEach((n, i) => {
    const t = desde + i * HORA;
    const d = diaLocal(t);
    if (!dias.has(d)) dias.set(d, { t, celulas: Array(24).fill(null) });
    let classe, dica;
    const parcial = t + HORA > agora;
    if (n === 0 && t + HORA <= criada) { classe = 'antes'; dica = 'antes da placa existir'; }
    else if (n >= esperadoHora * 0.9 || (parcial && n > 0)) { classe = 'cheia'; dica = `${n} leituras`; }
    else if (n > 0) { classe = 'parte'; dica = `${n} de ${Math.round(esperadoHora)} leituras`; }
    else if (parcial) { classe = 'agora'; dica = 'hora atual'; }
    else { classe = 'vazia'; dica = 'nenhuma leitura'; }
    dias.get(d).celulas[horaLocal(t)] = { classe, dica: `${fmtDia.format(t)} ${horaLocal(t)}h: ${dica}` };
  });
  return el('div', { class: 'faixa-horas', role: 'img', 'aria-label': `Leituras por hora nos últimos ${dias.size} dias` },
    el('div', { class: 'faixa-horas-linha cabeca' }, el('span', { class: 'dia' }), [0, 6, 12, 18].map((h) => el('span', { class: 'marca', style: `grid-column:${h + 2}` }, `${h}h`))),
    [...dias.values()].map((d) => el('div', { class: 'faixa-horas-linha' },
      el('span', { class: 'dia' }, fmtDia.format(d.t)),
      d.celulas.map((c) => el('span', { class: `celula ${c ? c.classe : 'fora'}`, title: c ? c.dica : '' })))),
    el('div', { class: 'faixa-horas-legenda' },
      [['cheia', 'chegou tudo'], ['parte', 'parte'], ['vazia', 'nada']].map(([c, r]) => el('span', {}, el('span', { class: `celula ${c}` }), r))));
}

function cartaoPlaca(ctx, p, painel, agora, sessoes = []) {
  const { el } = ctx;
  const est = estadoPlaca(p, agora);
  const desde = new Date(painel.desde).getTime();
  const pct = p.esperadas ? Math.min(100, (100 * p.recebidas) / p.esperadas) : null;
  const opcoes = [[null, `Automático (${p.origem === 'simulado' ? '3 h' : `${Math.max(30, Math.ceil((3 * p.intervalo_s) / 60))} min`})`], [15, '15 min'], [30, '30 min'], [60, '1 hora'], [120, '2 horas'], [180, '3 horas'], [360, '6 horas'], [720, '12 horas']];
  const atraso = p.atraso_s;
  const cabeca = [
    el('div', { class: 'linha-titulo' }, el('h2', { style: 'font-size:17px;margin:0' }, p.nome), chipOrigem(p.origem)),
    el('div', { class: `pilula-estado ${est.classe}` }, el('span', { class: 'ponto' }), est.texto),
    el('span', { class: 'mini' }, [p.firmware ? `Firmware ${p.firmware}` : null, `leitura a cada ${Math.round(p.intervalo_s / 60)} min`, p.modelo].filter(Boolean).join(' · ')),
  ];
  if (!p.ultimo_contato_em && !p.primeira) {
    return el('section', { class: 'card' }, ...cabeca,
      explicacao(ctx, 'Esperando a primeira leitura. Depois que a placa for ligada com o token dela, aparecem aqui as leituras hora a hora e os buracos.'));
  }
  return el('section', { class: 'card' },
    ...cabeca,
    faixaHoras(ctx, p, desde, agora),
    el('div', { class: 'lista' },
      pct !== null ? linha(ctx, `Leituras em ${painel.dias} dias`, `${fmt(pct, 0)}% das esperadas (${fmt(p.recebidas, 0)} de ${fmt(p.esperadas, 0)})`) : null,
      atraso && atraso.n && p.origem === 'real' ? linha(ctx, 'Tempo até chegar', `típico ${duracaoTexto(atraso.p50)} · 95% em até ${duracaoTexto(atraso.p95)}`) : null),
    p.buracos.length
      ? el('div', { class: 'lista' }, el('span', { class: 'mini', style: 'font-weight:600' }, 'Buracos (horas sem medir)'),
        p.buracos.slice(0, 5).map((b) => {
          const vivo = sessoes.find((x) => x.dispositivo_id === p.id && new Date(x.inicio).getTime() < new Date(b.ate).getTime() && new Date(x.fim).getTime() > new Date(b.de).getTime());
          return linha(ctx, `${fmtDiaHora.format(new Date(b.de))} → ${fmtHora.format(new Date(b.ate))}`,
            vivo ? `${duracaoTexto(b.min * 60)} · modo ao vivo (${vivo.motivo === 'wifi' ? 'mapa do Wi-Fi' : 'montagem'})` : duracaoTexto(b.min * 60));
        }))
      : el('span', { class: 'mini' }, 'Nenhum buraco: a placa mediu o tempo todo.'),
    p.origem === 'simulado' ? explicacao(ctx, 'Placa simulada: o simulador roda pelo GitHub a cada ~30 minutos e às vezes atrasa, então as leituras chegam em lotes. Por isso o aviso de placa parada só sai depois de 3 horas sem dados.') : null,
    painel.pode_editar ? el('label', { class: 'campo' },
      el('span', {}, 'Avisar se ficar sem notícias por'),
      el('select', {
        class: 'input', onchange: async (e) => {
          const v = e.target.value === '' ? null : Number(e.target.value);
          ctx.ok(await ctx.sb.rpc('definir_aviso_placa', { p_dispositivo: p.id, p_minutos: v }));
          ctx.toast('Aviso da placa atualizado.');
          ctx.render();
        },
      }, opcoes.map(([v, r]) => el('option', { value: v ?? '', selected: (p.avisar_apos_min ?? null) === v }, r)))) : null);
}

export async function telaVigia(ctx) {
  const { el } = ctx;
  let painel;
  try {
    painel = ctx.ok(await ctx.sb.rpc('painel_vigia', { p_casa: ctx.S.casaId, p_dias: 7 }));
  } catch (e) {
    return erroOuSemAcesso(ctx, e, 'vigia', 'Vigia dos dispositivos', 'Placas, energia e avisos', 'O Vigia');
  }
  const agora = Date.now();
  const placas = painel.placas || [];
  // sessões do modo ao vivo (SQL 014): as leituras delas ficam fora do histórico
  const sessoes = await ctx.sb.rpc('sessoes_ao_vivo_casa', { p_casa: ctx.S.casaId, p_desde: painel.desde }).then((r) => (r.error ? [] : r.data || []));
  if (!placas.length) {
    return tela(ctx, 'vigia', 'Vigia dos dispositivos', 'Placas, energia e avisos',
      cartao(ctx, 'Nenhuma placa ainda', explicacao(ctx, 'Quando houver placas cadastradas (reais ou simuladas), aqui aparece se cada uma está mandando dados.'),
        ctx.ehDono() ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir('#/placas') }, 'Cadastrar placa') : null));
  }
  return tela(ctx, 'vigia', 'Vigia dos dispositivos', 'Placas, energia e avisos',
    faixaPlacas(ctx, placas),
    ...placas.map((p) => cartaoPlaca(ctx, p, painel, agora, sessoes)),
    cartao(ctx, 'Como o vigia sabe o que aconteceu',
      explicacao(ctx, 'Sem internet, a placa continua medindo e guarda as leituras (até 7 dias); quando a conexão volta, manda tudo com a hora certa de cada medida. Então: buraco nas medidas = a placa ficou sem energia ou travou. Medidas completas que chegaram atrasadas = faltou internet. Quando uma placa para, sai um aviso; quando ela volta, outro, dizendo qual dos dois foi.'),
      ctx.S.projetos?.internet ? el('button', { type: 'button', class: 'link', style: 'align-self:flex-start', onclick: () => ctx.ir('#/internet') }, 'Ver o Monitor da internet') : null));
}

// ---------------------------------------------------------------------------
// Tela: Monitor da internet
// ---------------------------------------------------------------------------
function qualidadeSinal(dbm) {
  if (!Number.isFinite(dbm)) return '';
  if (dbm >= -55) return 'excelente';
  if (dbm >= -67) return 'bom';
  if (dbm >= -75) return 'razoável';
  if (dbm >= -85) return 'fraco';
  return 'muito fraco';
}

async function seriePorSensor(ctx, id, dias) {
  if (!id) return [];
  try { return await serie(ctx, id, dias, 60); } catch { return []; }
}

async function cartoesInternet(ctx, p, painel, agora) {
  const { el } = ctx;
  const [sinal, envio] = await Promise.all([seriePorSensor(ctx, p.sensores?.sinal_wifi, painel.dias), seriePorSensor(ctx, p.sensores?.latencia, painel.dias)]);
  const desde = Math.max(new Date(painel.desde).getTime(), p.observado_desde ? new Date(p.observado_desde).getTime() : agora);
  const janela = Math.max(1, (agora - desde) / 1000);
  const longas = p.quedas.reduce((s, q) => s + q.duracao_s, 0);
  const fora = longas + (p.curtas?.segundos || 0);
  const noAr = Math.max(0, 100 * (1 - fora / janela));
  const s24 = p.sinal_24h || {}, e24 = p.envio_24h || {};
  const blocos = [];
  blocos.push(el('section', { class: 'card' },
    el('div', { class: 'linha-titulo' }, el('h2', { style: 'font-size:17px;margin:0' }, p.nome), chipOrigem(p.origem)),
    p.observado_desde ? el('div', { class: 'destaque-linha' },
      el('strong', { class: 'sora', style: 'font-size:22px' }, `${fmt(noAr, noAr > 99 ? 1 : 0)}% no ar`),
      el('span', { class: 'texto-suave' }, ` (${duracaoTexto(Math.max(0, janela - fora))} de ${duracaoTexto(janela)})`)) : el('span', { class: 'mini' }, 'Esperando as primeiras leituras de conexão desta placa.'),
    p.observado_desde ? el('span', { class: 'texto-suave' },
      `Fora do ar por ${duracaoTexto(fora)}: ${p.quedas.length} ${p.quedas.length === 1 ? 'queda' : 'quedas'} de ${Math.round(painel.queda_min_s / 60)} min ou mais`
      + `${p.curtas?.n ? ` e ${p.curtas.n} ${p.curtas.n === 1 ? 'falha curta' : 'falhas curtas'} (${duracaoTexto(p.curtas.segundos)} somadas)` : ''}.`) : null,
    el('div', { class: 'lista' },
      s24.n ? linha(ctx, 'Sinal do Wi-Fi (24 h)', `${fmt(s24.mediana, 0)} dBm típico · ${qualidadeSinal(s24.mediana)}`) : null,
      e24.n ? linha(ctx, 'Tempo de cada envio (24 h)', `${fmt(e24.p50 / 1000, 1)} s típico · 95% em até ${fmt(e24.p95 / 1000, 1)} s`) : null)));

  if (p.quedas.length) {
    blocos.push(cartao(ctx, `Quedas de ${Math.round(painel.queda_min_s / 60)} minutos ou mais`,
      el('div', { class: 'lista' }, p.quedas.slice(0, 8).map((q) => el('div', { class: 'linha-lista', style: 'align-items:flex-start' },
        el('span', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
          el('span', {}, `${fmtDiaHora.format(new Date(q.inicio))} → ${fmtHora.format(new Date(q.fim))}`),
          el('span', { class: 'mini' }, `${q.com_wifi ? 'Wi-Fi ligado: caiu a internet' : 'sem Wi-Fi: roteador desligado ou longe'} · ${q.leituras} ${q.leituras === 1 ? 'leitura guardada' : 'leituras guardadas'}`)),
        el('strong', {}, duracaoTexto(q.duracao_s))))),
      explicacao(ctx, 'Início e fim são estimativas: a placa só tenta a cada intervalo, então a queda começou e terminou no meio de um intervalo.')));
  }

  if (sinal.length) {
    blocos.push(cartao(ctx, 'Sinal do Wi-Fi',
      grafico({
        titulo: 'Sinal do Wi-Fi', altura: 180, unidade: 'dBm', decimais: 0,
        series: [{ nome: 'Sinal (média da hora)', pontos: sinal.map((x) => [x.t, x.y]), cor: CORES.umid, origem: p.origem, unidade: 'dBm' }],
        faixas: [{ pontos: sinal.map((x) => [x.t, x.min, x.max]), cor: CORES.umid, nome: 'Mínimo e máximo da hora' }],
        linhasH: [{ y: -67, rotulo: 'bom', cor: '#2F7D52' }, { y: -80, rotulo: 'fraco', cor: '#C2532B' }],
        resumo: 'Força do sinal do Wi-Fi medida pela placa em cada hora.',
      }),
      explicacao(ctx, 'dBm é uma escala de força do sinal: mais perto de zero é mais forte. Acima de −67 dBm é bom; abaixo de −80 dBm a placa começa a perder conexão. Paredes, micro-ondas ligado e muita gente usando a rede baixam o sinal.')));
  }
  if (envio.length) {
    blocos.push(cartao(ctx, 'Tempo de cada envio',
      grafico({
        titulo: 'Tempo de cada envio', altura: 170, unidade: 's', decimais: 1,
        series: [{ nome: 'Duração do envio', pontos: envio.map((x) => [x.t, x.y / 1000]), cor: CORES.press, origem: p.origem, unidade: 's', decimais: 1 }],
        resumo: 'Quanto demorou cada envio da placa para o app.',
      }),
      explicacao(ctx, 'Quanto a placa leva para entregar as leituras, do começo da conexão à resposta do app. Perto de 1 segundo é normal no ESP32 (a conexão segura, com criptografia, é a parte mais demorada); picos mostram a internet lenta naquela hora.')));
  }
  return blocos;
}

export async function telaInternet(ctx) {
  const { el } = ctx;
  let painel;
  try {
    painel = ctx.ok(await ctx.sb.rpc('painel_internet', { p_casa: ctx.S.casaId, p_dias: 7 }));
  } catch (e) {
    return erroOuSemAcesso(ctx, e, 'internet', 'Monitor da internet', 'Quedas, Wi-Fi e velocidade', 'O Monitor da internet');
  }
  const agora = Date.now();
  const placas = painel.placas || [];
  const blocos = [];
  for (const p of placas) blocos.push(...await cartoesInternet(ctx, p, painel, agora));
  return tela(ctx, 'internet', 'Monitor da internet', 'Quedas, Wi-Fi e velocidade',
    faixaPlacas(ctx, placas),
    ...(blocos.length ? blocos : [cartao(ctx, 'Nenhuma placa ainda', explicacao(ctx, 'O monitor usa as placas da casa como sensores de internet. Quando houver uma placa mandando dados, aparece aqui.'))]),
    cartao(ctx, 'Como a placa mede a internet',
      explicacao(ctx, 'Junto de cada leitura, a placa manda três números sobre ela mesma: a força do sinal do Wi-Fi, quanto demorou o último envio e há quantos segundos não consegue falar com o app. Se o Wi-Fi está ligado mas o app não responde, quem caiu foi a internet (ou o servidor); se nem o Wi-Fi aparece, foi a rede da casa. Como a placa guarda as leituras sem internet, nada se perde.')));
}

