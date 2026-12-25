// Home Analysis — páginas das plantas (visão geral + Ciência) e tela de Placas.
// Dado fictício (do simulador) e dado real (do ESP32) aparecem sempre
// identificados: faixa no topo, selo em cada número, linha tracejada e marca
// d'água nos gráficos.

import { grafico, barras, chipOrigem, fmt, comUnidade, CORES } from './graficos.js';
import {
  dePontos, analisarSolo, secagemPorHora, luzDiaria, vpd, mareAtmosferica, qualidade, faixaDoModelo,
  valorModelo, diaLocal, horaLocal, FATOR_PPFD_SOL, DRENAGEM_H, preverComTempo, valorComTempo, demandaPorDia, mediana,
} from './ciencia.js';
import { previsaoHoraria, CREDITO } from './previsao.js';

const MIN = 60000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

// ---------------------------------------------------------------------------
// As plantas
// ---------------------------------------------------------------------------
// limiar e encharcado: em % do sensor (0% = seco no ar, 100% = na água).
// São pontos de partida: dá para ajustar observando a planta.
export const PLANTAS = {
  cacto: {
    nome: 'Cacto', artigo: 'o', cientifico: 'família Cactaceae', img: 'cacto', limiar: 15, encharcado: 80,
    dli: { minimo: 6, ideal: 12 },
    dicas: [
      'Regue só quando o solo secar quase todo. No verão, isso costuma dar a cada 10 a 15 dias.',
      'Sol direto pela manhã faz bem. Com pouca luz o cacto fica esticado e pálido.',
      'Vaso com furo e terra arenosa: água parada apodrece a raiz.',
    ],
  },
  babosa: {
    nome: 'Babosa', artigo: 'a', cientifico: 'Aloe vera', img: 'babosa', limiar: 20, encharcado: 80,
    dli: { minimo: 6, ideal: 10 },
    dicas: [
      'Regue quando o solo secar bem: a própria folha guarda água.',
      'Gosta de sol ou de luz bem forte.',
      'Folha fina e mole costuma ser excesso de água ou falta de luz.',
    ],
  },
  erva_baleeira: {
    nome: 'Erva-baleeira', artigo: 'a', cientifico: 'Varronia curassavica', img: 'erva_baleeira', limiar: 35, encharcado: 85,
    dli: { minimo: 8, ideal: 15 },
    dicas: [
      'Gosta de solo úmido, mas sem encharcar: regue quando a superfície secar.',
      'Pleno sol ou meia-sombra.',
      'Uma poda leve depois da floração estimula ramos novos.',
    ],
  },
};

const ROTULO_GRANDEZA = { umidade_solo: 'Solo', temperatura: 'Temperatura', umidade_ar: 'Umidade do ar', pressao: 'Pressão', luz: 'Luz' };
const DECIMAIS = { umidade_solo: 0, temperatura: 1, umidade_ar: 0, pressao: 1, luz: 0, sinal_wifi: 0, latencia: 0, sem_rede: 0, co2: 0 };
const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const fmtSemana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit' });
const fmtDiaSemana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
const nomeDia = (t) => fmtDiaSemana.format(t).replace('.', '');

export function haQuanto(iso, agora = Date.now()) {
  if (!iso) return 'nunca';
  const min = Math.max(0, Math.round((agora - new Date(iso).getTime()) / MIN));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`;
  return `em ${fmtDiaHora.format(new Date(iso))}`;
}

function textoDuracao(horas) {
  if (!Number.isFinite(horas)) return 'sem previsão';
  if (horas < 1) return 'menos de 1 hora';
  if (horas < 36) return `${Math.round(horas)} horas`;
  const d = horas / 24;
  return `${fmt(d, d < 10 ? 1 : 0)} dias`;
}

export function estadoSolo(v, planta) {
  if (v <= planta.limiar) return { rotulo: 'Seco', frase: 'Hora de regar', cor: 'var(--destaque)' };
  if (v <= planta.limiar + 12) return { rotulo: 'Secando', frase: 'A rega está chegando', cor: '#A86A12' };
  if (v < planta.encharcado) return { rotulo: 'Úmido', frase: 'Não precisa regar', cor: 'var(--verde)' };
  return { rotulo: 'Encharcado', frase: 'Não regue: deixe a água escorrer', cor: 'var(--azul)' };
}

function categoriaLuz(dli, planta) {
  if (!Number.isFinite(dli)) return { rotulo: 'Sem dado', cor: 'var(--suave)' };
  if (dli < planta.dli.minimo) return { rotulo: 'Pouca luz', cor: 'var(--destaque)' };
  if (dli < planta.dli.ideal) return { rotulo: 'Luz razoável', cor: '#A86A12' };
  return { rotulo: 'Luz ótima', cor: 'var(--verde)' };
}

// ---------------------------------------------------------------------------
// Dados (com cache curto, para trocar de aba sem buscar tudo de novo)
// ---------------------------------------------------------------------------
const cache = new Map();
const VALIDADE_MS = 4 * MIN;

async function buscar(chaveCache, fn) {
  const c = cache.get(chaveCache);
  if (c && Date.now() - c.em < VALIDADE_MS) return c.valor;
  const valor = await fn();
  cache.set(chaveCache, { em: Date.now(), valor });
  return valor;
}

export function limparCache() { cache.clear(); }

// Leituras de saúde da placa (Wi-Fi, envio, conexão): são do Vigia e da Internet.
export const SAUDE = new Set(['sinal_wifi', 'latencia', 'sem_rede']);

async function painel(ctx, chave) {
  return buscar(`painel|${ctx.S.casaId}|${chave}`, async () => {
    const p = ctx.ok(await ctx.sb.rpc('painel_planta', { p_casa: ctx.S.casaId, p_projeto: chave }));
    return { ...p, sensores: (p.sensores || []).filter((s) => !SAUDE.has(s.grandeza)) };
  });
}

export async function serie(ctx, sensorId, dias, passoMin) {
  if (!sensorId) return [];
  return buscar(`serie|${sensorId}|${dias}|${passoMin}`, async () => {
    const desde = new Date(Date.now() - dias * DIA).toISOString();
    const r = ctx.ok(await ctx.sb.rpc('serie_leituras', { p_sensor: sensorId, p_desde: desde, p_passo_min: passoMin }));
    return dePontos(r.pontos);
  });
}

// Quando há sensor real com leitura nos últimos 7 dias, ele vence o simulado.
export function escolherSensores(p) {
  const porGrandeza = {};
  const recente = (s) => s.ultima && Date.now() - new Date(s.ultima.medido_em).getTime() < 7 * DIA;
  for (const s of p.sensores || []) {
    const atual = porGrandeza[s.grandeza];
    const nota = (x) => (x.origem === 'real' && recente(x) ? 2 : 0) + (x.ultima ? 1 : 0);
    if (!atual || nota(s) > nota(atual)
      || (nota(s) === nota(atual) && (s.ultima?.medido_em || '') > (atual.ultima?.medido_em || ''))) porGrandeza[s.grandeza] = s;
  }
  return porGrandeza;
}

function dispositivoDe(p, sensor) {
  return (p.dispositivos || []).find((d) => d.id === sensor?.dispositivo_id) || null;
}

function limiteAtrasoMin(disp) {
  if (!disp) return 30;
  return disp.origem === 'simulado' ? 75 : Math.max(25, (disp.intervalo_s / 60) * 2.5);
}

// ---------------------------------------------------------------------------
// Peças de tela
// ---------------------------------------------------------------------------
function faixaOrigem(ctx, { escolhidos, p }) {
  const { el } = ctx;
  const usados = Object.values(escolhidos).filter((s) => s.ultima);
  if (!usados.length) return null;
  const origens = new Set(usados.map((s) => s.origem));
  const solo = escolhidos.umidade_solo;
  const disp = dispositivoDe(p, solo || usados[0]);
  const ultima = (solo || usados[0]).ultima?.medido_em;
  const atrasoMin = ultima ? (Date.now() - new Date(ultima).getTime()) / MIN : Infinity;
  const atrasado = atrasoMin > limiteAtrasoMin(disp);
  const linhaPlaca = disp ? `${disp.origem === 'simulado' ? 'Placa simulada' : 'Placa'} “${disp.nome}” · última leitura ${haQuanto(ultima)}${atrasado ? ' (atrasada)' : ''}` : '';

  if (origens.size > 1) {
    return el('section', { class: 'faixa-origem misto', role: 'note' },
      el('strong', {}, 'Dados mistos: parte fictícia, parte real'),
      el('span', {}, 'Cada número e cada gráfico mostra de onde veio. Onde já existe sensor real, ele vale no lugar do fictício; o resto continua vindo do simulador até ganhar sensor real também.'),
      linhaPlaca ? el('span', { class: 'mini-faixa' }, linhaPlaca) : null);
  }
  if (origens.has('simulado')) {
    return el('section', { class: 'faixa-origem ficticio', role: 'note' },
      el('strong', {}, 'Dados fictícios'),
      el('span', {}, 'Estes números vêm do simulador, não de um sensor. Servem para testar o app até o ESP32 chegar.'),
      linhaPlaca ? el('span', { class: 'mini-faixa' }, linhaPlaca) : null);
  }
  return el('section', { class: `faixa-origem real${atrasado ? ' atrasado' : ''}`, role: 'note' },
    el('strong', {}, atrasado ? 'Dados reais · sensor sem notícias' : 'Dados reais'),
    el('span', {}, atrasado
      ? `A última leitura foi ${haQuanto(ultima)}. A placa pode estar desligada ou sem Wi‑Fi.`
      : 'Medidos pelo sensor no vaso.'),
    linhaPlaca ? el('span', { class: 'mini-faixa' }, linhaPlaca) : null);
}

function regua(ctx, valor, planta) {
  const { el } = ctx;
  const v = Math.max(0, Math.min(100, valor));
  return el('div', { class: 'regua', role: 'img', 'aria-label': `Solo em ${fmt(valor, 0)}%. Regar abaixo de ${planta.limiar}%.` },
    el('div', { class: 'regua-faixas' },
      el('span', { style: `width:${planta.limiar}%;background:#F3C9B5` }),
      el('span', { style: `width:${planta.encharcado - planta.limiar}%;background:#CFE8D8` }),
      el('span', { style: `width:${100 - planta.encharcado}%;background:#CFE0F5` })),
    el('span', { class: 'regua-marca', style: `left:${v}%` }),
    el('div', { class: 'regua-rotulos' },
      el('span', {}, 'seco'), el('span', { style: `left:${planta.limiar}%` }, `${planta.limiar}%`), el('span', {}, 'encharcado')));
}

// Luz por dia. Um dia com menos da metade das leituras não entra (a barra baixa
// pareceria "pouca luz" quando na verdade é falta de dado). Hoje entra sempre.
function diasDeLuz(pLuz) {
  const hoje = diaLocal(Date.now());
  return luzDiaria(pLuz, { passoMin: 10 }).filter((d) => d.dia === hoje || d.cobertura >= 0.5);
}

export function miniCard(ctx, { titulo, valor, unidade, detalhe, origem, cor }) {
  const { el } = ctx;
  return el('div', { class: 'mini-card' },
    el('span', { class: 'mini' }, titulo),
    el('div', { class: 'mini-card-valor', style: cor ? `color:${cor}` : '' }, valor, unidade ? el('small', {}, unidade === '%' ? '%' : ` ${unidade}`) : null),
    detalhe ? el('span', { class: 'mini' }, detalhe) : null,
    origem ? el('div', { class: 'mini-card-pe' }, chipOrigem(origem, { pequeno: true })) : null);
}

function abas(ctx, chave, ativa) {
  const { el } = ctx;
  const ir = (a) => { ctx.S.abaPlanta = a; ctx.render(); };
  return el('div', { class: 'abas', role: 'tablist' },
    ['geral', 'ciencia'].map((a) => el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(ativa === a), class: ativa === a ? 'ativa' : '',
      onclick: () => ir(a),
    }, a === 'geral' ? 'Visão geral' : 'Ciência')));
}

// "30/12, perto das 11h": a previsão tem incerteza de horas, então nada de minutos.
function quandoAproximado(t) {
  const h = Math.round(horaLocal(t) + new Date(t).getUTCMinutes() / 60) % 24;
  return `${fmtDia.format(new Date(t))}, perto das ${h}h`;
}

export function cartao(ctx, titulo, ...filhos) {
  const { el } = ctx;
  return el('section', { class: 'card' }, titulo ? el('h2', { style: 'font-size:17px' }, titulo) : null, ...filhos);
}

export const explicacao = (ctx, texto) => ctx.el('p', { class: 'texto-suave', style: 'margin:0' }, texto);

function equacao(ctx, ...partes) {
  return ctx.el('div', { class: 'equacao' }, ...partes);
}

// ---------------------------------------------------------------------------
// Página da planta
// ---------------------------------------------------------------------------
export async function telaPlanta(ctx, chave) {
  const { el } = ctx;
  const planta = PLANTAS[chave] || { nome: chave, cientifico: '', img: chave, limiar: 25, encharcado: 80, dli: { minimo: 6, ideal: 12 }, dicas: [] };
  const aba = ctx.S.abaPlanta === 'ciencia' ? 'ciencia' : 'geral';
  let p;
  try {
    p = await painel(ctx, chave);
  } catch (e) {
    const msg = e?.message || '';
    const semBanco = /painel_planta|function|schema cache/i.test(msg);
    const semAcesso = /Projeto não encontrado/i.test(msg);
    return el('div', { class: 'tela sem-nav' }, ctx.cabecalho(planta.nome),
      el('div', { class: 'conteudo' }, cartao(ctx, semBanco ? 'Falta o SQL 011' : semAcesso ? 'Projeto indisponível' : 'Não deu para abrir',
        explicacao(ctx, semBanco ? 'Rode supabase/011_placas_e_leituras.sql no Supabase para ligar as placas e os sensores.'
          : semAcesso ? 'Este projeto não está liberado para você nesta casa.' : 'Tente de novo daqui a pouco.'))));
  }
  const escolhidos = escolherSensores(p);
  const solo = escolhidos.umidade_solo;

  const topo = el('section', { class: 'hero-planta' },
    el('button', { type: 'button', class: 'botao-icone claro voltar', 'aria-label': 'Voltar', onclick: () => ctx.ir('#/inicio') }, ctx.icone('voltar', { tam: 20 })),
    ctx.img3d(planta.img, 150, 'position:absolute;right:6px;bottom:-6px'),
    el('div', { style: 'position:relative;z-index:1;max-width:62%' },
      el('span', { class: 'mini' }, planta.cientifico),
      el('h1', { class: 'sora', style: 'font-size:26px;margin:2px 0 0' }, planta.nome)));

  if (!solo || !solo.ultima) {
    return el('div', { class: 'tela sem-nav' }, topo,
      el('div', { class: 'conteudo', style: 'margin-top:16px' },
        cartao(ctx, solo ? 'Esperando a primeira leitura' : 'Este vaso ainda não tem sensor',
          explicacao(ctx, solo
            ? 'A placa já está cadastrada. Assim que ela mandar a primeira leitura, os números aparecem aqui.'
            : 'Quando houver uma placa com sensor de solo neste vaso, aqui vão aparecer: umidade do solo, quando regar, luz do dia, temperatura e umidade do ar.'),
          ctx.ehDono() ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir('#/placas') }, 'Configurar placas') : null),
        dicasCartao(ctx, planta)));
  }

  const conteudo = aba === 'geral'
    ? await visaoGeral(ctx, chave, planta, p, escolhidos)
    : await visaoCiencia(ctx, chave, planta, p, escolhidos);

  return el('div', { class: 'tela sem-nav' },
    topo,
    el('div', { class: 'conteudo', style: 'margin-top:14px' },
      faixaOrigem(ctx, { escolhidos, p }),
      abas(ctx, chave, aba),
      conteudo));
}

function dicasCartao(ctx, planta) {
  const { el } = ctx;
  if (!planta.dicas.length) return null;
  return cartao(ctx, `Como cuidar ${planta.artigo === 'a' ? 'da' : 'do'} ${planta.nome.toLowerCase()}`,
    el('ul', { class: 'dicas' }, planta.dicas.map((d) => el('li', {}, d))));
}

// Análise do solo com cache (o bootstrap leva alguns milissegundos).
const analises = new Map();
function analisar(pontos, planta, chaveCache) {
  const marca = `${chaveCache}|${pontos.length}|${pontos[pontos.length - 1]?.t}`;
  if (!analises.has(marca)) analises.set(marca, analisarSolo(pontos, { limiar: planta.limiar, B: 200 }));
  return analises.get(marca);
}

// ---------------------------------------------------------------------------
// Previsão que considera o tempo: passado pelos sensores da placa, futuro pela
// previsão do Open-Meteo. Só roda quando solo e ar vêm da mesma origem, para
// nunca misturar dado fictício com dado real no mesmo ajuste.
// ---------------------------------------------------------------------------
const previsoesTempo = new Map();

function localDaCasa(ctx) {
  const c = ctx.casa ? ctx.casa() : null;
  if (!c || c.latitude === null || c.latitude === undefined || c.longitude === null || c.longitude === undefined) return null;
  const lat = Number(c.latitude), lon = Number(c.longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

async function comOTempo(ctx, planta, escolhidos, pSolo, an) {
  const solo = escolhidos.umidade_solo, l = escolhidos.luz, t = escolhidos.temperatura, u = escolhidos.umidade_ar;
  if (!an.atual || !an.atual.ajuste) return { motivo: 'sem-ajuste' };
  if (!l || !t || !u) return { motivo: 'sem-ar' };
  if ([l, t, u].some((s) => s.origem !== solo.origem)) return { motivo: 'origens' };
  const local = localDaCasa(ctx);
  if (!local) return { motivo: 'sem-local' };
  let prev;
  try {
    prev = await previsaoHoraria(local.lat, local.lon);
  } catch (e) {
    return { motivo: 'sem-previsao', erro: e };
  }
  const [pL, pT, pU] = await Promise.all([serie(ctx, l.id, 30, 60), serie(ctx, t.id, 30, 60), serie(ctx, u.id, 30, 60)]);
  const pr = escolhidos.pressao?.ultima?.valor;
  const marca = `${solo.id}|${pSolo.length}|${pSolo[pSolo.length - 1]?.t}|${prev.buscadoEm}|${pL.length}`;
  if (!previsoesTempo.has(marca)) {
    previsoesTempo.set(marca, preverComTempo({
      solo: pSolo, luz: pL, temp: pT, umid: pU, prev, limiar: planta.limiar, agora: Date.now(), analise: an,
      pressaoKpa: Number.isFinite(pr) ? pr / 10 : 101.3, B: 200,
    }));
  }
  const res = previsoesTempo.get(marca);
  return res ? { res, prev, origemAr: solo.origem } : { motivo: 'sem-ajuste-tempo' };
}

// Uma frase sobre o tempo até a rega: dias de muita ou pouca secagem pela frente.
function resumoDoTempo(res) {
  const hoje = diaLocal(Date.now());
  const dias = demandaPorDia(res.base);
  const passados = dias.filter((d) => d.dia < hoje && d.horas >= 20 && d.fonte === 'sensores').slice(-7);
  const ate = Number.isFinite(res.chegada) ? diaLocal(res.chegada) : null;
  const futuros = dias.filter((d) => d.dia > hoje && d.fonte === 'previsao' && d.horas >= 20 && (!ate || d.dia <= ate));
  if (passados.length < 3 || !futuros.length) return null;
  const ref = mediana(passados.map((d) => d.mm));
  const lista = (v) => v.slice(0, 3).map((d) => nomeDia(d.t)).join(', ');
  const secos = futuros.filter((d) => d.mm >= 1.25 * ref), umidos = futuros.filter((d) => d.mm <= 0.75 * ref);
  if (secos.length > umidos.length) return `Vêm dias de sol e ar seco (${lista(secos)}), que aceleram a secagem.`;
  if (umidos.length > secos.length) return `Vêm dias nublados ou úmidos (${lista(umidos)}), que deixam a secagem mais lenta.`;
  if (secos.length) return `Dias de sol (${lista(secos)}) e nublados (${lista(umidos)}) se compensam.`;
  return 'O tempo dos próximos dias está parecido com o da última semana.';
}

async function visaoGeral(ctx, chave, planta, p, escolhidos) {
  const { el } = ctx;
  const solo = escolhidos.umidade_solo;
  const [pSolo, pLuz] = await Promise.all([
    serie(ctx, solo.id, 30, 30),
    serie(ctx, escolhidos.luz?.id, 2, 10),
  ]);
  const an = analisar(pSolo, planta, `${solo.id}`);
  const valor = solo.ultima.valor;
  const est = estadoSolo(valor, planta);
  const tempo = await comOTempo(ctx, planta, escolhidos, pSolo, an);
  const comTempo = tempo.res && Number.isFinite(tempo.res.faltamH) ? tempo.res : null;

  let previsao;
  if (valor <= planta.limiar) {
    previsao = el('div', { class: 'previsao alerta' },
      el('strong', {}, 'Hora de regar'),
      el('span', {}, `O solo está em ${fmt(valor, 0)}%, abaixo de ${planta.limiar}%. Regue devagar até a água sair pelo furo do vaso.`));
  } else if (comTempo) {
    const f = comTempo.faltamH;
    const [lo, hi] = comTempo.intervaloH || [NaN, NaN];
    const quando = new Date(Date.now() + Math.max(0, f) * HORA);
    const fRel = an.atual?.faltamH;
    const difere = Number.isFinite(fRel) && Math.abs(fRel - f) >= Math.max(6, 0.1 * f);
    const resumo = resumoDoTempo(comTempo);
    previsao = el('div', { class: 'previsao' },
      el('span', { class: 'mini' }, 'Próxima rega'),
      el('strong', {}, f <= 6 ? 'A qualquer momento' : `Em cerca de ${textoDuracao(f)}`),
      el('span', {}, f <= 6 ? `O solo está chegando a ${planta.limiar}%.`
        : `Por volta de ${fmtSemana.format(quando)} · quando o solo chegar a ${planta.limiar}%`),
      Number.isFinite(lo) && f > 6 ? el('span', { class: 'mini' }, Number.isFinite(hi)
        ? `Entre ${textoDuracao(Math.max(0, lo))} e ${textoDuracao(hi)}. Já considera a previsão do tempo.`
        : `Pelo menos ${textoDuracao(Math.max(0, lo))}. Já considera a previsão do tempo, mas ainda há poucos dados neste ciclo.`) : null,
      resumo && f > 6 ? el('span', { class: 'mini' }, resumo) : null,
      difere && f > 6 ? el('span', { class: 'mini' }, `Só pelo ritmo de secagem, sem olhar o tempo: ${textoDuracao(fRel)}.`) : null,
      tempo.prev?.velha ? el('span', { class: 'mini' }, 'Previsão do tempo guardada de algumas horas atrás (sem internet agora).') : null);
  } else if (an.atual && Number.isFinite(an.atual.faltamH)) {
    const f = an.atual.faltamH;
    const [lo, hi] = an.atual.faltamIntervaloH || [NaN, NaN];
    const quando = new Date(Date.now() + Math.max(0, f) * HORA);
    previsao = el('div', { class: 'previsao' },
      el('span', { class: 'mini' }, 'Próxima rega'),
      el('strong', {}, f <= 6 ? 'A qualquer momento' : `Em cerca de ${textoDuracao(f)}`),
      el('span', {}, f <= 6 ? `O solo está chegando a ${planta.limiar}%.`
        : `Por volta de ${fmtSemana.format(quando)} · quando o solo chegar a ${planta.limiar}%`),
      Number.isFinite(lo) && f > 6 ? el('span', { class: 'mini' }, Number.isFinite(hi)
        ? `Entre ${textoDuracao(Math.max(0, lo))} e ${textoDuracao(hi)}, pelo jeito que o solo vem secando. Dias nublados podem atrasar.`
        : `Pelo menos ${textoDuracao(Math.max(0, lo))}. Com os dados que há até agora, pode demorar bem mais: a previsão fica mais firme a cada dia medido.`) : null,
      tempo.motivo === 'sem-local' && (ctx.ehDono() || ctx.ehAdmin()) && f > 6
        ? el('span', { class: 'mini' }, 'Para a previsão considerar o tempo, defina a localização da casa em Perfil → Previsão do tempo.') : null);
  } else if (an.atual && !Number.isFinite(an.atual.faltamH)) {
    previsao = el('div', { class: 'previsao' },
      el('span', { class: 'mini' }, 'Próxima rega'),
      el('strong', {}, 'Sem pressa'),
      el('span', {}, `Pelo ritmo atual, o solo estaciona acima de ${planta.limiar}%. Vale conferir se o vaso drena bem.`));
  } else {
    previsao = el('div', { class: 'previsao' },
      el('span', { class: 'mini' }, 'Próxima rega'),
      el('strong', {}, 'Ainda aprendendo'),
      el('span', {}, 'Preciso de pelo menos 1 dia de dados depois de uma rega para prever a próxima.'));
  }

  const hojeISO = diaLocal(Date.now());
  const ontemISO = diaLocal(Date.now() - DIA);
  const dias = diasDeLuz(pLuz);
  const ontem = dias.find((d) => d.dia === ontemISO);
  const hoje = dias.find((d) => d.dia === hojeISO);
  const luzRef = ontem && ontem.cobertura > 0.8 ? ontem : null;
  const catLuz = categoriaLuz(luzRef?.dli, planta);
  const t = escolhidos.temperatura, u = escolhidos.umidade_ar, l = escolhidos.luz;
  const disp = dispositivoDe(p, solo);

  const ultimos14 = pSolo.filter((x) => x.t >= Date.now() - 14 * DIA);
  return el('div', { class: 'pilha' },
    el('section', { class: 'card destaque-solo' },
      el('div', { class: 'linha-entre' },
        el('span', { class: 'mini' }, 'Umidade do solo agora'),
        chipOrigem(solo.origem)),
      el('div', { class: 'linha-valor' },
        el('span', { class: 'numero-grande', style: `color:${est.cor}` }, fmt(Math.max(0, Math.min(100, valor)), 0), el('small', {}, '%')),
        el('div', { style: 'display:flex;flex-direction:column;gap:2px' },
          el('strong', { style: `color:${est.cor};font-size:17px` }, est.rotulo),
          el('span', { class: 'texto-suave' }, est.frase))),
      regua(ctx, valor, planta),
      previsao),
    el('div', { class: 'grade-mini' },
      miniCard(ctx, {
        titulo: 'Luz de ontem', origem: l?.origem,
        valor: luzRef ? catLuz.rotulo : '–', cor: catLuz.cor,
        detalhe: luzRef ? `${fmt(luzRef.dli, 1)} mol/m² · ${planta.nome.toLowerCase()} gosta de ${planta.dli.ideal} ou mais` : (hoje ? `Hoje até agora: ${fmt(hoje.dli, 1)} mol/m²` : 'Sem leitura de luz'),
      }),
      miniCard(ctx, {
        titulo: 'Temperatura', origem: t?.origem,
        valor: t?.ultima ? fmt(t.ultima.valor, 1) : '–', unidade: '°C',
        detalhe: t?.hoje ? `Hoje: mín ${fmt(t.hoje.minimo, 1)} · máx ${fmt(t.hoje.maximo, 1)}` : null,
      }),
      miniCard(ctx, {
        titulo: 'Umidade do ar', origem: u?.origem,
        valor: u?.ultima ? fmt(u.ultima.valor, 0) : '–', unidade: '%',
        detalhe: u?.hoje ? `Hoje: ${fmt(u.hoje.minimo, 0)} a ${fmt(u.hoje.maximo, 0)}%` : null,
      }),
      miniCard(ctx, {
        titulo: 'Luz agora', origem: l?.origem,
        valor: l?.ultima ? fmt(l.ultima.valor, 0) : '–', unidade: 'lx',
        detalhe: disp ? `Leitura ${haQuanto(l?.ultima?.medido_em)} · a cada ${Math.round(disp.intervalo_s / 60)} min` : null,
      })),
    cartao(ctx, 'Solo nos últimos 14 dias',
      grafico({
        titulo: `Umidade do solo · ${planta.nome}`,
        series: [{ nome: 'Umidade do solo', pontos: ultimos14.map((x) => [x.t, x.y]), cor: CORES.solo, origem: solo.origem, area: true, unidade: '%', decimais: 0 }],
        linhasH: [{ y: planta.limiar, rotulo: `regar abaixo de ${planta.limiar}%`, cor: CORES.limiar }],
        marcasV: an.regas.filter((r) => r.t >= Date.now() - 14 * DIA).map((r) => ({ t: r.t, rotulo: 'rega', cor: CORES.umid })),
        yMin: 0, yMax: 100, unidade: '%',
        resumo: `Umidade do solo nos últimos 14 dias, agora em ${fmt(valor, 0)}%.`,
      }),
      el('span', { class: 'mini' }, 'As regas são reconhecidas sozinhas pelo salto na umidade. Toque no gráfico para ver cada ponto.')),
    dicasCartao(ctx, planta),
    el('button', { type: 'button', class: 'botao contorno', onclick: () => { ctx.S.abaPlanta = 'ciencia'; ctx.render(); window.scrollTo(0, 0); } }, 'Ver a Ciência por trás destes números'));
}

async function visaoCiencia(ctx, chave, planta, p, escolhidos) {
  const { el } = ctx;
  const solo = escolhidos.umidade_solo;
  const t = escolhidos.temperatura, u = escolhidos.umidade_ar, l = escolhidos.luz, pr = escolhidos.pressao;
  const [pSolo, pLuz, pTemp, pUmid, pPress] = await Promise.all([
    serie(ctx, solo.id, 30, 30),
    serie(ctx, l?.id, 14, 10),
    serie(ctx, t?.id, 7, 30),
    serie(ctx, u?.id, 7, 30),
    serie(ctx, pr?.id, 7, 60),
  ]);
  const an = analisar(pSolo, planta, `${solo.id}`);
  const disp = dispositivoDe(p, solo);
  const blocos = [];
  const tempo = await comOTempo(ctx, planta, escolhidos, pSolo, an);

  // 1. Curva de secagem e previsão
  if (an.atual) {
    const a = an.atual, aj = a.ajuste;
    const decorridoH = (Date.now() - a.inicio) / HORA;
    const altoH = Number.isFinite(a.faltamIntervaloH?.[1]) ? a.faltamIntervaloH[1] : a.faltamH * 1.6;
    const tempoH = tempo.res && Number.isFinite(tempo.res.faltamH) ? tempo.res.faltamH : 0;
    const fimH = Math.min(
      Number.isFinite(a.faltamH) ? decorridoH + Math.max(altoH, a.faltamH, tempoH) + 12 : decorridoH + Math.max(72, tempoH + 12),
      decorridoH + 21 * 24);
    const grade = [];
    for (let h = 0; h <= fimH; h += 2) grade.push(h);
    const curva = grade.map((h) => [a.inicio + h * HORA, valorModelo(aj, h)]);
    const curvaTempo = tempo.res ? grade.map((h) => [a.inicio + h * HORA, valorComTempo(tempo.res.ajuste, tempo.res.linha, a.inicio + h * HORA)]) : null;
    const faixa = faixaDoModelo(a.bootstrap.amostras, grade).map(([h, lo, hi]) => [a.inicio + h * HORA, lo, hi]);
    const tauD = aj.tau / 24;
    blocos.push(cartao(ctx, 'Curva de secagem',
      explicacao(ctx, `Depois de cada rega, a água em excesso escorre (as primeiras ${DRENAGEM_H} horas) e então o solo perde água cada vez mais devagar: quanto menos água sobra, menos sai. Isso é uma queda exponencial.`),
      grafico({
        titulo: 'Curva de secagem desde a última rega',
        series: [
          { nome: 'Medido (média de 30 min)', pontos: a.pontos.map((x) => [x.t, x.y]), cor: CORES.solo, origem: solo.origem, tipo: 'pontos', unidade: '%', decimais: 1 },
          { nome: tempo.res ? 'Modelo só pelo relógio' : 'Modelo ajustado', pontos: curva, cor: CORES.modelo, espessura: 1.6, unidade: '%', decimais: 1 },
          ...(curvaTempo ? [{ nome: 'Modelo com o tempo', pontos: curvaTempo, cor: CORES.tempo, espessura: 2, unidade: '%', decimais: 1 }] : []),
        ],
        faixas: [{ nome: tempo.res ? 'Faixa de 90% (só relógio)' : 'Faixa de 90% do modelo', pontos: faixa, cor: CORES.press }],
        linhasH: [{ y: planta.limiar, rotulo: `limiar ${planta.limiar}%`, cor: CORES.limiar }],
        marcasV: [{ t: Date.now(), rotulo: 'agora', cor: '#1C1A20' }],
        unidade: '%', yMin: 0,
        resumo: `Secagem desde ${fmtDiaHora.format(a.inicio)} com o modelo ajustado.`,
      }),
      equacao(ctx,
        el('div', { class: 'equacao-linha' }, 'θ(t) = θ', el('sub', {}, 'r'), ' + A · e', el('sup', {}, '−t/τ')),
        el('div', { class: 'equacao-valores' },
          el('span', {}, 'θ', el('sub', {}, 'r'), ` = ${fmt(aj.r, 1)}%`, el('small', {}, aj.rFixo ? ` (fundo do solo, mediana de ${an.ciclosNoFundo} ciclo${an.ciclosNoFundo > 1 ? 's' : ''} anterior${an.ciclosNoFundo > 1 ? 'es' : ''})` : ` ± ${fmt(aj.ep.r, 1)}`)),
          el('span', {}, `A = ${fmt(aj.a, 1)} pontos`),
          el('span', {}, `τ = ${fmt(tauD, 1)} dias`, el('small', {}, ` ± ${fmt(aj.ep.tau / 24, 1)} · meia-vida ${fmt(aj.meiaVida / 24, 1)} dias`)),
          el('span', {}, `R² = ${fmt(aj.r2, 3)}`, el('small', {}, ` · ${aj.n} pontos · desvio dos resíduos ${fmt(aj.desvio, 1)} pontos`)))),
      explicacao(ctx, `τ (tau) é o “tempo de secagem”: a cada ${fmt(tauD, 1)} dias, a água que ainda pode sair cai para 37% (1/e). θr é o fundo: a água que o solo segura e a planta mal consegue tirar.${aj.rFixo ? ' Como o fundo é propriedade do solo, ele vem dos ciclos anteriores, que já secaram por completo; assim o ciclo atual, ainda curto, só precisa ajustar A e τ.' : ''}`)));

    const boot = a.bootstrap;
    blocos.push(cartao(ctx, 'Previsão da próxima rega',
      Number.isFinite(a.faltamH)
        ? el('p', { style: 'margin:0;font-size:15px' }, el('strong', {}, a.faltamH <= 0 ? `Já deveria ter chegado a ${planta.limiar}%` : `Chega a ${planta.limiar}% em ${textoDuracao(a.faltamH)}`),
          a.faltamH > 0 ? ` (por volta de ${quandoAproximado(Date.now() + a.faltamH * HORA)})` : '')
        : el('p', { style: 'margin:0' }, el('strong', {}, `Pelo modelo, o solo estaciona acima de ${planta.limiar}%.`)),
      a.faltamIntervaloH ? el('div', { class: 'linha-lista' }, el('span', {}, 'Intervalo de 90%'), el('strong', {}, Number.isFinite(a.faltamIntervaloH[1])
        ? `${textoDuracao(Math.max(0, a.faltamIntervaloH[0]))} a ${textoDuracao(a.faltamIntervaloH[1])}`
        : `${textoDuracao(Math.max(0, a.faltamIntervaloH[0]))} ou mais`)) : null,
      el('div', { class: 'linha-lista' }, el('span', {}, 'τ pelo bootstrap (90%)'), el('strong', {}, boot.tau.p95 / 24 > 60 ? `${fmt(boot.tau.p05 / 24, 1)} a mais de 60 dias` : `${fmt(boot.tau.p05 / 24, 1)} a ${fmt(boot.tau.p95 / 24, 1)} dias`)),
      boot.nunca > 0.02 ? el('div', { class: 'linha-lista' }, el('span', {}, 'Reamostragens que nunca chegam ao limiar'), el('strong', {}, `${fmt(boot.nunca * 100, 0)}% (${Math.round(boot.nunca * boot.B)} de ${boot.B})`)) : null,
      explicacao(ctx, `Como foi feito: refiz o ajuste ${boot.B} vezes, cada vez com os resíduos sorteados em blocos de ${fmt(boot.blocoH, 0)} horas (bootstrap em blocos). Em blocos porque o erro de uma hora se parece com o da hora seguinte (o solo seca em degraus, de dia), e sortear um a um daria um intervalo otimista demais. O intervalo mede só a incerteza do ajuste: uma semana nublada, por exemplo, atrasa a secagem e o modelo não sabe o tempo que vai fazer.${!Number.isFinite(a.faltamIntervaloH?.[1]) ? ` Aqui a faixa ficou aberta: com ${fmt((Date.now() - a.inicio) / DIA, 1)} dias medidos${aj.rFixo ? '' : ' e nenhum ciclo anterior para dar o fundo do solo'}, curvas bem diferentes passam igualmente bem pelos pontos. Ela estreita a cada dia de medição.` : ''}`)));
    blocos.push(cartaoTempo(ctx, planta, solo, tempo, an));
  } else {
    blocos.push(cartao(ctx, 'Curva de secagem',
      explicacao(ctx, an.aprendendo
        ? `Ainda há só ${fmt(an.aprendendo.horasDeDado, 0)} horas de dados desde a última rega. O ajuste precisa de pelo menos 18 horas (sem contar as ${DRENAGEM_H} da drenagem).`
        : 'Ainda não há dados suficientes para ajustar o modelo.')));
  }

  // 2. Ciclos anteriores
  if (an.ciclos.length) {
    const tons = ['#9AC7AE', '#6FAF8C', '#4A976E'];
    const sobrepostos = an.trechos.filter((tr) => tr.ajuste || tr === an.trechos[an.trechos.length - 1]).slice(-4);
    blocos.push(cartao(ctx, 'Ciclos de rega comparados',
      explicacao(ctx, 'Cada linha é um ciclo, começando logo depois da drenagem. Se o τ muda de um ciclo para outro, é o tempo (sol, calor, ar seco) ou a planta crescendo e bebendo mais.'),
      grafico({
        titulo: 'Ciclos de secagem alinhados no começo',
        series: sobrepostos.map((tr, i) => ({
          nome: i === sobrepostos.length - 1 && tr === an.trechos[an.trechos.length - 1] ? 'Ciclo atual' : `Rega de ${fmtDia.format(tr.rega?.t ?? tr.inicio)}`,
          pontos: tr.pontos.map((x) => [x.t - tr.inicio, x.y]),
          cor: i === sobrepostos.length - 1 ? CORES.solo : tons[i % tons.length], origem: solo.origem, unidade: '%', decimais: 0,
        })),
        linhasH: [{ y: planta.limiar, cor: CORES.limiar }],
        eixoX: 'horas', unidade: '%', yMin: 0,
      }),
      el('div', { class: 'lista' }, an.ciclos.map((c) => el('div', { class: 'linha-lista' },
        el('span', {}, `Rega de ${fmtDiaHora.format(c.rega?.t ?? c.inicio)}`),
        el('span', { class: 'mini' }, `τ ${fmt(c.ajuste.tau / 24, 1)} dias · R² ${fmt(c.ajuste.r2, 3)} · ${fmt(c.duracaoH / 24, 1)} dias medidos`))))));
  }

  // 3. Secagem por hora do dia
  const rFundo = an.atual?.ajuste?.r ?? an.rFundo ?? Math.min(...pSolo.map((x) => x.y)) - 2;
  const porHora = secagemPorHora(pSolo, an.regas, rFundo);
  if (porHora.some((h) => h.n > 0)) {
    blocos.push(cartao(ctx, 'A que horas o solo seca',
      barras({
        titulo: 'Secagem por hora do dia',
        itens: porHora.map((h) => ({ rotulo: String(h.hora), valor: h.taxa, origem: solo.origem, dica: `${h.hora}h: ${fmt(h.taxa, 2)}% por hora (${h.n} medidas)` })),
        cor: CORES.solo, unidade: '%/h', decimais: 1, valoresNoTopo: false, rotuloCada: 3,
        resumo: 'Velocidade média de secagem para cada hora do dia.',
      }),
      explicacao(ctx, 'Quanto da água disponível o solo perde em cada hora do dia (média dos últimos 30 dias, fora as regas). Quase toda a secagem acontece de dia: é a planta transpirando e o sol esquentando o vaso. É por isso que a curva de secagem tem “degraus”, e que o modelo exponencial é uma aproximação.'),
      explicacao(ctx, 'Valores um pouco negativos de madrugada não são água voltando: o sensor capacitivo sente a temperatura, e a leitura sobe um pouco quando esfria.')));
  }

  // 4. Luz
  const dias = diasDeLuz(pLuz);
  if (dias.length) {
    const hojeISO = diaLocal(Date.now());
    blocos.push(cartao(ctx, 'Luz que a planta recebe',
      barras({
        titulo: 'Luz por dia (DLI)',
        itens: dias.map((d) => ({
          rotulo: d.dia.slice(8), valor: d.dli, origem: d.origem, incompleto: d.cobertura < 0.9 || d.dia === hojeISO,
          dica: `${d.dia.slice(8)}/${d.dia.slice(5, 7)}: ${fmt(d.dli, 1)} mol/m² (${fmt(d.cobertura * 100, 0)}% do dia com dado)`,
        })),
        faixa: { de: planta.dli.ideal, ate: Math.max(planta.dli.ideal * 1.5, ...dias.map((d) => d.dli)), cor: CORES.solo, rotulo: `ideal ${planta.dli.ideal}+` },
        linhasH: [{ y: planta.dli.minimo, rotulo: `mínimo ${planta.dli.minimo}`, cor: CORES.limiar }],
        cor: CORES.luz, unidade: 'mol/m²', decimais: 0,
        resumo: 'Luz diária integrada dos últimos 14 dias.',
      }),
      el('span', { class: 'mini' }, '* dia incompleto (hoje, ou com falta de leituras). Dias com menos da metade das leituras ficam de fora.'),
      equacao(ctx,
        el('div', { class: 'equacao-linha' }, 'PPFD ≈ lux × ', fmt(FATOR_PPFD_SOL, 4), el('small', {}, '  µmol/m²/s, luz do sol')),
        el('div', { class: 'equacao-linha' }, 'DLI = Σ PPFD · Δt ÷ 10', el('sup', {}, '6'), el('small', {}, '  mol/m² por dia'))),
      explicacao(ctx, `O sensor mede lux (luz como o olho humano vê). Para a planta, o que conta são os fótons que ela usa na fotossíntese (PPFD). Somando o dia inteiro, chega-se à luz diária integrada (DLI). Para ${planta.nome.toLowerCase()}, menos de ${planta.dli.minimo} é pouco e ${planta.dli.ideal} ou mais é ótimo. O fator 0,0185 vale para luz do sol; com lâmpada LED ele muda.`)));
  }

  // 5. Ar
  if (pTemp.length || pUmid.length) {
    const vpdAgora = t?.ultima && u?.ultima ? vpd(t.ultima.valor, u.ultima.valor) : null;
    blocos.push(cartao(ctx, 'Ar em volta do vaso',
      grafico({
        titulo: 'Temperatura · 7 dias',
        series: [{ nome: 'Temperatura', pontos: pTemp.map((x) => [x.t, x.y]), cor: CORES.temp, origem: t?.origem, unidade: '°C', decimais: 1 }],
        unidade: '°C',
      }),
      grafico({
        titulo: 'Umidade do ar · 7 dias',
        series: [{ nome: 'Umidade do ar', pontos: pUmid.map((x) => [x.t, x.y]), cor: CORES.umid, origem: u?.origem, unidade: '%', decimais: 0 }],
        unidade: '%',
      }),
      vpdAgora !== null ? el('div', { class: 'linha-lista' }, el('span', {}, 'Déficit de pressão de vapor agora'), el('strong', {}, `${fmt(vpdAgora, 2)} kPa`)) : null,
      equacao(ctx,
        el('div', { class: 'equacao-linha' }, 'VPD = e', el('sub', {}, 's'), '(T) · (1 − UR/100)'),
        el('div', { class: 'equacao-linha' }, 'e', el('sub', {}, 's'), '(T) = 0,6108 · e', el('sup', {}, '17,27·T/(T+237,3)'), el('small', {}, '  kPa'))),
      explicacao(ctx, 'A umidade do ar cai quando a temperatura sobe, mesmo sem mudar a quantidade de água no ar. O VPD junta as duas coisas: é o quanto o ar “puxa” água das folhas e do vaso (eₛ é a pressão de vapor do ar saturado, pela fórmula de Tetens). Acima de ~1,5 kPa a planta transpira bastante; abaixo de ~0,5 kPa, quase nada.')));
  }

  // 6. Pressão
  if (pPress.length) {
    const mare = mareAtmosferica(pPress);
    blocos.push(cartao(ctx, 'Pressão e maré atmosférica',
      grafico({
        titulo: 'Pressão · 7 dias',
        series: [{ nome: 'Pressão', pontos: pPress.map((x) => [x.t, x.y]), cor: CORES.press, origem: pr?.origem, unidade: 'hPa', decimais: 1 }],
        unidade: 'hPa',
      }),
      mare ? el('div', { class: 'lista' },
        el('div', { class: 'linha-lista' }, el('span', {}, 'Ciclo de 12 h (S2)'), el('strong', {}, `± ${fmt(mare.s2.amplitude, 2)} hPa · picos ~${fmt(mare.s2.horasMax[0], 0)}h e ~${fmt(mare.s2.horasMax[1], 0)}h`)),
        el('div', { class: 'linha-lista' }, el('span', {}, 'Ciclo de 24 h (S1)'), el('strong', {}, `± ${fmt(mare.s1.amplitude, 2)} hPa · pico ~${fmt(mare.s1.horaMax, 0)}h`)),
        el('div', { class: 'linha-lista' }, el('span', {}, 'Quanto a maré explica'), el('strong', {}, `${fmt(mare.explicado * 100, 0)}% da variação (${fmt(mare.horas, 0)} h de dados)`)))
        : explicacao(ctx, 'Preciso de pelo menos 4 dias seguidos de pressão para separar a maré.'),
      explicacao(ctx, 'O Sol esquenta a atmosfera de um lado da Terra, e isso cria ondas de pressão que dão a volta no planeta: a maré atmosférica. Nos trópicos, a pressão sobe e desce duas vezes por dia, com máximos perto das 10h e das 22h. Para enxergar isso, tirei a média móvel de 24 h (que remove as frentes frias e os dias de tempo diferente) e ajustei senos de 24 h e de 12 h por mínimos quadrados.'),
      pr?.origem === 'simulado' ? explicacao(ctx, 'Nos dados fictícios, a maré foi colocada de propósito pelo simulador. Com o sensor real, este cartão vai mostrar se ela aparece de verdade aqui em casa.') : null));
  }

  // 7. Qualidade dos dados
  const desde = Date.now() - 30 * DIA;
  const q = qualidade(pSolo.filter((x) => x.t >= desde), { desde, ate: Date.now(), intervaloS: disp?.intervalo_s || 600, passoMin: 30 });
  const totalPorOrigem = {};
  for (const s of p.sensores) {
    if (!s.total?.n) continue;
    totalPorOrigem[s.origem] = (totalPorOrigem[s.origem] || 0) + s.total.n;
  }
  blocos.push(cartao(ctx, 'Qualidade dos dados',
    el('div', { class: 'lista' },
      el('div', { class: 'linha-lista' }, el('span', {}, 'Leituras de solo (30 dias)'), el('strong', {}, `${fmt(q.recebidas, 0)} de ${fmt(q.esperadas, 0)} esperadas`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Faltando'), el('strong', {}, `${fmt(q.fracaoFaltando * 100, 1)}% (${fmt(q.faltando, 0)} leituras)`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Maior intervalo sem dado'), el('strong', {}, q.maiorBuracoH < 0.75 ? 'nenhum relevante' : `${textoDuracao(q.maiorBuracoH)}${q.inicioMaiorBuraco ? ` (${fmtDiaHora.format(q.inicioMaiorBuraco)})` : ''}`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Leituras fictícias no banco'), el('strong', {}, fmt(totalPorOrigem.simulado || 0, 0))),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Leituras reais no banco'), el('strong', {}, fmt(totalPorOrigem.real || 0, 0)))),
    explicacao(ctx, 'As contagens somam o sensor de solo deste vaso e os sensores de ar da mesma placa. Falhas de Wi‑Fi deixam buracos: os gráficos mostram esses buracos como intervalos na linha, sem inventar valores. Cada leitura guarda se veio do simulador ou de um sensor de verdade, e isso nunca muda.')));

  // 8. Calibração (só o dono)
  if (ctx.ehDono() && solo.calibracao) blocos.push(cartaoCalibracao(ctx, solo, disp));

  return el('div', { class: 'pilha' }, blocos);
}

// Cartão "Secagem e previsão do tempo" da aba Ciência.
function cartaoTempo(ctx, planta, solo, tempo, an) {
  const { el } = ctx;
  const titulo = 'Secagem e previsão do tempo';
  if (!tempo.res) {
    const podeMexer = ctx.ehDono() || ctx.ehAdmin();
    const textos = {
      'sem-local': podeMexer
        ? 'Para a previsão da rega considerar o tempo, defina a localização da casa em Perfil → Previsão do tempo.'
        : 'Quando a localização da casa for definida, a previsão da rega passa a considerar o tempo.',
      'sem-ar': 'Este cálculo precisa dos sensores de ar (luz, temperatura e umidade) na mesma placa do solo.',
      origens: 'O solo e os sensores de ar vêm de origens diferentes (um real, outro fictício). Para não misturar as duas no mesmo modelo, este cálculo espera os dois serem da mesma origem.',
      'sem-previsao': 'Não deu para buscar a previsão do tempo agora. Ela volta sozinha quando houver internet.',
      'sem-ajuste': 'Ainda não há secagem suficiente neste ciclo.',
      'sem-ajuste-tempo': 'Ainda não há secagem suficiente neste ciclo para ajustar o modelo com o tempo.',
    };
    return cartao(ctx, titulo, explicacao(ctx, textos[tempo.motivo] || 'Ainda não deu para calcular.'));
  }
  const r = tempo.res, aj = r.ajuste, cal = r.calibracao, base = r.base, c = base.calibracao || {};
  const hoje = diaLocal(Date.now());
  const dias = demandaPorDia(base);
  const passados = dias.filter((d) => d.dia < hoje && d.horas >= 20).slice(-7);
  const futuros = dias.filter((d) => d.dia >= hoje && d.fonte !== 'tipico').slice(0, 10);
  const itens = [...passados, ...futuros].map((d) => {
    const daPlaca = d.dia < hoje;
    return {
      rotulo: String(Number(d.dia.slice(8))),
      valor: d.mm,
      origem: daPlaca ? solo.origem : 'real',
      cor: daPlaca ? undefined : CORES.previsao,
      dica: `${fmtDia.format(d.t)}: ${fmt(d.mm, 1)} mm (${daPlaca ? 'medido pela placa' : 'previsão do tempo'}${daPlaca && solo.origem === 'simulado' ? ', fictício' : ''})`,
    };
  });
  const f = r.faltamH, [lo, hi] = r.intervaloH || [NaN, NaN];
  const fRel = an.atual?.faltamH;
  const diferenca = (v, casas, un, maior, menor) => (Math.abs(v) < 0.5 * 10 ** -casas
    ? 'igual à da região' : `${fmt(Math.abs(v), casas)}${un} ${v > 0 ? maior : menor} que a da região`);
  return cartao(ctx, titulo,
    el('p', { style: 'margin:0;font-size:15px' },
      el('strong', {}, Number.isFinite(f)
        ? (f <= 0 ? `Já deveria ter chegado a ${planta.limiar}%` : `Com a previsão do tempo: ${planta.limiar}% em ${textoDuracao(f)}`)
        : `Com a previsão do tempo, o solo estaciona acima de ${planta.limiar}%`),
      Number.isFinite(f) && f > 0 ? ` (por volta de ${quandoAproximado(Date.now() + f * HORA)})` : ''),
    Number.isFinite(lo) ? el('div', { class: 'linha-lista' }, el('span', {}, 'Intervalo de 90%'),
      el('strong', {}, Number.isFinite(hi) ? `${textoDuracao(Math.max(0, lo))} a ${textoDuracao(hi)}` : `${textoDuracao(Math.max(0, lo))} ou mais`)) : null,
    Number.isFinite(fRel) ? el('div', { class: 'linha-lista' }, el('span', {}, 'Só pelo ritmo de secagem'), el('strong', {}, textoDuracao(fRel))) : null,
    el('div', { class: 'linha-lista' }, el('span', {}, 'Erro médio com o tempo'), el('strong', {}, `${fmt(aj.desvio, 2)} pontos`)),
    Number.isFinite(r.desvioRelogio) ? el('div', { class: 'linha-lista' }, el('span', {}, 'Erro médio só pelo relógio'), el('strong', {}, `${fmt(r.desvioRelogio, 2)} pontos`)) : null,
    barras({
      titulo: 'Demanda evaporativa por dia', itens, cor: CORES.tempo, unidade: 'mm/dia', decimais: 1,
      divisao: passados.length && futuros.length ? { antesDe: passados.length, rotulo: 'hoje' } : null,
      itensLegenda: [
        { nome: 'Medida pela placa', cor: CORES.tempo, barra: true, listrada: solo.origem === 'simulado', origem: solo.origem },
        { nome: 'Previsão do tempo', cor: CORES.previsao, barra: true, origem: 'real' },
      ],
      resumo: 'Demanda evaporativa por dia: últimos 7 dias medidos e próximos dias pela previsão do tempo.',
    }),
    explicacao(ctx, 'D é a demanda evaporativa: quanto de água o ar consegue tirar por hora, pela fórmula de Penman-Monteith da FAO, a partir da luz, da temperatura e da umidade do ar. É grande no meio de um dia de sol seco e quase zero à noite. Somada no tempo, vira S(t): um relógio que anda rápido nos dias quentes e de sol e quase para nos nublados.'),
    equacao(ctx,
      el('div', { class: 'equacao-linha' }, 'dθ/dt = −(k', el('sub', {}, '0'), ' + k', el('sub', {}, '1'), ' · D', el('sup', {}, 'β'), ') · (θ − θ', el('sub', {}, 'r'), ')'),
      el('div', { class: 'equacao-linha' }, 'θ(t) = θ', el('sub', {}, 'r'), ' + A · e', el('sup', {}, '−k₀·t − k₁·S(t)')),
      el('div', { class: 'equacao-linha' }, 'S(t) = ∫ D', el('sup', {}, 'β'), ' dt'),
      el('div', { class: 'equacao-valores' },
        el('span', {}, 'θ', el('sub', {}, 'r'), ` = ${fmt(aj.r, 1)}%`, el('small', {}, cal.fonte === 'ciclos'
          ? ` (fundo do solo, ${cal.ciclos === 1 ? 'pelo ciclo anterior' : `pelos ${cal.ciclos} ciclos anteriores`})`
          : cal.fonte === 'atual' ? ' (pelo ciclo atual)' : ' (do modelo do relógio)')),
        el('span', {}, `β = ${fmt(cal.beta, 2)}`, el('small', {}, cal.porBeta.length > 1 ? ' (o que melhor explica os ciclos anteriores, entre 0,5, 0,75 e 1)' : '')),
        el('span', {}, `k₀ = ${fmt(aj.k0, 3)} por dia`, el('small', {}, ' · parte fixa')),
        el('span', {}, `k₁ = ${fmt(aj.k1, 3)} por mm${cal.beta !== 1 ? ' (elevado a β)' : ''}`, el('small', {}, ' · parte que segue o tempo')),
        el('span', {}, `O tempo explica ${fmt(aj.parteDoTempo * 100, 0)}% da secagem deste ciclo`, el('small', {}, ` (a parte fixa, ${fmt((1 - aj.parteDoTempo) * 100, 0)}%)`)))),
    explicacao(ctx, `A parte fixa (k₀) é o que sai mesmo à noite e em dia nublado: a planta bebendo e a terra respirando. A parte do tempo (k₁) cresce com sol, calor e ar seco.${cal.beta < 1 ? ` β = ${fmt(cal.beta, 2)} quer dizer que, com sol muito forte, a secagem não cresce na mesma proporção: a superfície seca e a planta fecha os poros.` : ''}`),
    el('p', { style: 'margin:0;font-size:14px;line-height:1.5' },
      c.fator
        ? ['Chega ao sensor ', el('strong', {}, `${fmt(c.fator * 100, 0)}% da radiação global`),
          ` (${fmt(c.localWh / 1000, 1)} de ${fmt(c.globalWh / 1000, 1)} kWh/m² em ${c.dias} ${c.dias === 1 ? 'dia' : 'dias'}). `]
        : 'Ainda sem horas de sol suficientes para comparar a luz; uso metade da radiação global. ',
      'Temperatura no vaso: ', el('strong', {}, diferenca(c.ajusteT || 0, 1, ' °C', 'maior', 'menor')), '. Umidade: ',
      el('strong', {}, diferenca(c.ajusteUR || 0, 0, ' pontos', 'maior', 'menor')), '.'),
    explicacao(ctx, 'A previsão é para a região inteira; a varanda tem sombra e o vaso fica perto da parede. Por isso ela é corrigida comparando, hora a hora, com o que a placa mediu nos últimos 7 dias.'),
    el('div', { class: 'linha-lista' }, el('span', {}, 'Até agora'), el('strong', {}, 'sensores da placa ', chipOrigem(solo.origem, { pequeno: true }))),
    el('div', { class: 'linha-lista' }, el('span', {}, `Próximos ${Math.max(1, Math.round((base.previsaoAte - Date.now()) / DIA))} dias`), el('strong', {}, 'previsão do tempo ', chipOrigem('real', { pequeno: true }))),
    el('div', { class: 'linha-lista' }, el('span', {}, 'Depois disso'), el('strong', {}, 'dia típico da última semana')),
    explicacao(ctx, `O intervalo junta duas incertezas: a do ajuste (resíduos sorteados em blocos de 12 horas, ${r.B} vezes) e a da previsão do tempo, que cresce com os dias (10% no primeiro dia, mais 4% a cada dia, e 35% depois do fim da previsão). Testado no simulador: prevendo até 7 dias antes, o erro médio caiu de 6 a 24 horas (só pelo ritmo de secagem) para 1 a 5 horas (com o tempo).`),
    el('span', { class: 'mini' }, 'Previsão do tempo: ', el('a', { href: CREDITO.url, target: '_blank', rel: 'noopener' }, CREDITO.nome), ` (${CREDITO.licenca}).`,
      tempo.prev?.velha ? ' Guardada de algumas horas atrás (sem internet agora).' : ''));
}

function cartaoCalibracao(ctx, solo, disp) {
  const { el } = ctx;
  const c = solo.calibracao;
  const ult = solo.ultima;
  const idadeMin = ult ? (Date.now() - new Date(ult.medido_em).getTime()) / MIN : Infinity;
  const recente = idadeMin <= 30;
  const calibrar = async (tipo, bruto, metodo) => {
    const r = ctx.ok(await ctx.sb.rpc('calibrar_sensor', { p_sensor: solo.id, p_tipo: tipo, p_bruto: bruto, p_metodo: metodo }));
    limparCache();
    ctx.toast(tipo === 'padrao' ? 'Calibração de fábrica restaurada.' : `Calibrado. ${fmt(r.recalculadas, 0)} leituras recalculadas.`);
    ctx.render();
  };
  const medir = (tipo) => async () => {
    if (!ult?.bruto && ult?.bruto !== 0) return;
    const onde = tipo === 'seco' ? 'no ar, seco e limpo' : 'na água, até a linha marcada';
    if (!window.confirm(`Usar ${fmt(ult.bruto, 0)} (lido ${haQuanto(ult.medido_em)}) como valor ${tipo === 'seco' ? 'SECO' : 'MOLHADO'}?\n\nConfirme que o sensor estava ${onde} nessa leitura.`)) return;
    try { await calibrar(tipo, ult.bruto, 'ultima_leitura'); } catch { /* aviso já mostrado */ }
  };
  const seco = el('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '4095', placeholder: fmt(c.seco, 0), 'aria-label': 'Valor seco' });
  const molhado = el('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '4095', placeholder: fmt(c.molhado, 0), 'aria-label': 'Valor molhado' });
  return cartao(ctx, 'Calibração do sensor de solo',
    el('span', { class: 'mini' }, 'Só você vê este cartão.'),
    disp?.origem === 'simulado' ? el('div', { class: 'faixa-origem ficticio compacta' }, el('span', {}, 'Placa simulada: calibrar aqui só serve para testar a tela. As leituras continuam fictícias.')) : null,
    equacao(ctx, el('div', { class: 'equacao-linha' }, 'solo % = 100 × ',
      el('span', { class: 'fracao' }, el('span', {}, 'seco − leitura'), el('span', {}, 'seco − molhado')))),
    el('div', { class: 'lista' },
      el('div', { class: 'linha-lista' }, el('span', {}, 'Seco (no ar)'), el('strong', {}, fmt(c.seco, 0))),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Molhado (na água)'), el('strong', {}, fmt(c.molhado, 0))),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Situação'), el('strong', {}, c.padrao ? 'valores de fábrica' : `calibrado ${haQuanto(c.calibrado_em)}`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Última leitura bruta'), el('strong', {}, ult ? `${fmt(ult.bruto, 0)} · ${haQuanto(ult.medido_em)}` : '–'))),
    explicacao(ctx, 'Como calibrar: tire o sensor do vaso, limpe e deixe no ar. Espere a próxima leitura (até 10 minutos) e toque em “Medir seco”. Depois mergulhe a parte lisa num copo d\'água, sem molhar os componentes, espere outra leitura e toque em “Medir molhado”. Todas as leituras antigas são recalculadas.'),
    disp?.origem === 'real' ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir(`#/placa/${disp.id}`) }, 'Calibrar com o modo ao vivo (mais rápido)') : null,
    el('div', { class: 'duas-colunas' },
      el('button', { type: 'button', class: 'botao contorno', disabled: !recente, onclick: medir('seco') }, 'Medir seco'),
      el('button', { type: 'button', class: 'botao contorno', disabled: !recente, onclick: medir('molhado') }, 'Medir molhado')),
    recente ? null : el('span', { class: 'mini' }, 'Os botões precisam de uma leitura dos últimos 30 minutos.'),
    el('details', { class: 'detalhes' },
      el('summary', {}, 'Digitar os valores'),
      el('div', { class: 'duas-colunas', style: 'margin-top:10px' },
        el('label', { class: 'campo' }, el('span', { style: 'font-size:13px' }, 'Seco'), seco),
        el('label', { class: 'campo' }, el('span', { style: 'font-size:13px' }, 'Molhado'), molhado)),
      el('button', {
        type: 'button', class: 'botao contorno', style: 'margin-top:10px;width:100%', onclick: async () => {
          try {
            if (seco.value) await calibrar('seco', Number(seco.value), 'manual');
            if (molhado.value) await calibrar('molhado', Number(molhado.value), 'manual');
          } catch { /* aviso já mostrado */ }
        },
      }, 'Salvar valores'),
      el('button', { type: 'button', class: 'link', onclick: async () => { if (window.confirm('Voltar para os valores de fábrica (2800 e 1250)?')) { try { await calibrar('padrao', null, 'manual'); } catch { /* aviso */ } } } }, 'Voltar aos valores de fábrica')));
}

// Confere se chegou leitura nova (para atualizar a página sozinha).
export async function chegouNovidade(ctx, chave) {
  const marca = `painel|${ctx.S.casaId}|${chave}`;
  const antes = cache.get(marca)?.valor;
  if (!antes) return false;
  const ultimaDe = (p) => (p.sensores || []).reduce((m, s) => (s.ultima?.medido_em > m ? s.ultima.medido_em : m), '');
  const { data, error } = await ctx.sb.rpc('painel_planta', { p_casa: ctx.S.casaId, p_projeto: chave });
  if (error || !data) return false;
  if (ultimaDe(data) !== ultimaDe(antes)) { limparCache(); cache.set(marca, { em: Date.now(), valor: data }); return true; }
  return false;
}

// ---------------------------------------------------------------------------
// Tela: Placas e sensores (só o dono)
// ---------------------------------------------------------------------------
const NOMES_SENSOR = { temp: 'Temperatura (BME280)', umid: 'Umidade do ar (BME280)', press: 'Pressão (BME280)', luz: 'Luz (BH1750)' };

function janelaToken(ctx, { token, placa, origem, novo, tipo = 'plantas' }) {
  const { el } = ctx;
  const fechar = () => fundo.remove();
  const repo = 'https://github.com/cristianojoseblanco/home-analysis';
  const segredo = tipo === 'ar' ? 'SIMULADOR_TOKEN_AR' : 'SIMULADOR_TOKEN';
  const pasta = tipo === 'ar' ? 'firmware/ar' : 'firmware/plantas';
  const passos = origem === 'simulado'
    ? el('ol', { class: 'passos' },
      el('li', {}, 'No GitHub, abra ', el('a', { href: `${repo}/settings/secrets/actions/new`, target: '_blank', rel: 'noopener' }, 'Settings → Secrets → Actions → New secret'), '. Nome: ', el('code', {}, segredo), '. Valor: o token acima.', novo ? ' (Se o segredo já existe, edite e troque o valor.)' : ''),
      el('li', {}, 'Abra ', el('a', { href: `${repo}/actions/workflows/simulador.yml`, target: '_blank', rel: 'noopener' }, 'Actions → Simulador (dados fictícios)'), ', toque em “Run workflow”, escreva ', el('code', {}, '30'), ' em dias e confirme.'),
      el('li', {}, `Em uns 2 minutos, 30 dias de dados fictícios aparecem ${tipo === 'ar' ? 'na página do CO₂' : 'nas plantas'}. Depois ele roda sozinho a cada 15 minutos.`))
    : el('ol', { class: 'passos' },
      el('li', {}, 'Com o Thonny, copie para a placa os arquivos de ', el('code', {}, 'firmware/comum'), ' e de ', el('code', {}, pasta), ' (o passo a passo está no README do firmware).'),
      el('li', {}, 'Na placa, salve o ', el('code', {}, 'secrets_exemplo.py'), ' como ', el('code', {}, 'secrets.py'), ' com o Wi-Fi e este token em ', el('code', {}, 'TOKEN'), '.'),
      el('li', {}, 'Nunca coloque o token no GitHub nem mande por mensagem.'));
  const fundo = el('div', { class: 'janela-fundo', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Token da placa' },
    el('div', { class: 'janela' },
      el('div', { class: 'linha-entre' }, el('h2', { style: 'font-size:18px' }, novo ? 'Token novo' : 'Placa criada'), chipOrigem(origem)),
      el('p', { class: 'texto-suave', style: 'margin:0' }, `Placa “${placa}” · ${origem === 'simulado' ? 'simulada (dados fictícios)' : 'real'}`),
      el('div', { class: 'token' }, token),
      el('button', { type: 'button', class: 'botao', onclick: async () => { await ctx.copiar(token); } }, ctx.icone('copiar', { tam: 18, cor: '#fff' }), 'Copiar token'),
      el('div', { class: 'aviso-token' }, el('strong', {}, 'Ele só aparece agora.'), ' O banco guarda só uma impressão digital (hash) do token, não o token. Se perder, gere um novo.'),
      passos,
      el('button', { type: 'button', class: 'botao contorno', onclick: fechar }, 'Já guardei')));
  document.body.append(fundo);
}

function formNovaPlaca(ctx, aoCriar) {
  const { el } = ctx;
  let origem = 'simulado';
  let tipo = 'plantas';
  const nome = el('input', { class: 'input', maxlength: '40', value: 'Placa das plantas' });
  const temCo2 = !ctx.S.projetos || Boolean(ctx.S.projetos.co2);
  const plantasDisponiveis = Object.entries(PLANTAS).filter(([k]) => !ctx.S.projetos || ctx.S.projetos[k]);
  const marcadas = new Set(['cacto']);
  const ambiente = { ligado: true };
  const corpo = el('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  const montar = () => {
    corpo.replaceChildren(
      temCo2 ? el('div', { class: 'campo' }, el('span', {}, 'Que placa'),
        el('div', { class: 'escolha-tipo' }, [['plantas', 'Plantas e ambiente', 'Solo dos vasos, ar, pressão e luz'], ['ar', 'Ar do quarto', 'CO₂, temperatura e umidade (SCD41)']].map(([v, r, d]) => el('button', {
          type: 'button', class: `opcao${tipo === v ? ' marcada' : ''}`, 'aria-pressed': String(tipo === v),
          onclick: () => {
            if (tipo === v) return;
            tipo = v;
            if (['Placa das plantas', 'Ar do quarto'].includes(nome.value.trim())) nome.value = v === 'ar' ? 'Ar do quarto' : 'Placa das plantas';
            montar();
          },
        }, el('strong', {}, r), el('span', { class: 'mini' }, d))))) : null,
      el('label', { class: 'campo' }, el('span', {}, 'Nome'), nome),
      el('div', { class: 'campo' }, el('span', {}, 'Tipo'),
        el('div', { class: 'escolha-tipo' }, [['simulado', 'Simulada', 'Dados fictícios do simulador, para testar'], ['real', 'Real', 'ESP32 de verdade, com sensores']].map(([v, r, d]) => el('button', {
          type: 'button', class: `opcao${origem === v ? ' marcada' : ''} ${v === 'simulado' ? 'opcao-ficticio' : 'opcao-real'}`, 'aria-pressed': String(origem === v),
          onclick: () => { origem = v; montar(); },
        }, el('strong', {}, r), el('span', { class: 'mini' }, d))))),
      tipo === 'ar' ? el('p', { class: 'texto-suave', style: 'margin:0' }, 'A placa do ar mede CO₂, temperatura e umidade com o SCD41, a cada 5 minutos. Os números ficam na página “CO₂ e qualidade do ar”, separados da Estação do tempo.') : null,
      tipo === 'ar' ? null : el('div', { class: 'campo' }, el('span', {}, 'Sensor de solo em qual vaso'),
        plantasDisponiveis.map(([k, pl]) => el('button', {
          type: 'button', class: 'item-check', 'aria-pressed': String(marcadas.has(k)),
          onclick: () => { if (marcadas.has(k)) marcadas.delete(k); else marcadas.add(k); montar(); },
        }, el('span', { class: 'caixa' }, marcadas.has(k) ? '✓' : ''), `${pl.nome} (solo_${k})`))),
      tipo === 'ar' ? null : el('button', {
        type: 'button', class: 'item-check', 'aria-pressed': String(ambiente.ligado),
        onclick: () => { ambiente.ligado = !ambiente.ligado; montar(); },
      }, el('span', { class: 'caixa' }, ambiente.ligado ? '✓' : ''), 'Ambiente: temperatura, umidade e pressão (BME280) e luz (BH1750)'),
      el('button', {
        type: 'button', class: 'botao', onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const r = tipo === 'ar'
              ? ctx.ok(await ctx.sb.rpc('criar_dispositivo_ar', { p_casa: ctx.S.casaId, p_nome: nome.value.trim() || 'Ar do quarto', p_origem: origem }))
              : ctx.ok(await ctx.sb.rpc('criar_dispositivo', {
                p_casa: ctx.S.casaId, p_nome: nome.value.trim() || 'Placa', p_origem: origem,
                p_plantas: [...marcadas], p_ambiente: ambiente.ligado,
              }));
            limparCache();
            aoCriar();
            janelaToken(ctx, { token: r.token, placa: nome.value.trim(), origem, novo: false, tipo });
          } catch { ev.target.disabled = false; }
        },
      }, origem === 'simulado' ? 'Criar placa simulada' : 'Criar placa real'));
  };
  montar();
  return corpo;
}

function cartaoPlaca(ctx, d) {
  const { el } = ctx;
  const ultima = d.sensores.reduce((m, s) => (s.ultima?.medido_em > m ? s.ultima.medido_em : m), '');
  const atrasoMin = ultima ? (Date.now() - new Date(ultima).getTime()) / MIN : Infinity;
  const viva = d.ativo && atrasoMin <= limiteAtrasoMin(d);
  const total = d.sensores.reduce((s, x) => s + (x.n || 0), 0);
  const acao = async (fn, msg) => { try { await fn(); limparCache(); if (msg) ctx.toast(msg); ctx.render(); } catch { /* aviso já mostrado */ } };
  return el('section', { class: `card placa ${d.origem === 'simulado' ? 'placa-ficticia' : ''}` },
    el('div', { class: 'linha-entre' },
      el('div', { style: 'display:flex;flex-direction:column;gap:3px;min-width:0' },
        el('span', { class: 'sora', style: 'font-size:16px;font-weight:700' }, d.nome),
        el('span', { class: 'mini' }, `${d.modelo} · a cada ${Math.round(d.intervalo_s / 60)} min · token terminando em …${d.token_fim}${d.firmware ? ` · firmware ${d.firmware}` : ''}`)),
      chipOrigem(d.origem)),
    el('div', { class: 'status-placa' },
      el('span', { class: `bolinha ${!d.ativo ? 'pausada' : viva ? 'viva' : 'parada'}` }),
      el('span', {}, !d.ativo ? 'Pausada: recusa envios' : ultima ? `${viva ? 'Mandando dados' : 'Sem dados recentes'} · última leitura ${haQuanto(ultima)}` : 'Ainda não mandou nada')),
    el('div', { class: 'lista' }, d.sensores.map((s) => el('div', { class: 'linha-lista', style: 'align-items:flex-start' },
      el('span', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
        el('span', {}, s.grandeza === 'umidade_solo' ? `Solo · ${PLANTAS[s.projeto]?.nome || s.projeto}` : s.modelo === 'SCD41' ? `${s.nome} (SCD41)` : (NOMES_SENSOR[s.chave] || s.nome)),
        el('code', { class: 'mini' }, s.chave)),
      el('span', { class: 'mini', style: 'text-align:right' },
        s.ultima ? `${comUnidade(fmt(s.ultima.valor, DECIMAIS[s.grandeza] ?? 1), s.unidade)}${s.ultima.bruto !== null && s.ultima.bruto !== undefined ? ` (bruto ${fmt(s.ultima.bruto, 0)})` : ''}` : 'sem leitura',
        el('br'), `${fmt(s.n || 0, 0)} leituras`)))),
    el('button', { type: 'button', class: 'botao contorno', onclick: () => ctx.ir(`#/placa/${d.id}`) },
      d.origem === 'simulado' ? 'Montagem e calibração (demonstração)' : 'Montagem e calibração ao vivo'),
    el('div', { class: 'acoes-placa' },
      el('button', { type: 'button', class: 'botao contorno pequeno', onclick: () => acao(async () => {
        if (!window.confirm(`Gerar um token novo para “${d.nome}”? O atual para de funcionar na hora.`)) throw new Error('cancelado');
        const token = ctx.ok(await ctx.sb.rpc('novo_token_dispositivo', { p_dispositivo: d.id }));
        janelaToken(ctx, { token, placa: d.nome, origem: d.origem, novo: true, tipo: d.sensores.some((s) => s.grandeza === 'co2') ? 'ar' : 'plantas' });
      }) }, 'Novo token'),
      el('button', { type: 'button', class: 'botao contorno pequeno', onclick: () => acao(async () => {
        ctx.ok(await ctx.sb.rpc('definir_dispositivo_ativo', { p_dispositivo: d.id, p_ativo: !d.ativo }));
      }, d.ativo ? 'Placa pausada.' : 'Placa retomada.') }, d.ativo ? 'Pausar' : 'Retomar'),
      total ? el('button', { type: 'button', class: 'botao contorno pequeno', onclick: () => acao(async () => {
        const que = d.origem === 'simulado' ? 'fictícias' : 'REAIS';
        if (!window.confirm(`Apagar as ${fmt(total, 0)} leituras ${que} de “${d.nome}”? A placa continua cadastrada. Não dá para desfazer.`)) throw new Error('cancelado');
        const n = ctx.ok(await ctx.sb.rpc('apagar_leituras_dispositivo', { p_dispositivo: d.id }));
        ctx.toast(`${fmt(n, 0)} leituras apagadas.`);
      }) }, d.origem === 'simulado' ? 'Apagar dados fictícios' : 'Apagar leituras') : null,
      el('button', { type: 'button', class: 'botao contorno pequeno perigo', onclick: () => acao(async () => {
        if (!window.confirm(`Excluir a placa “${d.nome}” com os sensores e ${fmt(total, 0)} leituras? Não dá para desfazer.`)) throw new Error('cancelado');
        ctx.ok(await ctx.sb.rpc('excluir_dispositivo', { p_dispositivo: d.id }));
      }, 'Placa excluída.') }, 'Excluir')));
}

export async function telaPlacas(ctx) {
  const { el } = ctx;
  if (!ctx.ehDono()) { ctx.ir('#/inicio'); return el('div'); }
  let placas;
  try {
    placas = ctx.ok(await ctx.sb.rpc('placas_casa', { p_casa: ctx.S.casaId }));
  } catch {
    return el('div', { class: 'tela sem-nav' }, ctx.cabecalho('Placas e sensores', '#/perfil'),
      el('div', { class: 'conteudo' }, cartao(ctx, 'Falta o SQL 011', explicacao(ctx, 'Rode supabase/011_placas_e_leituras.sql no Supabase.'))));
  }
  const aberto = { form: !placas.length };
  const formArea = el('div');
  const montarForm = () => formArea.replaceChildren(aberto.form
    ? cartao(ctx, 'Nova placa', formNovaPlaca(ctx, () => { aberto.form = false; ctx.render(); }))
    : el('button', { type: 'button', class: 'botao', onclick: () => { aberto.form = true; montarForm(); } }, ctx.icone('mais', { tam: 18, cor: '#fff' }), 'Nova placa'));
  montarForm();
  return el('div', { class: 'tela sem-nav' },
    ctx.cabecalho('Placas e sensores', '#/perfil'),
    el('div', { class: 'conteudo' },
      el('p', { class: 'texto-suave', style: 'margin:0' }, 'Só você vê esta tela. Cada placa tem um token próprio para mandar leituras. Placa simulada manda dados fictícios (do simulador); placa real, dados do ESP32. A origem fica gravada em cada leitura e nunca muda.'),
      placas.map((d) => cartaoPlaca(ctx, d)),
      formArea));
}
