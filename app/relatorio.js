// Home Analysis — aba Relatório: o que aconteceu hoje, nos últimos 7 dias ou
// no mês, sempre comparado com o período anterior do mesmo tamanho.
// Em cima, os destaques (regras de resumo.js); embaixo, um bloco por projeto
// que a pessoa escolheu. Cada pessoa vê só o que pode ver (as mesmas regras
// dos projetos). Toda parte que vem de sensor diz se o dado é real ou
// fictício; toda porcentagem vem com os números de que ela saiu.

import { chipOrigem, fmt, comUnidade } from './graficos.js';
import { cartao, explicacao, PLANTAS } from './plantas.js';
import { porExtenso } from './plano.js';
import { duracaoTexto } from './vigia.js';
import { destaques, num, origensDoRelatorio, secoesEscolhidas, secoesVisiveis } from './resumo.js';

const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const NOMES_AVISO = {
  rega: 'Hora de regar', placa: 'Placa parou ou voltou', internet: 'Internet caiu', banho: 'Banho', sos: 'SOS',
  guarda_chuva: 'Guarda-chuva', teste: 'Teste', quarto: 'Chamada do quarto', encomenda: 'Encomendas', chegada: 'Chegadas',
  chuva: 'Chuva chegando', relatorio: 'Relatório', ar: 'CO₂ alto',
};
const CHAVE_PERIODO = 'ha.relatorio.periodo';

const linha = (ctx, r, v) => ctx.el('div', { class: 'linha-lista' }, ctx.el('span', {}, r), ctx.el('strong', {}, v));
// "1.437 de 1.441" (número completo) enquanto for legível; "2,5 milhões de 2,6 milhões" quando for grande
const par = (a, b) => (b < 100000 || porExtenso(a) === porExtenso(b) ? `${num(a)} de ${num(b)}` : `${porExtenso(a)} de ${porExtenso(b)}`);
const pct = (a, b, sufixo = '') => (b > 0
  ? `${fmt((100 * a) / b, (100 * a) / b > 99 && a < b ? 1 : 0)}%${sufixo} (${par(a, b)})`
  : '–');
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
const nomeDoMes = (mes) => new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`));

function lerPeriodo() {
  try { return localStorage.getItem(CHAVE_PERIODO); } catch { return null; }
}
function guardarPeriodo(p) {
  try { localStorage.setItem(CHAVE_PERIODO, p); } catch { /* sem armazenamento: tudo bem */ }
}

// alvo: 'hoje' | '7d' | 'AAAA-MM' | null (volta ao último que a pessoa usou)
export async function telaRelatorio(ctx, alvo) {
  const { el, sb, S } = ctx;
  const meses = mesesParaTras(4);
  let periodo;
  let mes = null;
  if (alvo === 'hoje' || alvo === '7d') periodo = alvo;
  else if (/^\d{4}-\d{2}$/.test(alvo || '')) { periodo = 'mes'; mes = alvo; }
  else {
    const ultimo = lerPeriodo();
    periodo = ['hoje', '7d', 'mes'].includes(ultimo) ? ultimo : 'hoje';
    if (periodo === 'mes') mes = meses[0];
  }
  guardarPeriodo(periodo);

  const [resp, pref] = await Promise.all([
    sb.rpc('resumo_periodo', { p_casa: S.casaId, p_periodo: periodo, p_mes: mes ? `${mes}-01` : null }),
    sb.from('preferencias_relatorio').select('secoes').eq('casa_id', S.casaId).maybeSingle(),
  ]);
  if (resp.error) {
    const semBanco = /resumo_periodo|function|schema/i.test(resp.error.message || '');
    return el('div', { class: 'tela' },
      el('header', { class: 'cabecalho' }, el('span'), el('h1', {}, 'Relatório'), el('span')),
      el('div', { class: 'conteudo' }, cartao(ctx, semBanco ? 'Falta atualizar o banco' : 'Não deu para carregar',
        explicacao(ctx, semBanco
          ? (ctx.ehDono() ? 'Rode supabase/015_relatorio_alertas.sql no SQL Editor do Supabase.' : 'Peça para o Cristiano atualizar o banco do app.')
          : (resp.error.message || '')))),
      ctx.nav('#/relatorio'));
  }
  const r = resp.data || {};
  const atual = r.atual;
  const s = atual?.secoes || {};
  const visiveis = secoesVisiveis(S.projetos);
  const escolhidas = secoesEscolhidas(S.projetos, pref.data?.secoes || null);
  const nomes = Object.fromEntries(Object.entries(PLANTAS).map(([k, p]) => [k, p.nome]));

  const blocos = [];
  // período: hoje · 7 dias · mês
  blocos.push(el('div', { class: 'abas periodos', role: 'tablist', 'aria-label': 'Período' },
    [['hoje', 'Hoje', '#/relatorio/hoje'], ['7d', '7 dias', '#/relatorio/7d'], ['mes', 'Mês', `#/relatorio/${meses[0]}`]].map(([v, rot, rota]) => el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(v === periodo), class: v === periodo ? 'ativa' : '', onclick: () => ctx.ir(rota),
    }, rot))));
  if (periodo === 'mes') {
    blocos.push(el('div', { class: 'abas meses', role: 'tablist', 'aria-label': 'Mês' }, meses.map((m) => el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(m === mes), class: m === mes ? 'ativa' : '', onclick: () => ctx.ir(`#/relatorio/${m}`),
    }, nomeDoMes(m)))));
  }
  blocos.push(el('div', {},
    el('h2', { class: 'sora', style: 'font-size:22px;margin:4px 0 0' }, r.rotulo || 'Relatório'),
    el('span', { class: 'mini' }, [atual?.casa, r.rotulo_anterior ? `comparado com ${r.rotulo_anterior}` : null].filter(Boolean).join(' · '))));

  const origens = origensDoRelatorio(s);
  if (origens.has('simulado')) {
    blocos.push(el('section', { class: `faixa-origem ${origens.size > 1 ? 'misto' : 'ficticio'}`, role: 'note' },
      el('strong', {}, origens.size > 1 ? 'Parte fictícia, parte real' : 'Sensores com dados fictícios'),
      el('span', {}, 'O que está marcado como fictício vem do simulador.')));
  }

  // destaques
  const comDados = Object.keys(s).filter((k) => escolhidas.has(k));
  const lista = destaques(atual, r.anterior, r.rotulo_anterior, nomes).filter((d) => escolhidas.has(d.secao));
  if (comDados.length) blocos.push(el('section', { class: 'card' },
    el('div', { class: 'linha-titulo' }, el('h2', { style: 'font-size:17px;margin:0' }, 'Destaques')),
    lista.length
      ? el('div', { class: 'lista-destaques' }, lista.map((d) => el('button', {
        type: 'button', class: `destaque ${d.nivel}`, onclick: () => ctx.ir(d.url),
      },
        el('span', { class: 'destaque-icone' }, ctx.icone(d.icone, { tam: 18 })),
        el('span', { class: 'destaque-texto' }, d.texto),
        d.ficticio ? chipOrigem('simulado', { pequeno: true }) : null)))
      : el('p', { class: 'texto-suave', style: 'margin:0' }, 'Nada que chame a atenção nos projetos escolhidos.'),
    el('span', { class: 'mini' }, 'Os destaques saem de regras sobre os números, comparando com o período anterior. Sem IA, por enquanto.')));

  // escolher projetos
  if (visiveis.length > 1) {
    blocos.push(el('button', { type: 'button', class: 'botao contorno', onclick: () => janelaEscolher(ctx, visiveis, escolhidas) },
      `Escolher projetos (${escolhidas.size} de ${visiveis.length})`));
  }

  if (!comDados.length) {
    blocos.push(cartao(ctx, 'Nada neste período', explicacao(ctx, periodo === 'hoje'
      ? 'Ainda não aconteceu nada hoje nos projetos escolhidos. Veja os últimos 7 dias.'
      : 'Sem dados dos projetos escolhidos neste período.')));
  }
  blocos.push(...blocosDasSecoes(ctx, s, escolhidas));
  return el('div', { class: 'tela' },
    el('header', { class: 'cabecalho' }, el('span'), el('h1', {}, 'Relatório'), el('span')),
    el('div', { class: 'conteudo' }, ...blocos),
    ctx.nav('#/relatorio'));
}

function janelaEscolher(ctx, visiveis, escolhidas) {
  const { el } = ctx;
  const marcadas = new Set(escolhidas);
  const fechar = () => fundo.remove();
  const caixas = visiveis.map((sec) => {
    const caixa = el('input', { type: 'checkbox', checked: marcadas.has(sec.chave), onchange: (e) => {
      if (e.target.checked) marcadas.add(sec.chave); else marcadas.delete(sec.chave);
    } });
    return el('label', { class: 'linha-escolha' }, caixa, el('span', {}, sec.nome));
  });
  const fundo = el('div', { class: 'janela-fundo', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Escolher projetos do relatório',
    onclick: (e) => { if (e.target === fundo) fechar(); } },
    el('div', { class: 'janela' },
      el('h2', { style: 'font-size:18px' }, 'Projetos no seu relatório'),
      el('span', { class: 'mini' }, 'Vale para você, em todos os seus aparelhos. Só aparecem os projetos que você pode ver.'),
      el('div', { class: 'lista escolhas' }, caixas),
      el('div', { class: 'botoes-janela' },
      el('button', { type: 'button', class: 'botao contorno', onclick: fechar }, 'Cancelar'),
      el('button', { type: 'button', class: 'botao', onclick: async () => {
        const secoes = visiveis.map((x) => x.chave).filter((k) => marcadas.has(k));
        if (!secoes.length) { ctx.toast('Escolha pelo menos um projeto.'); return; }
        try {
          ctx.ok(await ctx.sb.from('preferencias_relatorio').upsert({
            user_id: ctx.S.sessao.user.id, casa_id: ctx.S.casaId, secoes, atualizado_em: new Date().toISOString(),
          }));
          fechar();
          ctx.toast('Relatório atualizado.');
          ctx.render();
        } catch (e) { ctx.toast(e?.message || 'Não deu para salvar.'); }
      } }, 'Salvar'))));
  document.body.append(fundo);
}

// Um bloco por parte do relatório, só das escolhidas.
function blocosDasSecoes(ctx, s, escolhidas) {
  const { el } = ctx;
  const quer = (k) => s[k] && escolhidas.has(k);
  const blocos = [];
  if (quer('fora')) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Fora de casa'),
      el('div', { class: 'lista' }, linha(ctx, 'SOS', s.fora.sos ? `${s.fora.sos} (${s.fora.resolvidos} resolvidos)` : 'nenhum'))));
  }
  if (quer('quarto')) {
    const q = s.quarto;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Quarto'),
      el('div', { class: 'lista' },
        linha(ctx, 'Chamadas de ajuda', String(q.chamadas)),
        q.atendidas ? linha(ctx, 'Tempo até alguém ir', `${fmt(q.minutos_ate_atender, 1)} min em média`) : null)));
  }
  if (quer('plantas') && s.plantas.length) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Plantas'),
      s.plantas.map((p) => el('div', { class: 'bloco-relatorio' },
        el('div', { class: 'linha-entre' }, el('strong', {}, PLANTAS[p.projeto]?.nome || p.projeto), chipOrigem(p.origem, { pequeno: true })),
        el('div', { class: 'lista' },
          linha(ctx, 'Regas percebidas', `${p.regas} ${p.regas === 1 ? 'rega' : 'regas'}`),
          linha(ctx, 'Umidade do solo', `média ${fmt(p.media, 0)}% · de ${fmt(p.minimo, 0)}% a ${fmt(p.maximo, 0)}%`),
          p.limiar ? linha(ctx, `Abaixo do ponto de rega (${fmt(p.limiar, 0)}%)`, p.horas_abaixo > 0 ? duracaoTexto(p.horas_abaixo * 3600) : 'nunca') : null))),
      explicacao(ctx, 'Rega percebida: o solo subiu 8 pontos ou mais de uma leitura para a outra.')));
  }
  if (quer('estacao')) {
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
  if (quer('internet')) {
    const i = s.internet;
    const noAr = Math.max(0, i.horas_observadas - i.horas_fora);
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Internet', i.origem),
      el('div', { class: 'lista' },
        linha(ctx, 'No ar', i.horas_observadas >= 2
          ? `${pct(Math.round(noAr), Math.round(i.horas_observadas)).slice(0, -1)} horas)`
          : `${duracaoTexto(noAr * 3600)} de ${duracaoTexto(i.horas_observadas * 3600)}`),
        linha(ctx, 'Quedas de 15 min ou mais', `${i.quedas}${i.maior_s ? ` · a maior: ${duracaoTexto(i.maior_s)}` : ''}`),
        linha(ctx, 'Falhas curtas', String(i.curtas))),
      el('span', { class: 'mini' }, `Contado pela placa “${i.placa}”.`)));
  }
  if (quer('vigia') && s.vigia.length) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Placas'),
      s.vigia.map((v) => el('div', { class: 'bloco-relatorio' },
        el('div', { class: 'linha-entre' }, el('strong', {}, v.nome), chipOrigem(v.origem, { pequeno: true })),
        el('div', { class: 'lista' },
          linha(ctx, 'Leituras recebidas', pct(v.recebidas, v.esperadas)),
          linha(ctx, 'Vezes sem medir (energia)', v.buracos ? `${v.buracos} · ${duracaoTexto(v.minutos_sem_medir * 60)} no total` : 'nenhuma')))),
      explicacao(ctx, 'Sem medir = buraco nas leituras: a placa ficou sem energia ou travou (sem internet ela continua medindo e manda depois).')));
  }
  if (quer('ar')) {
    const a = s.ar;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Ar do quarto', a.origem),
      el('div', { class: 'lista' },
        linha(ctx, 'CO₂ médio', `${fmt(a.media, 0)} ppm`),
        linha(ctx, 'Pico', `${fmt(a.maximo, 0)} ppm`),
        linha(ctx, 'Acima de 1.000 ppm', a.horas_acima_1000 > 0 ? duracaoTexto(a.horas_acima_1000 * 3600) : 'nunca'),
        linha(ctx, 'Acima de 1.400 ppm', a.horas_acima_1400 > 0 ? duracaoTexto(a.horas_acima_1400 * 3600) : 'nunca'))));
  }
  if (quer('banho')) {
    const b = s.banho;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Banho'),
      el('div', { class: 'lista' },
        linha(ctx, 'Banhos na casa', `${b.banhos} · ${fmt(b.minutos_medio, 0)} min em média`),
        linha(ctx, 'Chuveiro ligado', duracaoTexto(b.horas_total * 3600)),
        b.por_tempo ? linha(ctx, 'Encerrados pelo tempo', String(b.por_tempo)) : null,
        linha(ctx, 'Você', b.voce?.banhos ? `${b.voce.banhos} ${b.voce.banhos === 1 ? 'banho' : 'banhos'} · ${fmt(b.voce.minutos_medio, 0)} min em média` : 'nenhum')),
      el('span', { class: 'mini' }, 'Da casa só aparece o total, sem dizer quem.')));
  }
  if (quer('encomendas')) {
    const e = s.encomendas;
    const comPrev = e.no_prazo + e.atrasadas;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Encomendas'),
      el('div', { class: 'lista' },
        linha(ctx, 'Chegaram', `${e.recebidas}${e.suas ? ` (${e.suas} suas)` : ''}`),
        comPrev ? linha(ctx, 'No prazo', pct(e.no_prazo, comPrev)) : null,
        e.sem_aviso ? linha(ctx, 'Fora da lista', String(e.sem_aviso)) : null)));
  }
  if (quer('guarda_chuva')) {
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Guarda-chuva'),
      el('div', { class: 'lista' }, linha(ctx, 'Dias com lembrete', `${s.guarda_chuva.dias} · ${s.guarda_chuva.leve} “leve” e ${s.guarda_chuva.talvez} “talvez”`))));
  }
  if (quer('avisos')) {
    const a = s.avisos;
    blocos.push(el('section', { class: 'card' }, titulo(ctx, 'Seus avisos'),
      el('div', { class: 'lista' },
        linha(ctx, 'No celular', a.total ? `${a.total} · ${pct(a.entregues, a.total, ' entregues')}` : 'nenhum'),
        a.so_app ? linha(ctx, 'Só no app', String(a.so_app)) : null,
        Object.entries(a.por_tipo || {}).sort((x, y) => y[1] - x[1]).map(([k, n]) => linha(ctx, NOMES_AVISO[k] || k, String(n))))));
  }
  return blocos;
}
