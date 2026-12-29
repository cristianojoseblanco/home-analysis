// Home Analysis — aba Alertas: o que está aberto agora e, embaixo, cada aviso
// que a pessoa recebeu nos últimos 30 dias, numa caixinha, separado por dia.
// O que foi desligado no Perfil não vai para o celular, mas aparece aqui
// ("só no app"). Fictício continua marcado como fictício.

export const FUSO = 'America/Sao_Paulo';

// Tipo do aviso → projeto, ícone e para onde vai quando não tem endereço.
export const TIPOS = {
  sos: { projeto: 'Fora de casa', icone: 'alerta', url: '#/fora' },
  chegada: { projeto: 'Fora de casa', icone: 'chegada', url: '#/fora' },
  quarto: { projeto: 'Quarto', icone: 'cama', url: '#/quarto' },
  encomenda: { projeto: 'Encomendas', icone: 'pacote', url: '#/encomendas' },
  banho: { projeto: 'Banho', icone: 'onda', url: '#/banho' },
  rega: { projeto: 'Plantas', icone: 'gota', url: '#/inicio' },
  placa: { projeto: 'Placas', icone: 'chip', url: '#/vigia' },
  internet: { projeto: 'Internet', icone: 'wifi', url: '#/internet' },
  chuva: { projeto: 'Tempo', icone: 'nuvem', url: '#/guarda-chuva' },
  guarda_chuva: { projeto: 'Tempo', icone: 'nuvem', url: '#/guarda-chuva' },
  ar: { projeto: 'Ar do quarto', icone: 'vento', url: '#/ar' },
  relatorio: { projeto: 'Relatório', icone: 'relatorio', url: '#/relatorio' },
  teste: { projeto: 'Teste', icone: 'sino', url: '#/perfil' },
};
export const tipoDe = (t) => TIPOS[t] || { projeto: 'Avisos', icone: 'sino', url: '#/inicio' };

const fmtChave = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });

// "2026-12-29" no calendário da casa
export const chaveDia = (quando) => fmtChave.format(new Date(quando));

export function rotuloDia(chave, agora = new Date()) {
  const hoje = chaveDia(agora);
  const ontem = chaveDia(new Date(new Date(`${hoje}T12:00:00Z`).getTime() - 86400000));
  if (chave === hoje) return 'Hoje';
  if (chave === ontem) return 'Ontem';
  const t = fmtDia.format(new Date(`${chave}T12:00:00Z`)).replace(/\./g, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Lista (mais novos primeiro) → [{ chave, rotulo, itens }]
export function agruparPorDia(lista, agora = new Date()) {
  const grupos = [];
  for (const n of lista) {
    const chave = chaveDia(n.criada_em);
    let g = grupos[grupos.length - 1];
    if (!g || g.chave !== chave) {
      g = { chave, rotulo: rotuloDia(chave, agora), itens: [] };
      grupos.push(g);
    }
    g.itens.push(n);
  }
  return grupos;
}

// "há 5 min" para os de até 1 hora; depois, a hora.
export function horaDoAviso(quando, agora = new Date()) {
  const min = Math.round((agora - new Date(quando)) / 60000);
  const h = fmtHora.format(new Date(quando));
  if (min < 1) return `${h} · agora`;
  if (min < 60) return `${h} · há ${min} min`;
  return h;
}

// Filtros que fazem sentido para esta lista: todos, urgentes (se houver) e cada projeto.
export function filtrosDisponiveis(lista) {
  const projetos = [];
  for (const n of lista) {
    const p = tipoDe(n.tipo).projeto;
    if (!projetos.includes(p)) projetos.push(p);
  }
  return ['Todos', ...(lista.some((n) => n.urgente) ? ['Urgentes'] : []), ...projetos];
}

export function filtrar(lista, filtro) {
  if (!filtro || filtro === 'Todos') return lista;
  if (filtro === 'Urgentes') return lista.filter((n) => n.urgente);
  return lista.filter((n) => tipoDe(n.tipo).projeto === filtro);
}

// ---------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------
export async function telaAlertas(ctx) {
  const { el, sb, S, icone } = ctx;
  const desde = new Date(Date.now() - 30 * 86400000).toISOString();
  const [abertos, avisos] = await Promise.all([
    sb.rpc('alertas_abertos', { p_casa: S.casaId }),
    sb.from('notificacoes')
      .select('id, tipo, titulo, corpo, url, ficticio, urgente, criada_em, lida_em, so_app')
      .or(`casa_id.eq.${S.casaId},casa_id.is.null`)
      .gte('criada_em', desde)
      .order('criada_em', { ascending: false })
      .limit(200),
  ]);
  const erro = abertos.error || avisos.error;
  if (erro) {
    const semBanco = /alertas_abertos|so_app|lida_em|function|schema|column/i.test(erro.message || '');
    return el('div', { class: 'tela' },
      el('header', { class: 'cabecalho' }, el('span'), el('h1', {}, 'Alertas'), el('span')),
      el('div', { class: 'conteudo' },
        el('section', { class: 'card' },
          el('h2', { style: 'font-size:17px' }, semBanco ? 'Falta atualizar o banco' : 'Não deu para carregar'),
          el('span', { class: 'mini' }, semBanco
            ? (ctx.ehDono() ? 'Rode supabase/015_relatorio_alertas.sql no SQL Editor do Supabase.' : 'Peça para o Cristiano atualizar o banco do app.')
            : (erro.message || '')))),
      ctx.nav('#/alertas'));
  }

  const agora = new Date();
  const lista = avisos.data || [];
  const naoLidos = new Set(lista.filter((n) => !n.lida_em).map((n) => n.id));
  let filtro = filtrosDisponiveis(lista).includes(S.filtroAlertas) ? S.filtroAlertas : 'Todos';

  const selo = (ficticio) => (ficticio ? el('span', { class: 'origem origem-ficticio pequeno' }, 'fictício') : null);

  // O que está aberto agora
  const itensAbertos = abertos.data || [];
  const secaoAgora = el('section', { class: 'agora-lista', 'aria-label': 'Aberto agora' },
    el('div', { class: 'secao-titulo' }, el('h2', {}, 'Agora'),
      el('span', { class: 'mini' }, itensAbertos.length ? `${itensAbertos.length} em aberto` : '')),
    itensAbertos.length
      ? itensAbertos.map((a) => el('button', {
        type: 'button', class: `caixa-alerta aberto${a.urgente ? ' urgente' : ''}${a.ficticio ? ' ficticio' : ''}`,
        onclick: () => ctx.ir(a.url || tipoDe(a.tipo).url),
      },
        el('span', { class: 'caixa-icone' }, icone(tipoDe(a.tipo).icone, { tam: 20 })),
        el('span', { class: 'caixa-corpo' },
          el('span', { class: 'caixa-topo' }, el('strong', {}, a.titulo), selo(a.ficticio)),
          el('span', { class: 'caixa-texto' }, a.texto),
          el('span', { class: 'mini' }, `${tipoDe(a.tipo).projeto} · aberto`))))
      : el('div', { class: 'caixa-alerta calmo' },
        el('span', { class: 'caixa-icone' }, icone('casa', { tam: 20 })),
        el('span', { class: 'caixa-corpo' },
          el('strong', {}, 'Nada em aberto'),
          el('span', { class: 'caixa-texto' }, 'Nada pedindo atenção agora nos projetos que você vê.'))));

  // Histórico
  const chips = el('div', { class: 'chips-filtro', role: 'group', 'aria-label': 'Filtrar alertas' });
  const historico = el('div', { class: 'historico' });
  const pintar = () => {
    chips.replaceChildren(...filtrosDisponiveis(lista).map((f) => el('button', {
      type: 'button', class: f === filtro ? 'ativo' : '', 'aria-pressed': String(f === filtro),
      onclick: () => { filtro = f; S.filtroAlertas = f; pintar(); },
    }, f)));
    const visiveis = filtrar(lista, filtro);
    if (!visiveis.length) {
      historico.replaceChildren(el('p', { class: 'texto-suave', style: 'margin:0' },
        lista.length ? 'Nenhum alerta com esse filtro.' : 'Nenhum alerta nos últimos 30 dias.'));
      return;
    }
    historico.replaceChildren(...agruparPorDia(visiveis, agora).map((g) => el('section', { class: 'dia-alertas' },
      el('h3', { class: 'dia-titulo' }, g.rotulo),
      g.itens.map((n) => {
        const t = tipoDe(n.tipo);
        const titulo = n.ficticio ? n.titulo.replace(/^Fictício · /, '') : n.titulo;
        return el('button', {
          type: 'button', class: `caixa-alerta${n.urgente ? ' urgente' : ''}${n.ficticio ? ' ficticio' : ''}${naoLidos.has(n.id) ? ' novo' : ''}`,
          onclick: () => ctx.ir(n.url || t.url),
        },
          el('span', { class: 'caixa-icone' }, icone(t.icone, { tam: 20 })),
          el('span', { class: 'caixa-corpo' },
            el('span', { class: 'caixa-topo' }, el('strong', {}, titulo), selo(n.ficticio),
              naoLidos.has(n.id) ? el('span', { class: 'ponto-novo', 'aria-label': 'novo' }) : null),
            n.corpo ? el('span', { class: 'caixa-texto' }, n.corpo) : null,
            el('span', { class: 'mini' }, [t.projeto, horaDoAviso(n.criada_em, agora),
              n.so_app ? 'só no app' : null].filter(Boolean).join(' · '))));
      }))));
  };
  pintar();

  // lidos a partir de agora (o destaque "novo" continua nesta visita)
  if (naoLidos.size) {
    sb.rpc('marcar_avisos_lidos', { p_casa: S.casaId }).then(() => ctx.atualizarNaoLidos?.(true)).catch(() => {});
  }

  return el('div', { class: 'tela' },
    el('header', { class: 'cabecalho' }, el('span'), el('h1', {}, 'Alertas'), el('span')),
    el('div', { class: 'conteudo' },
      secaoAgora,
      el('div', { class: 'secao-titulo', style: 'margin-top:4px' }, el('h2', {}, 'Últimos 30 dias'),
        el('span', { class: 'mini' }, lista.length ? `${lista.length} ${lista.length === 1 ? 'alerta' : 'alertas'}` : '')),
      lista.length ? chips : null,
      historico,
      el('p', { class: 'mini', style: 'margin:4px 0 0' },
        '“Só no app” é o que está desligado no Perfil: não foi para o celular, mas fica guardado aqui.')),
    ctx.nav('#/alertas'));
}
