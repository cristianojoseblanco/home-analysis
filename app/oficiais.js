// Home Analysis — Estação do tempo × fontes oficiais (ERA5 e INMET).
// O cartão compara a placa com a reanálise ERA5 (sempre disponível, pelo
// Open-Meteo, com uns 5 dias de atraso) e com a estação do INMET escolhida
// (se o dono configurou o token do INMET). Ver as contas em comparar.js.

import { grafico, chipFonte, fmt, CORES } from './graficos.js';
import { sensor, modelo, externo } from './fontes.js';
import { cartao, explicacao } from './plantas.js';
import { urlEra5, seriesEra5, seriesInmet, parearPorHora, estatisticas, viesPorHora, km } from './comparar.js';
import { nivelDoMar } from './atmosfera.js';

const DIA = 86400000;
const HORA = 3600000;
const ESTACOES = [
  { codigo: 'A771', nome: 'São Paulo · Interlagos', lat: -23.7244, lon: -46.6775, alt: 771 },
  { codigo: 'A701', nome: 'São Paulo · Mirante de Santana', lat: -23.4963, lon: -46.6201, alt: 786 },
  { codigo: 'A755', nome: 'Barueri', lat: -23.5239, lon: -46.8694, alt: 777 },
  { codigo: 'A765', nome: 'Bertioga', lat: -23.8447, lon: -46.1433, alt: 5 },
];
// "+1,2", "−0,4" e "0,0" (sem sinal quando arredonda para zero)
const sinal = (x, d = 1) => `${Number(Math.abs(x).toFixed(d)) === 0 ? '' : x > 0 ? '+' : '−'}${fmt(Math.abs(x), d)}`;
const cacheEra5 = new Map();

async function buscarEra5(lat, lon) {
  const chave = `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)},${new Date().toISOString().slice(0, 10)}`;
  if (cacheEra5.has(chave)) return cacheEra5.get(chave);
  const r = await fetch(urlEra5(lat, lon, Date.now() - 24 * DIA, Date.now()), { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`ERA5: HTTP ${r.status}`);
  const s = seriesEra5(await r.json());
  cacheEra5.set(chave, s);
  return s;
}

function blocoComparacao(ctx, { nome, ref, placa, unidade, casas, origem, refRotulo }) {
  const { el } = ctx;
  const pares = parearPorHora(placa, ref);
  const e = estatisticas(pares);
  if (!e || e.n < 24) return el('span', { class: 'mini' }, `${nome}: menos de um dia de horas em comum com ${refRotulo} ainda.`);
  const ultimos = pares.filter((p) => p.t > pares[pares.length - 1].t - 10 * DIA);
  const porHora = viesPorHora(pares).filter((h) => h.n >= 3);
  return el('div', { class: 'bloco-relatorio' },
    el('strong', {}, nome),
    el('div', { class: 'lista' },
      el('div', { class: 'linha-lista' }, el('span', {}, 'Diferença média (viés)'), el('strong', {}, `${sinal(e.vies, casas)} ${unidade}`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Erro típico (RMSE)'), el('strong', {}, `${fmt(e.rmse, casas)} ${unidade}`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Correlação'), el('strong', {}, `r = ${fmt(e.r, 2)} (${fmt(e.n, 0)} horas)`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Correção para a casa (nosso modelo)'), el('strong', {}, `placa ≈ ${fmt(e.a, casas)} + ${fmt(e.b, 2)} × ${refRotulo}`))),
    grafico({
      titulo: `${nome}: placa e ${refRotulo}`, altura: 170, unidade, decimais: casas,
      series: [
        { nome: 'Placa', pontos: ultimos.map((p) => [p.t, p.placa]), cor: CORES.temp, origem, fonte: sensor(origem), unidade, decimais: casas },
        { nome: refRotulo, pontos: ultimos.map((p) => [p.t, p.ref]), cor: CORES.tempo, espessura: 1.4, fonte: externo(refRotulo), unidade, decimais: casas },
      ],
      resumo: `${nome} da placa e de ${refRotulo} nas horas em comum.`,
    }),
    porHora.length >= 12 ? grafico({
      titulo: `Diferença por hora do dia (${nome.toLowerCase()})`, altura: 140, unidade, decimais: casas, eixoX: 'hora_do_dia', xMin: 0, xMax: 23 * HORA,
      series: [{ nome: 'Placa − referência', pontos: porHora.map((h) => [h.hora * HORA, h.vies]), cor: CORES.press, origem, fonte: modelo(origem), unidade, decimais: casas }],
      linhasH: [{ y: 0, cor: '#9A949E' }],
      resumo: 'Diferença média entre a placa e a referência em cada hora do dia.',
    }) : null);
}

export async function cartaoOficiais(ctx, { esc, temp, press, casa, altitude }) {
  const { el } = ctx;
  const temLocal = casa && casa.latitude !== null && casa.latitude !== undefined;
  if (!temLocal || !(temp.length || press.length)) return null;
  const titulo = () => el('div', { class: 'titulo-fonte' }, el('h2', { style: 'font-size:17px;margin:0' }, 'Placa × ERA5 e INMET'),
    el('div', { class: 'chips-fonte' }, chipFonte(sensor(esc.temperatura?.origem || 'simulado'), { pequeno: true }),
      chipFonte(externo('ERA5'), { pequeno: true }), chipFonte(externo('INMET'), { pequeno: true })));
  const caixa = el('section', { class: 'card' }, titulo(), el('span', { class: 'mini' }, 'Buscando a reanálise ERA5…'));
  (async () => {
    const lat = Number(casa.latitude), lon = Number(casa.longitude);
    const [era5, oficial] = await Promise.all([
      buscarEra5(lat, lon).catch(() => null),
      ctx.sb.rpc('dados_oficiais', { p_casa: ctx.S.casaId, p_desde: new Date(Date.now() - 24 * DIA).toISOString() }).then((r) => (r.error ? null : r.data)),
    ]);
    const origemT = esc.temperatura?.origem || 'simulado';
    const origemP = esc.pressao?.origem || 'simulado';
    const ficticio = [origemT, origemP].includes('simulado');
    // pressão: as duas ao nível do mar (a placa corrigida pela altitude da casa)
    const tPorHora = new Map(temp.map((p) => [Math.round(p.t / HORA), p.y]));
    const pressMar = press.map((p) => ({ t: p.t, y: nivelDoMar(p.y, altitude, tPorHora.get(Math.round(p.t / HORA)) ?? 20) })).filter((p) => Number.isFinite(p.y));
    const filhos = [titulo()];
    if (ficticio) {
      filhos.push(el('div', { class: 'faixa-origem ficticio compacta' }, el('span', {}, 'A placa ainda é fictícia: a diferença abaixo mede o simulador, não o microclima da varanda. Com o sensor real, o mesmo cartão mostra quanto a casa foge da região.')));
    }
    // ERA5
    if (era5 && era5.temperatura.length) {
      const ultimaEra5 = era5.temperatura[era5.temperatura.length - 1].t;
      filhos.push(el('div', { class: 'linha-entre' }, el('strong', {}, 'ERA5 (reanálise do ECMWF)'), chipFonte(externo('ERA5'), { pequeno: true })),
        el('span', { class: 'mini' }, `Grade de ~30 km. Disponível até ${new Date(ultimaEra5).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (chega com uns 5 dias de atraso).`),
        blocoComparacao(ctx, { nome: 'Temperatura', ref: era5.temperatura, placa: temp, unidade: '°C', casas: 1, origem: origemT, refRotulo: 'ERA5' }),
        blocoComparacao(ctx, { nome: 'Pressão ao nível do mar', ref: era5.pressaoMar, placa: pressMar, unidade: 'hPa', casas: 1, origem: origemP, refRotulo: 'ERA5' }));
    } else {
      filhos.push(el('span', { class: 'mini' }, 'Não deu para buscar a ERA5 agora (sem internet?).'));
    }
    // INMET
    if (oficial) {
      const est = ESTACOES.find((x) => x.codigo === oficial.estacao);
      const inmet = seriesInmet(oficial.leituras);
      if (oficial.estacao && inmet.temperatura.length) {
        const pressMarInmet = inmet.pressao.map((p) => ({ t: p.t, y: nivelDoMar(p.y, est?.alt ?? altitude, 20) }));
        filhos.push(el('div', { class: 'linha-entre' }, el('strong', {}, `INMET ${oficial.estacao}${est ? ` · ${est.nome}` : ''}`), chipFonte(externo(`INMET ${oficial.estacao}`), { pequeno: true })),
          el('span', { class: 'mini' }, `${est ? `A ${fmt(km(lat, lon, est.lat, est.lon), 0)} km da casa. ` : ''}Estação automática oficial, de hora em hora.`),
          blocoComparacao(ctx, { nome: 'Temperatura', ref: inmet.temperatura, placa: temp, unidade: '°C', casas: 1, origem: origemT, refRotulo: 'INMET' }),
          blocoComparacao(ctx, { nome: 'Pressão ao nível do mar', ref: pressMarInmet, placa: pressMar, unidade: 'hPa', casas: 1, origem: origemP, refRotulo: 'INMET' }));
      } else if (oficial.erro) {
        filhos.push(el('div', { class: 'aviso-suave' }, `INMET: ${oficial.erro.texto}`));
      } else if (oficial.tem_token && oficial.estacao) {
        filhos.push(el('span', { class: 'mini' }, `INMET ${oficial.estacao}: esperando a primeira busca (uma vez por hora).`));
      }
      if (ctx.ehDono()) filhos.push(configuracaoInmet(ctx, oficial, lat, lon));
    }
    filhos.push(explicacao(ctx, 'A diferença placa − referência mostra o microclima: sol batendo na caixinha, parede quente, sombra. Erro do sensor aparece parecido o dia todo; sol na caixa aparece só nas horas de sol (veja a diferença por hora do dia). A reta "placa ≈ a + b × referência" (nosso modelo, por mínimos quadrados) é o downscaling mais simples: corrige o dado da região para o ponto exato da casa.'));
    caixa.replaceChildren(...filhos.filter(Boolean));
  })();
  return caixa;
}

function configuracaoInmet(ctx, oficial, lat, lon) {
  const { el } = ctx;
  const perto = ESTACOES.map((e) => ({ ...e, km: km(lat, lon, e.lat, e.lon) })).sort((a, b) => a.km - b.km);
  const token = el('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: oficial.tem_token ? `guardado (termina em ${oficial.token_fim})` : 'token do INMET' });
  return el('details', { class: 'detalhes' },
    el('summary', {}, oficial.tem_token ? 'Estação do INMET (só você vê)' : 'Comparar também com o INMET (só você vê)'),
    el('p', { class: 'texto-suave', style: 'margin:8px 0' }, 'A API do INMET pede um token pessoal, de graça: mande um e-mail para cadastro.act@inmet.gov.br pedindo acesso à API de dados das estações. O token fica guardado só no banco (o app nunca mostra de volta) e o servidor busca a estação uma vez por hora.'),
    el('label', { class: 'campo' }, el('span', {}, 'Estação'),
      el('select', { class: 'input', onchange: async (e) => {
        const { error } = await ctx.sb.rpc('configurar_projetos', { p_casa: ctx.S.casaId, p_itens: [{ chave: 'estacao', config: { inmet_estacao: e.target.value } }] });
        ctx.toast(error ? error.message : 'Estação escolhida.');
      } },
      el('option', { value: '', disabled: true, selected: !oficial.estacao }, 'Escolha'),
      perto.map((e) => el('option', { value: e.codigo, selected: e.codigo === oficial.estacao }, `${e.codigo} · ${e.nome} (${fmt(e.km, 0)} km)`)))),
    el('label', { class: 'campo' }, el('span', {}, 'Token'), token),
    el('div', { class: 'duas-colunas' },
      el('button', { type: 'button', class: 'botao contorno pequeno', onclick: async () => {
        if (!token.value.trim()) { ctx.toast('Cole o token primeiro.'); return; }
        const { error } = await ctx.sb.rpc('definir_token_inmet', { p_casa: ctx.S.casaId, p_token: token.value.trim() });
        token.value = '';
        ctx.toast(error ? error.message : 'Token guardado. A primeira busca sai em até 1 hora.');
      } }, 'Guardar token'),
      oficial.tem_token ? el('button', { type: 'button', class: 'botao contorno pequeno perigo', onclick: async () => {
        const { error } = await ctx.sb.rpc('definir_token_inmet', { p_casa: ctx.S.casaId, p_token: null });
        ctx.toast(error ? error.message : 'Token apagado.');
        ctx.render();
      } }, 'Apagar token') : null));
}
