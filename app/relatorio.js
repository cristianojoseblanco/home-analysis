// Home Analysis — relatório do mês da casa.
// Cada pessoa vê só o que pode ver (as mesmas regras dos projetos). Toda parte
// que vem de sensor diz se o dado é real ou fictício; toda porcentagem vem
// com os números de que ela saiu.

import { chipOrigem, fmt, comUnidade } from './graficos.js';
import { cartao, explicacao, PLANTAS } from './plantas.js';
import { porExtenso } from './plano.js';
import { duracaoTexto } from './vigia.js';

const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const NOMES_AVISO = {
  rega: 'Hora de regar', placa: 'Placa parou ou voltou', internet: 'Internet caiu', banho: 'Banho', sos: 'SOS',
  guarda_chuva: 'Guarda-chuva', teste: 'Teste', quarto: 'Chamada do quarto', encomenda: 'Encomendas', chegada: 'Chegadas',
  chuva: 'Chuva chegando', relatorio: 'Relatório', ar: 'CO₂ alto',
};

const linha = (ctx, r, v) => ctx.el('div', { class: 'linha-lista' }, ctx.el('span', {}, r), ctx.el('strong', {}, v));
const pct = (a, b) => (b > 0 ? `${fmt((100 * a) / b, (100 * a) / b > 99 ? 1 : 0)}% (${porExtenso(a)} de ${porExtenso(b)})` : '–');
const titulo = (ctx, texto, origem) => ctx.el('div', { class: 'linha-titulo' }, ctx.el('h2', { style: 'font-size:17px;margin:0' }, texto), origem ? chipOrigem(origem) : null);

function mesesParaTras(n) {
  const lista = [];
  const agora = new Date(Date.now() - 3 * 3600000);
  for (let k = 0; k < n; k++) {
    const d = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - k, 1));
    lista.push(d.toISOString().slice(0, 7));
  }
  return lista;
}

const nomeDoMes = (mes) => new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`));

export async function telaRelatorio(ctx, mesPedido) {
  const { el } = ctx;
  const meses = mesesParaTras(4);
  const mes = mesPedido && /^\d{4}-\d{2}$/.test(mesPedido) ? mesPedido : meses[1];
  let r;
  try {
    r = ctx.ok(await ctx.sb.rpc('relatorio_mes', { p_casa: ctx.S.casaId, p_mes: `${mes}-01` }));
  } catch (e) {
    const semBanco = /relatorio_mes|function|schema/i.test(e?.message || '');
    return el('div', { class: 'tela sem-nav' }, ctx.cabecalho('Relatório do mês', '#/perfil'),
      el('div', { class: 'conteudo' }, cartao(ctx, semBanco ? 'Falta o SQL 014' : 'Não deu para carregar',
        explicacao(ctx, semBanco ? 'Rode supabase/014_avisos_ao_vivo_ar_relatorio.sql no Supabase.' : (e?.message || '')))));
  }
  const s = r?.secoes || {};
  const blocos = [];
  blocos.push(el('div', { class: 'abas meses', role: 'tablist' }, meses.map((m) => el('button', {
    type: 'button', role: 'tab', 'aria-selected': String(m === mes), class: m === mes ? 'ativa' : '',
    onclick: () => ctx.ir(`#/relatorio/${m}`),
  }, nomeDoMes(m).replace(/ de \d{4}$/, '')))));
  blocos.push(el('div', {},
    el('h2', { class: 'sora', style: 'font-size:22px;margin:4px 0 0' }, `${nomeDoMes(mes).replace(/^./, (c) => c.toUpperCase())}`),
    el('span', { class: 'mini' }, `${r?.casa || ''}${r && !r.completo ? ' · mês em andamento (até agora)' : ''}`)));

  const temSensor = ['plantas', 'estacao', 'internet', 'vigia', 'ar'].some((k) => s[k]);
  const origens = new Set([
    ...(s.plantas || []).map((p) => p.origem), ...Object.values(s.estacao || {}).map((x) => x.origem),
    s.internet?.origem, ...(s.vigia || []).map((v) => v.origem), s.ar?.origem,
  ].filter(Boolean));
  if (temSensor && origens.has('simulado')) {
    blocos.push(el('section', { class: `faixa-origem ${origens.size > 1 ? 'misto' : 'ficticio'}`, role: 'note' },
      el('strong', {}, origens.size > 1 ? 'Parte fictícia, parte real' : 'Sensores com dados fictícios'),
      el('span', {}, 'As partes marcadas como fictícias vêm do simulador. O aviso do dia 1 só conta números reais.')));
  }

  if (s.plantas?.length) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Plantas'),
      s.plantas.map((p) => el('div', { class: 'bloco-relatorio' },
        el('div', { class: 'linha-entre' }, el('strong', {}, PLANTAS[p.projeto]?.nome || p.projeto), chipOrigem(p.origem, { pequeno: true })),
        el('div', { class: 'lista' },
          linha(ctx, 'Regas percebidas', `${p.regas} ${p.regas === 1 ? 'rega' : 'regas'}`),
          linha(ctx, 'Umidade do solo', `média ${fmt(p.media, 0)}% · de ${fmt(p.minimo, 0)}% a ${fmt(p.maximo, 0)}%`),
          p.limiar ? linha(ctx, `Abaixo do ponto de rega (${fmt(p.limiar, 0)}%)`, p.horas_abaixo > 0 ? duracaoTexto(p.horas_abaixo * 3600) : 'nunca') : null))),
      explicacao(ctx, 'Rega percebida: o solo subiu 8 pontos ou mais de uma leitura para a outra.')));
  }
  if (s.estacao) {
    const e = s.estacao;
    const g = (k, rotulo, un, casas) => e[k] ? el('div', { class: 'bloco-relatorio' },
      el('div', { class: 'linha-entre' }, el('strong', {}, rotulo), chipOrigem(e[k].origem, { pequeno: true })),
      el('div', { class: 'lista' },
        linha(ctx, 'Média', comUnidade(fmt(e[k].media, casas), un)),
        linha(ctx, 'Mínima', `${comUnidade(fmt(e[k].minimo.valor, casas), un)} · ${fmtDiaHora.format(new Date(e[k].minimo.em))}`),
        linha(ctx, 'Máxima', `${comUnidade(fmt(e[k].maximo.valor, casas), un)} · ${fmtDiaHora.format(new Date(e[k].maximo.em))}`))) : null;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Estação do tempo'),
      g('temperatura', 'Temperatura', '°C', 1), g('umidade_ar', 'Umidade do ar', '%', 0), g('pressao', 'Pressão', 'hPa', 1)));
  }
  if (s.internet) {
    const i = s.internet;
    const noAr = Math.max(0, i.horas_observadas - i.horas_fora);
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Internet', i.origem),
      el('div', { class: 'lista' },
        linha(ctx, 'No ar', pct(Math.round(noAr), Math.round(i.horas_observadas)).replace(')', ' horas)')),
        linha(ctx, 'Quedas de 15 min ou mais', `${i.quedas}${i.maior_s ? ` · a maior: ${duracaoTexto(i.maior_s)}` : ''}`),
        linha(ctx, 'Falhas curtas', String(i.curtas))),
      el('span', { class: 'mini' }, `Contado pela placa “${i.placa}”.`)));
  }
  if (s.vigia?.length) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Placas'),
      s.vigia.map((v) => el('div', { class: 'bloco-relatorio' },
        el('div', { class: 'linha-entre' }, el('strong', {}, v.nome), chipOrigem(v.origem, { pequeno: true })),
        el('div', { class: 'lista' },
          linha(ctx, 'Leituras recebidas', pct(v.recebidas, v.esperadas)),
          linha(ctx, 'Vezes sem medir (energia)', v.buracos ? `${v.buracos} · ${duracaoTexto(v.minutos_sem_medir * 60)} no total` : 'nenhuma')))),
      explicacao(ctx, 'Sem medir = buraco nas leituras: a placa ficou sem energia ou travou (sem internet ela continua medindo e manda depois).')));
  }
  if (s.ar) {
    const a = s.ar;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Ar do quarto', a.origem),
      el('div', { class: 'lista' },
        linha(ctx, 'CO₂ médio', `${fmt(a.media, 0)} ppm`),
        linha(ctx, 'Pico', `${fmt(a.maximo, 0)} ppm`),
        linha(ctx, 'Acima de 1.000 ppm', a.horas_acima_1000 > 0 ? duracaoTexto(a.horas_acima_1000 * 3600) : 'nunca'),
        linha(ctx, 'Acima de 1.400 ppm', a.horas_acima_1400 > 0 ? duracaoTexto(a.horas_acima_1400 * 3600) : 'nunca'))));
  }
  if (s.banho) {
    const b = s.banho;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Banho'),
      el('div', { class: 'lista' },
        linha(ctx, 'Banhos na casa', `${b.banhos} · ${fmt(b.minutos_medio, 0)} min em média`),
        linha(ctx, 'Chuveiro ligado no mês', duracaoTexto(b.horas_total * 3600)),
        b.por_tempo ? linha(ctx, 'Encerrados pelo tempo', String(b.por_tempo)) : null,
        linha(ctx, 'Você', b.voce?.banhos ? `${b.voce.banhos} ${b.voce.banhos === 1 ? 'banho' : 'banhos'} · ${fmt(b.voce.minutos_medio, 0)} min em média` : 'nenhum')),
      el('span', { class: 'mini' }, 'Da casa só aparece o total, sem dizer quem.')));
  }
  if (s.encomendas) {
    const e = s.encomendas;
    const comPrev = e.no_prazo + e.atrasadas;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Encomendas'),
      el('div', { class: 'lista' },
        linha(ctx, 'Chegaram', `${e.recebidas}${e.suas ? ` (${e.suas} suas)` : ''}`),
        comPrev ? linha(ctx, 'No prazo', pct(e.no_prazo, comPrev)) : null,
        e.sem_aviso ? linha(ctx, 'Fora da lista', String(e.sem_aviso)) : null)));
  }
  if (s.quarto) {
    const q = s.quarto;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Quarto'),
      el('div', { class: 'lista' },
        linha(ctx, 'Chamadas de ajuda', String(q.chamadas)),
        q.atendidas ? linha(ctx, 'Tempo até alguém ir', `${fmt(q.minutos_ate_atender, 1)} min em média`) : null)));
  }
  if (s.fora) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Fora de casa'),
      el('div', { class: 'lista' }, linha(ctx, 'SOS', s.fora.sos ? `${s.fora.sos} (${s.fora.resolvidos} resolvidos)` : 'nenhum'))));
  }
  if (s.guarda_chuva) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Guarda-chuva'),
      el('div', { class: 'lista' }, linha(ctx, 'Dias com lembrete', `${s.guarda_chuva.dias} · ${s.guarda_chuva.leve} “leve” e ${s.guarda_chuva.talvez} “talvez”`))));
  }
  if (s.avisos) {
    const a = s.avisos;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Seus avisos'),
      el('div', { class: 'lista' },
        linha(ctx, 'Recebidos', pct(a.entregues, a.total).replace(/^/, '').replace('%', '% entregues')),
        Object.entries(a.por_tipo || {}).sort((x, y) => y[1] - x[1]).map(([k, n]) => linha(ctx, NOMES_AVISO[k] || k, String(n))))));
  }
  if (!Object.keys(s).length) blocos.push(cartao(ctx, 'Nada neste mês', explicacao(ctx, 'Sem dados dos projetos que você vê neste mês.')));
  return el('div', { class: 'tela sem-nav' }, ctx.cabecalho('Relatório do mês', '#/perfil'), el('div', { class: 'conteudo' }, ...blocos));
}
