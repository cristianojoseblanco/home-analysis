// Home Analysis — Estação do tempo e Lembrete de guarda-chuva.
// A estação usa os sensores de ar que já estão na placa das plantas
// (BME280: temperatura, umidade e pressão; BH1750: luz) e compara com a
// previsão do Open-Meteo para a casa. O guarda-chuva usa só a previsão.

import { grafico, barras, chipOrigem, fmt, comUnidade, CORES } from './graficos.js';
import { previsaoHoraria, CREDITO, descreverCodigo } from './previsao.js';
import { miniCard, cartao, explicacao, serie, haQuanto } from './plantas.js';
import { LUX_POR_WM2 } from './ciencia.js';
import {
  pontoDeOrvalho, nivelDoMar, tendencia3h, zambretti, detectarFrentes, perfilMare, compararSeries, solPorHora, METROS_POR_HPA,
} from './atmosfera.js';
import { decidirGuardaChuva, decidirChuvaChegando, diaLocal, horaLocal, REGRA, REGRA_CHUVA } from './guarda_chuva.js';
import { cartaoOficiais } from './oficiais.js';

const HORA = 3600000;
const DIA = 24 * HORA;
const fmtDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const fmtSemana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit' });
const GRANDEZAS = ['temperatura', 'umidade_ar', 'pressao', 'luz'];
const sinal = (x, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${fmt(Math.abs(x), d)}`;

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
  const rodape = el('span', { class: 'mini-faixa' }, `Sensores da ${placas} · última leitura ${haQuanto(ultima)}. A previsão do Open-Meteo é sempre real.`);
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
// Tela: Estação do tempo
// ---------------------------------------------------------------------------
export async function telaEstacao(ctx) {
  const { el } = ctx;
  let painel;
  try {
    painel = ctx.ok(await ctx.sb.rpc('painel_estacao', { p_casa: ctx.S.casaId }));
  } catch (e) {
    const semBanco = /painel_estacao|function|schema cache/i.test(e?.message || '');
    return tela(ctx, 'estacao', 'Estação do tempo', 'Pressão, frentes e maré',
      cartao(ctx, semBanco ? 'Falta o SQL 013' : 'Sem acesso',
        explicacao(ctx, semBanco ? 'Rode supabase/013_avisos_estacao_vigia.sql no Supabase.' : 'A Estação do tempo não está liberada para você nesta casa.')));
  }
  const esc = escolher(painel.sensores || []);
  if (!GRANDEZAS.some((g) => esc[g]?.ultima)) {
    return tela(ctx, 'estacao', 'Estação do tempo', 'Pressão, frentes e maré',
      cartao(ctx, 'Ainda sem sensores de ar',
        explicacao(ctx, 'A estação usa o BME280 (temperatura, umidade e pressão) e o BH1750 (luz) da placa das plantas. Assim que uma placa com eles mandar leituras, os números aparecem aqui.'),
        ctx.ehDono() ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir('#/placas') }, 'Configurar placas') : null));
  }

  const casa = ctx.casa() || {};
  const temLocal = Number.isFinite(Number(casa.latitude)) && casa.latitude !== null;
  const [press, temp, umid, luz, prev] = await Promise.all([
    serie(ctx, esc.pressao?.id, 14, 60), serie(ctx, esc.temperatura?.id, 14, 60),
    serie(ctx, esc.umidade_ar?.id, 14, 60), serie(ctx, esc.luz?.id, 14, 60),
    temLocal ? previsaoHoraria(Number(casa.latitude), Number(casa.longitude)).catch(() => null) : Promise.resolve(null),
  ]);
  const agora = Date.now();
  const blocos = [faixaEstacao(ctx, esc)];

  // 1. Agora -----------------------------------------------------------------
  const u = (g) => esc[g]?.ultima || null;
  const t0 = u('temperatura')?.valor, ur0 = u('umidade_ar')?.valor, p0 = u('pressao')?.valor, l0 = u('luz')?.valor;
  const orvalho = pontoDeOrvalho(t0, ur0);
  const altitude = prev?.elevacao ?? 760;
  const pMar = nivelDoMar(p0, altitude, t0);
  blocos.push(cartao(ctx, 'Agora',
    el('div', { class: 'grade-mini' },
      Number.isFinite(t0) ? miniCard(ctx, { titulo: 'Temperatura', valor: fmt(t0, 1), unidade: '°C', origem: esc.temperatura.origem, cor: CORES.temp }) : null,
      Number.isFinite(ur0) ? miniCard(ctx, { titulo: 'Umidade do ar', valor: fmt(ur0, 0), unidade: '%', origem: esc.umidade_ar.origem, cor: CORES.umid }) : null,
      Number.isFinite(orvalho) ? miniCard(ctx, { titulo: 'Ponto de orvalho', valor: fmt(orvalho, 1), unidade: '°C', detalhe: orvalho > 20 ? 'abafado' : orvalho < 10 ? 'ar seco' : 'confortável', origem: esc.umidade_ar.origem }) : null,
      Number.isFinite(p0) ? miniCard(ctx, { titulo: 'Pressão na casa', valor: fmt(p0, 1), unidade: 'hPa', detalhe: Number.isFinite(pMar) ? `${fmt(pMar, 1)} hPa ao nível do mar` : null, origem: esc.pressao.origem, cor: CORES.press }) : null,
      Number.isFinite(l0) ? miniCard(ctx, { titulo: 'Luz', valor: fmt(l0, 0), unidade: 'lx', detalhe: `≈ ${fmt(l0 / LUX_POR_WM2, 0)} W/m² de sol`, origem: esc.luz.origem, cor: CORES.luz }) : null),
    explicacao(ctx, `Ponto de orvalho: a temperatura em que o ar começaria a formar gotas. Pressão ao nível do mar: a da casa corrigida pela altitude (${fmt(altitude, 0)} m${prev?.elevacao ? ', do Open-Meteo' : ', aproximada'}), a que aparece nos mapas do tempo.`)));

  // 2. Pressão e frentes ------------------------------------------------------
  if (press.length > 24) {
    const tend = tendencia3h(press);
    const frentes = detectarFrentes(press, temp, umid);
    const mare = perfilMare(press);
    const desde7 = agora - 7 * DIA;
    // previsão da pressão para os próximos 3 dias, no nível da placa
    let futura = null, ajuste = null;
    if (prev?.pressaoSup?.length) {
      const c = compararSeries(press.filter((p) => p.t >= desde7), { t: prev.t, v: prev.pressaoSup });
      if (c.n >= 24) {
        ajuste = c.vies;
        futura = prev.t.map((t, i) => [t, prev.pressaoSup[i] + c.vies]).filter(([t, y]) => t > agora - HORA && t < agora + 3 * DIA && Number.isFinite(y));
      }
    }
    const series = [{ nome: 'Pressão na placa', pontos: pontos(press.filter((p) => p.t >= desde7)), cor: CORES.press, origem: esc.pressao.origem, unidade: 'hPa', decimais: 1 }];
    if (futura?.length) series.push({ nome: 'Previsão (ajustada à placa)', pontos: futura, cor: CORES.previsao, tracejada: true, unidade: 'hPa', decimais: 1 });
    const quedaPrevista = futura?.length ? Math.min(...futura.map(([, y]) => y)) - futura[0][1] : 0;
    const semMare = tend && mare ? tend.dp - (mare.ajuste(horaLocal(tend.ate)) - mare.ajuste(horaLocal(tend.de))) : null;
    blocos.push(cartao(ctx, 'Pressão e frentes',
      tend ? el('div', { class: 'destaque-linha' },
        el('strong', { class: 'sora', style: 'font-size:20px' }, `${sinal(tend.dp)} hPa em 3 h`),
        el('span', {}, ` · ${tend.texto}`)) : null,
      tend && semMare !== null ? explicacao(ctx, `Sem a maré atmosférica (que sozinha move a pressão até ~2 hPa ao longo do dia), a mudança seria de ${sinal(semMare)} hPa.`) : null,
      grafico({
        titulo: 'Pressão: 7 dias e a previsão', series, altura: 200, unidade: 'hPa', decimais: 1,
        marcasV: [...frentes.filter((f) => f.t >= desde7).map((f) => ({ t: f.t, rotulo: 'frente fria', cor: CORES.umid })), ...(futura?.length ? [{ t: agora, rotulo: 'agora', cor: '#1C1A20' }] : [])],
        resumo: 'Pressão dos últimos 7 dias, com as frentes frias marcadas e a previsão dos próximos 3 dias.',
      }),
      frentes.length
        ? el('div', { class: 'lista' }, frentes.slice().reverse().slice(0, 4).map((f) => linha(ctx, `${fmtDiaHora.format(f.t)}h`,
          `pressão +${fmt(f.subida, 1)} hPa · orvalho ${Number.isFinite(f.quedaOrvalho) ? sinal(f.quedaOrvalho) : '–'} °C · ${Number.isFinite(f.quedaT) ? sinal(f.quedaT) : '–'} °C`)))
        : explicacao(ctx, 'Nenhuma frente fria nos últimos 14 dias.'),
      futura?.length && quedaPrevista <= -3 ? el('p', { class: 'aviso-suave' }, `A previsão mostra a pressão caindo ${fmt(-quedaPrevista, 1)} hPa nos próximos dias: pode vir uma frente.`) : null,
      explicacao(ctx, 'Frente fria provável quando a pressão chega a um fundo e sobe pelo menos 3 hPa em 36 horas e o ar fica mais seco (ponto de orvalho pelo menos 1 °C mais baixo no dia seguinte). É o ar frio e seco que vem do sul empurrando o ar quente.'),
      ajuste !== null ? explicacao(ctx, `A previsão do modelo foi deslocada ${sinal(ajuste)} hPa para casar com a placa (diferença média dos últimos 7 dias). Cada 1 hPa equivale a uns ${fmt(METROS_POR_HPA, 0)} m de altura, e o BME280 erra até ±1 hPa.`) : null));

    // 3. Maré atmosférica -----------------------------------------------------
    if (mare) {
      const medidos = mare.medio.map((v, h) => [h * HORA, v]).filter(([, v]) => Number.isFinite(v));
      const curva = Array.from({ length: 49 }, (_, i) => [i * HORA / 2, mare.ajuste(i / 2)]);
      const h2 = mare.s2.horasMax.map((h) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`);
      blocos.push(cartao(ctx, 'Maré atmosférica',
        el('div', { class: 'grade-mini' },
          miniCard(ctx, { titulo: 'Maré de 12 h (S2)', valor: fmt(mare.s2.amplitude, 2), unidade: 'hPa', detalhe: `máximos às ${h2.join(' e ')}`, origem: esc.pressao.origem }),
          miniCard(ctx, { titulo: 'Maré de 24 h (S1)', valor: fmt(mare.s1.amplitude, 2), unidade: 'hPa', detalhe: `máximo perto das ${Math.round(mare.s1.horaMax)}h`, origem: esc.pressao.origem })),
        grafico({
          titulo: 'O dia médio da pressão', eixoX: 'hora_do_dia', altura: 180, unidade: 'hPa', decimais: 2, xMin: 0, xMax: 24 * HORA,
          series: [
            { nome: 'Ajuste: 24 h + 12 h', pontos: curva, cor: CORES.modelo, unidade: 'hPa', decimais: 2, espessura: 1.5, semDica: true },
            { nome: 'Medido (média por hora)', pontos: medidos, cor: CORES.press, tipo: 'pontos', raio: 3.4, origem: esc.pressao.origem, unidade: 'hPa', decimais: 2 },
          ],
          linhasH: [{ y: 0, cor: '#B9B2AA' }],
          resumo: 'Pressão média de cada hora do dia, sem as frentes, com o ajuste de senos de 24 e 12 horas.',
        }),
        explicacao(ctx, `O Sol esquenta a atmosfera de um lado da Terra e isso cria ondas de pressão que dão a volta no planeta. Nos trópicos, a pressão sobe e desce duas vezes por dia, com máximos perto das 10h e das 22h e amplitude perto de 1 hPa. Conta feita com ${mare.horas} horas (${mare.dias} dias): a média móvel de 24 h tira as frentes, e senos de 24 h e 12 h são ajustados por mínimos quadrados (explicam ${fmt(100 * mare.explicado, 0)}% da variação que sobra).`),
        esc.pressao.origem === 'simulado' ? explicacao(ctx, 'Nos dados fictícios, a maré foi colocada de propósito pelo simulador. Com o sensor real, este cartão mostra se ela aparece de verdade aqui.') : null));
    }
  }

  // 4. Placa × previsão -------------------------------------------------------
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
    blocos.push(cartao(ctx, 'Placa × previsão',
      esc.temperatura ? grafico({
        titulo: 'Temperatura: placa e modelo', altura: 190, unidade: '°C', decimais: 1,
        series: [
          { nome: 'Placa', pontos: pontos(temp.filter((p) => p.t >= desde7)), cor: CORES.temp, origem: esc.temperatura.origem, unidade: '°C', decimais: 1 },
          { nome: 'Open-Meteo', pontos: modeloT, cor: CORES.tempo, tracejada: true, unidade: '°C', decimais: 1 },
        ],
        marcasV: [{ t: agora, rotulo: 'agora', cor: '#1C1A20' }],
        resumo: 'Temperatura medida pela placa nos últimos 7 dias e a do modelo do Open-Meteo, com os próximos 2 dias.',
      }) : null,
      el('div', { class: 'lista' },
        linhaStat('Temperatura', ct, '°C', 1), linhaStat('Umidade', cu, '%', 0), linhaStat('Pressão (no chão)', cp, 'hPa', 1)),
      explicacao(ctx, '“Em média” é quanto a placa marca a mais (+) ou a menos (−) que o modelo; “típico” é o quanto essa diferença varia de hora em hora; r perto de 1 quer dizer que sobem e descem juntos. A caixinha da placa esquenta no sol direto, por isso a temperatura da tarde costuma passar a do modelo.'),
      sol.length ? barras({
        titulo: 'Sol na varanda por hora', unidade: '%', decimais: 0, cor: CORES.luz, altura: 160, rotuloCada: 2,
        itens: sol.filter((x) => x.hora >= 6 && x.hora <= 18).map((x) => ({ rotulo: `${x.hora}h`, valor: Math.min(130, 100 * x.fracao), origem: esc.luz.origem, dica: `${x.hora}h: ${fmt(100 * x.fracao, 0)}% da luz do céu aberto (${x.n} dias)` })),
        resumo: 'Quanto da luz do sol disponível chega ao sensor em cada hora do dia.',
      }) : null,
      sol.length ? explicacao(ctx, 'Quanto da luz do céu (radiação do modelo) o sensor de luz enxerga em cada hora, nos últimos 7 dias. Perto de 100% = sol direto; perto de 0 = sombra. Mostra a que horas o sol bate na varanda.') : null));

    // 5. Próximos dias ---------------------------------------------------------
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
    const lista = [...dias.values()].filter((x) => Number.isFinite(x.max)).slice(0, 7);
    if (lista.length) {
      blocos.push(cartao(ctx, 'Próximos dias',
        el('div', { class: 'tabela-dias' }, lista.map((x, i) => el('div', { class: 'linha-dia' },
          el('span', { class: 'dia' }, i === 0 ? 'Hoje' : `${fmtSemana.format(x.t).replace('.', '')} ${fmtDia.format(x.t)}`),
          el('span', { class: 'tempo' }, descreverCodigo(x.cod)),
          el('span', { class: 'temps' }, `${fmt(x.min, 0)}° / ${fmt(x.max, 0)}°`),
          el('span', { class: `chuva${x.prob >= REGRA.probLeve ? ' forte' : ''}` }, `${fmt(x.prob, 0)}%${x.mm >= 0.5 ? ` · ${fmt(x.mm, 0)} mm` : ''}`)))),
        explicacao(ctx, 'Mínima e máxima do dia, e a maior chance de chuva entre as horas do dia (com a chuva somada, quando passa de meio milímetro).'),
        credito(ctx)));
    }
  } else {
    blocos.push(cartao(ctx, 'Placa × previsão',
      explicacao(ctx, temLocal ? 'Sem previsão do tempo agora (sem internet?). Tente de novo daqui a pouco.'
        : (ctx.ehAdmin() ? 'Defina a localização da casa em Perfil → Previsão do tempo para comparar a placa com o modelo e ver os próximos dias.'
          : 'Quando a localização da casa for definida, aparece aqui a comparação com a previsão.'))));
  }

  // 6. Placa × fontes oficiais (ERA5 e INMET) -----------------------------------
  blocos.push(await cartaoOficiais(ctx, { esc, temp, press, casa, altitude }));

  // 7. Zambretti (curiosidade) --------------------------------------------------
  const tend = press.length > 24 ? tendencia3h(press) : null;
  if (tend && Number.isFinite(pMar)) {
    const z = zambretti(pMar, tend.sentido, Number(new Intl.DateTimeFormat('en', { timeZone: 'America/Sao_Paulo', month: 'numeric' }).format(agora)));
    blocos.push(cartao(ctx, 'Previsão de bolso (1915)',
      el('div', { class: 'destaque-linha' }, el('span', { class: 'letra-zambretti' }, z.letra), el('strong', {}, z.texto)),
      explicacao(ctx, `O “Zambretti” era um disco de papelão vendido com barômetros: com a pressão ao nível do mar (${fmt(pMar, 0)} hPa), se ela sobe, cai ou fica estável (${tend.sentido === 'sobe' ? 'sobe' : tend.sentido === 'desce' ? 'cai' : 'estável'}) e a estação do ano, ele aponta uma das 26 letras. Acerta mais do que parece em lugares de clima temperado; aqui é só curiosidade — a previsão de verdade é a do Open-Meteo.`),
      esc.pressao.origem === 'simulado' ? el('span', { class: 'mini' }, chipOrigem('simulado', { pequeno: true }), ' feito com a pressão fictícia') : null));
  }

  return tela(ctx, 'estacao', 'Estação do tempo', 'Pressão, frentes e maré', ...blocos);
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
