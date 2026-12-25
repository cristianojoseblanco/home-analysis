// Home Analysis — caber no plano grátis do Supabase (cartão do Perfil, só o dono).
//
// O plano grátis dá 500 MB de banco e 500 mil chamadas de funções por mês.
// O que mais cresce são as leituras das placas. Por isso, depois de 90 dias
// cada leitura vira parte da média, do mínimo e do máximo da sua hora: o
// gráfico de meses atrás continua igual, com 6 a 12 vezes menos linhas.
// A conta da projeção:
//   • leituras guardadas: no ritmo atual, chegam a "por dia × 90 dias" e param
//     de crescer (as mais velhas viram médias);
//   • médias por hora: crescem 24 linhas por sensor por dia, para sempre.
// Sem dependências no topo: as contas rodam nos testes (Node).

const MB = 1024 * 1024;

export function bytesTexto(b) {
  if (!Number.isFinite(b)) return '–';
  if (b < 1024) return `${Math.round(b)} bytes`;
  if (b < MB) return `${fmtNum(b / 1024, b < 10 * 1024 ? 1 : 0)} kB`;
  if (b < 1024 * MB) return `${fmtNum(b / MB, b < 10 * MB ? 1 : 0)} MB`;
  return `${fmtNum(b / (1024 * MB), 1)} GB`;
}

function fmtNum(v, casas = 0) {
  return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }).format(v);
}

// Números grandes por extenso: 950 · 12 mil · 2,5 mil · 1,2 milhão · 3,4 milhões.
export function porExtenso(n) {
  if (!Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a < 1000) return fmtNum(n, 0);
  if (a < 1e6) return `${fmtNum(n / 1e3, a < 1e4 ? 1 : 0).replace(/,0$/, '')} mil`;
  if (a < 1e9) {
    const v = n / 1e6;
    const t = fmtNum(v, Math.abs(v) < 10 ? 1 : 0).replace(/,0$/, '');
    return `${t} ${Math.abs(v) < 2 ? 'milhão' : 'milhões'}`;
  }
  const v = n / 1e9;
  const t = fmtNum(v, Math.abs(v) < 10 ? 1 : 0).replace(/,0$/, '');
  return `${t} ${Math.abs(v) < 2 ? 'bilhão' : 'bilhões'}`;
}

// uso: a resposta de uso_do_plano. Devolve a projeção (anos até o limite etc.).
export function projecao(uso) {
  const l = uso.leituras || {};
  const h = uso.medias_hora || {};
  const bpl = l.bytes_por_linha || 120;          // bytes por leitura (com o índice)
  const bph = h.bytes_por_linha || 110;          // bytes por média de hora
  const porDia = l.por_dia || 0;
  const sensores = l.sensores_ativos || 0;
  const guardar = uso.guardar_dias || 90;
  const outros = Math.max(0, uso.banco_bytes - (l.bytes || 0) - (h.bytes || 0));
  const leiturasEstavel = porDia * guardar * bpl;
  const crescimentoDia = sensores * 24 * bph;
  const fixo = outros + Math.max(leiturasEstavel, l.bytes || 0) + (h.bytes || 0);
  const folga = uso.limite_bytes - fixo;
  const dias = crescimentoDia > 0 ? folga / crescimentoDia : Infinity;
  return {
    usoPct: (100 * uso.banco_bytes) / uso.limite_bytes,
    leiturasEstavel, crescimentoDia, fixo,
    anos: dias / 365.25,
    cabe: folga > 0,
  };
}

const linha = (ctx, r, v) => ctx.el('div', { class: 'linha-lista' }, ctx.el('span', {}, r), ctx.el('strong', {}, v));

export async function cartaoPlano(ctx) {
  const { el } = ctx;
  const caixa = el('section', { class: 'card' }, el('h2', { style: 'font-size:17px' }, 'Uso do plano grátis'), el('span', { class: 'mini' }, 'Carregando…'));
  (async () => {
    let uso;
    try {
      uso = ctx.ok(await ctx.sb.rpc('uso_do_plano', { p_casa: ctx.S.casaId }));
    } catch (e) {
      caixa.replaceChildren(el('h2', { style: 'font-size:17px' }, 'Uso do plano grátis'),
        el('p', { class: 'texto-suave', style: 'margin:0' }, /function|schema/i.test(e?.message || '') ? 'Rode o supabase/014_avisos_ao_vivo_ar_relatorio.sql para ver o uso.' : 'Não deu para ler o uso agora.'));
      return;
    }
    const p = projecao(uso);
    const f = uso.funcao || {};
    const pctF = f.limite_mes ? (100 * f.mes) / f.limite_mes : 0;
    const barra = (pct, cor) => el('div', { class: 'barra-uso', role: 'img', 'aria-label': `${fmtNum(pct, 1)}% usado` },
      el('span', { style: `width:${Math.min(100, Math.max(1, pct)).toFixed(1)}%;background:${cor}` }));
    const comp = uso.compactacao;
    caixa.replaceChildren(
      el('h2', { style: 'font-size:17px' }, 'Uso do plano grátis'),
      el('span', { class: 'mini' }, 'Só você vê. O banco é um só para as duas casas.'),
      el('div', { class: 'uso-bloco' },
        el('div', { class: 'linha-entre' }, el('strong', {}, 'Banco de dados'),
          el('span', { class: 'texto-suave' }, `${fmtNum(p.usoPct, 1)}% (${bytesTexto(uso.banco_bytes)} de ${bytesTexto(uso.limite_bytes)})`)),
        barra(p.usoPct, p.usoPct > 80 ? '#C2532B' : '#2F7D52')),
      el('div', { class: 'uso-bloco' },
        el('div', { class: 'linha-entre' }, el('strong', {}, 'Chamadas da função de avisos'),
          el('span', { class: 'texto-suave' }, `${fmtNum(pctF, 1)}% (${porExtenso(f.mes || 0)} de ${porExtenso(f.limite_mes || 500000)} no mês)`)),
        barra(pctF, pctF > 80 ? '#C2532B' : '#3B7DD8')),
      el('div', { class: 'lista' },
        linha(ctx, 'Leituras guardadas', `${porExtenso(uso.leituras.total)} (${bytesTexto(uso.leituras.bytes)})`),
        linha(ctx, 'Chegando por dia', `${porExtenso(uso.leituras.por_dia || 0)} de ${uso.leituras.sensores_ativos || 0} sensores`),
        linha(ctx, 'Médias por hora (mais de 90 dias)', `${porExtenso(uso.medias_hora.total)} (${bytesTexto(uso.medias_hora.bytes)})`),
        linha(ctx, 'Avisos este mês', porExtenso(uso.avisos_mes || 0)),
        comp ? linha(ctx, 'Última compactação', `${new Date(comp.em).toLocaleDateString('pt-BR')} · ${porExtenso(comp.leituras)} leituras viraram médias`) : null),
      el('p', { class: 'texto-suave', style: 'margin:0' }, p.cabe
        ? (Number.isFinite(p.anos) ? `No ritmo de hoje, o banco leva ${p.anos >= 10 ? 'mais de 10 anos' : `cerca de ${fmtNum(p.anos, 1)} anos`} para encher. As leituras ficam ${uso.guardar_dias} dias como chegaram; depois disso, cada hora vira média, mínimo e máximo (o gráfico de meses atrás continua igual).`
          : 'O banco quase não cresce no ritmo de hoje.')
        : 'Atenção: no ritmo de hoje as leituras não cabem no plano. Diminua o número de placas simuladas ou aumente o intervalo de leitura.'),
      el('p', { class: 'mini', style: 'margin:0' }, 'O plano grátis também pausa o projeto depois de 7 dias sem uso. As leituras que as placas e o simulador mandam devem manter ele ativo; se um dia pausar, dá para religar no painel do Supabase. E ele não tem backup automático.'));
  })();
  return caixa;
}
