// Home Analysis — CO₂ e qualidade do ar do quarto (placa com o SCD41).
//
// O CO₂ é o melhor sinal de "ar parado": cada pessoa solta ~13 L/h dormindo.
// A página mostra o ar de agora, as noites, e mede a ventilação do quarto
// pelas quedas do CO₂ (o método do gás traçador, com o nosso próprio CO₂).

import { grafico, chipOrigem, fmt, CORES } from './graficos.js';
import { miniCard, cartao, explicacao, serie, haQuanto } from './plantas.js';
import { faixaCo2, FAIXAS_CO2, decaimentos, noites, comoEstava, C_FORA } from './qualidade_ar.js';

const HORA = 3600000;
const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
// CO₂ com o número completo (2.986 ppm): arredondar para "3 mil" perderia o que importa
const ppm = (v) => `${fmt(Math.round(v), 0)} ppm`;

function heroi(ctx) {
  const { el } = ctx;
  return el('section', { class: 'hero-planta' },
    el('button', { type: 'button', class: 'botao-icone claro voltar', 'aria-label': 'Voltar', onclick: () => ctx.ir('#/inicio') }, ctx.icone('voltar', { tam: 20 })),
    ctx.img3d('co2', 150, 'position:absolute;right:6px;bottom:-6px'),
    el('div', { style: 'position:relative;z-index:1;max-width:62%' },
      el('span', { class: 'mini' }, 'O ar do quarto'),
      el('h1', { class: 'sora', style: 'font-size:26px;margin:2px 0 0' }, 'CO₂ e qualidade do ar')));
}

const tela = (ctx, ...filhos) => ctx.el('div', { class: 'tela sem-nav' }, heroi(ctx), ctx.el('div', { class: 'conteudo', style: 'margin-top:14px' }, ...filhos));

function faixaOrigem(ctx, placa) {
  const { el } = ctx;
  return placa.origem === 'simulado'
    ? el('section', { class: 'faixa-origem ficticio', role: 'note' }, el('strong', {}, 'Dados fictícios'),
      el('span', {}, 'A placa do ar ainda é simulada: um quarto de 30 m³ com duas pessoas, porta e janela sorteadas a cada noite. As contas são as mesmas que vão rodar com o SCD41 de verdade.'))
    : el('section', { class: 'faixa-origem real', role: 'note' }, el('strong', {}, 'Dados reais'), el('span', {}, `Medidos pelo SCD41 da placa “${placa.nome}”.`));
}

export async function telaAr(ctx) {
  const { el } = ctx;
  let painel;
  try {
    painel = ctx.ok(await ctx.sb.rpc('painel_ar', { p_casa: ctx.S.casaId }));
  } catch (e) {
    const semBanco = /painel_ar|function|schema/i.test(e?.message || '');
    return tela(ctx, cartao(ctx, semBanco ? 'Falta o SQL 014' : 'Sem acesso',
      explicacao(ctx, semBanco ? 'Rode supabase/014_avisos_ao_vivo_ar_relatorio.sql no Supabase.' : 'O CO₂ e qualidade do ar não está liberado para você nesta casa.')));
  }
  const placas = painel.placas || [];
  const recente = (p) => p.sensores?.co2?.ultima && Date.now() - new Date(p.sensores.co2.ultima.medido_em).getTime() < 7 * 24 * HORA;
  const placa = placas.find((p) => p.origem === 'real' && recente(p)) || placas.find(recente) || placas[0];
  if (!placa) {
    return tela(ctx,
      cartao(ctx, 'Ainda sem a placa do ar',
        explicacao(ctx, 'A placa do ar é um ESP32 com o sensor SCD41 (CO₂ de verdade, por infravermelho, mais temperatura e umidade). Dá para começar antes de comprar: crie uma placa do ar simulada em Perfil → Placas e o simulador manda dados fictícios de um quarto.'),
        ctx.ehDono() ? el('button', { type: 'button', class: 'botao', onclick: () => ctx.ir('#/placas') }, 'Criar a placa do ar') : null),
      cartaoFisica(ctx));
  }
  const s = placa.sensores || {};
  const ult = (g) => s[g]?.ultima || null;
  const co2 = ult('co2')?.valor;
  const f = Number.isFinite(co2) ? faixaCo2(co2) : null;
  // 7 dias de 5 em 5 minutos (2.016 pontos) para as noites e as quedas
  const passo = Math.max(1, Math.round(placa.intervalo_s / 60));
  const [serieCo2, serieT, serieU] = await Promise.all([
    serie(ctx, s.co2?.id, 7, passo).catch(() => []),
    serie(ctx, s.temperatura?.id, 7, 60).catch(() => []),
    serie(ctx, s.umidade_ar?.id, 7, 60).catch(() => []),
  ]);
  const blocos = [faixaOrigem(ctx, placa)];

  blocos.push(el('section', { class: 'card cartao-co2', style: f ? `border-color:${f.cor}55` : '' },
    el('div', { class: 'linha-entre' }, el('span', { class: 'mini' }, `Agora · ${placa.nome}`), chipOrigem(placa.origem)),
    f ? el('div', { class: 'destaque-co2' },
      el('strong', { class: 'sora', style: `font-size:40px;color:${f.cor}` }, fmt(Math.round(co2), 0)),
      el('span', { class: 'texto-suave' }, 'ppm de CO₂'),
      el('span', { class: 'etiqueta', style: `background:${f.cor};color:#fff` }, f.nome)) : el('span', {}, 'Sem leitura de CO₂ ainda.'),
    f ? el('span', {}, f.dica) : null,
    el('div', { class: 'grade-mini' },
      Number.isFinite(ult('temperatura')?.valor) ? miniCard(ctx, { titulo: 'Temperatura', valor: fmt(ult('temperatura').valor, 1), unidade: '°C', origem: placa.origem, cor: CORES.temp }) : null,
      Number.isFinite(ult('umidade_ar')?.valor) ? miniCard(ctx, { titulo: 'Umidade', valor: fmt(ult('umidade_ar').valor, 0), unidade: '%', origem: placa.origem, cor: CORES.umid }) : null),
    ult('co2') ? el('span', { class: 'mini' }, `Última leitura ${haQuanto(ult('co2').medido_em)} · uma a cada ${Math.round(placa.intervalo_s / 60)} min`) : null,
    placa.alerta_desde ? el('span', { class: 'aviso-suave' }, `Acima de ${ppm(painel.limites.alto)} desde ${fmtHora.format(new Date(placa.alerta_desde))}.`) : null));

  if (serieCo2.length) {
    const pts = serieCo2.map((x) => [x.t, x.y]);
    blocos.push(cartao(ctx, 'Últimos 7 dias',
      grafico({
        titulo: 'CO₂ no quarto', altura: 200, unidade: 'ppm', decimais: 0, yMin: 350,
        series: [{ nome: 'CO₂', pontos: pts, cor: '#5B3E96', origem: placa.origem, unidade: 'ppm' }],
        linhasH: [{ y: 1000, rotulo: 'bom até 1.000', cor: '#6BAF5B' }, { y: painel.limites.alto, rotulo: `aviso: ${fmt(painel.limites.alto, 0)}`, cor: '#E07B39' }],
        resumo: 'CO₂ do quarto nos últimos 7 dias: sobe à noite com gente dormindo e cai quando a porta ou a janela abre.',
      }),
      serieT.length || serieU.length ? grafico({
        titulo: 'Temperatura do quarto', altura: 150, unidade: '°C', decimais: 1,
        series: [{ nome: 'Temperatura', pontos: serieT.map((x) => [x.t, x.y]), cor: CORES.temp, origem: placa.origem, unidade: '°C', decimais: 1 }],
        resumo: 'Temperatura do quarto.',
      }) : null));

    const ns = noites(serieCo2, { passoMin: passo }).slice(0, 5);
    if (ns.length) {
      blocos.push(cartao(ctx, 'As noites',
        el('div', { class: 'lista' }, ns.map((n) => el('div', { class: 'linha-lista', style: 'align-items:flex-start' },
          el('span', { style: 'display:flex;flex-direction:column;gap:2px' },
            el('span', {}, `Noite de ${n.noite.slice(8, 10)}/${n.noite.slice(5, 7)}`),
            el('span', { class: 'mini' }, `pico de ${ppm(n.maximo)} às ${fmtHora.format(new Date(n.hora_pico))} · média ${ppm(n.media)}`)),
          el('strong', { style: `color:${faixaCo2(n.maximo).cor};text-align:right` },
            n.horas_acima_1000 > 0 ? `${fmt(n.horas_acima_1000, 1)} h acima de 1.000` : 'sempre bom')))),
        explicacao(ctx, 'Das 20h às 10h. Acima de 1.000 ppm o sono fica mais leve e muita gente acorda com dor de cabeça; com porta e janela fechadas e duas pessoas, um quarto pequeno passa de 2.000 ppm de madrugada.')));
    }

    const ds = decaimentos(serieCo2).slice(0, 6);
    blocos.push(cartao(ctx, 'Ventilação do quarto',
      ds.length ? el('div', { class: 'lista' }, ds.map((d) => el('div', { class: 'linha-lista', style: 'align-items:flex-start' },
        el('span', { style: 'display:flex;flex-direction:column;gap:2px' },
          el('span', {}, fmtDiaHora.format(new Date(d.inicio))),
          el('span', { class: 'mini' }, `${ppm(d.c0)} → ${ppm(d.c1)} em ${Math.round((d.fim - d.inicio) / 60000)} min · ${comoEstava(d.lambda)}`)),
        el('strong', {}, `${fmt(d.lambda, 1)} trocas/h`))))
        : el('span', { class: 'mini' }, 'Ainda sem nenhuma queda de CO₂ boa para medir (precisa de uns 20 minutos caindo, sem ninguém respirando no quarto).'),
      explicacao(ctx, `Quando o quarto fica vazio, o CO₂ cai sozinho até o ar de fora (~${C_FORA} ppm), e cai mais rápido quanto mais ar entra: C − ${C_FORA} = (C₀ − ${C_FORA})·e^(−λt). A inclinação do logaritmo dá λ, as trocas de ar por hora. Porta e janela fechadas: perto de 0,5 por hora. Porta aberta: 1,5 a 3. Janela aberta: 3 ou mais. É o mesmo método que engenheiros usam para medir ventilação, só que com o CO₂ que a gente mesmo soltou à noite.`)));
  }

  blocos.push(cartaoFisica(ctx));
  return tela(ctx, ...blocos);
}

function cartaoFisica(ctx) {
  const { el } = ctx;
  return cartao(ctx, 'Faixas de CO₂',
    el('div', { class: 'lista' }, FAIXAS_CO2.map((f, i) => el('div', { class: 'linha-lista' },
      el('span', {}, el('span', { class: 'amostra-cor', style: `background:${f.cor}` }), ` ${f.nome}`),
      el('strong', {}, Number.isFinite(f.ate) ? `até ${ppm(f.ate)}` : `acima de ${ppm(FAIXAS_CO2[i - 1].ate)}`)))),
    explicacao(ctx, 'O ar de fora tem ~425 ppm (partes por milhão). O CO₂ do quarto não faz mal nesses níveis, mas mostra quanto o ar está parado: junto com ele ficam a umidade, os cheiros e os vírus no ar. O SCD41 mede CO₂ de verdade (por absorção de infravermelho), não "CO₂ equivalente" como sensores baratos de gás. Ele se calibra sozinho supondo que vê ar de fora pelo menos uma vez por semana: abrir a janela de vez em quando basta.'));
}
