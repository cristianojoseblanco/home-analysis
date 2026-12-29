// Home Analysis — avisos no celular (Web Push).
// O cartão do Perfil liga os avisos em cada aparelho, escolhe quais avisos a
// pessoa quer e mostra os últimos que saíram. Quem entrega é a função
// "notificar" do Supabase (supabase/functions/notificar).

const MIN = 60000;
const fmtQuando = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------------------
// O que este aparelho consegue
// ---------------------------------------------------------------------------
export function situacaoAparelho() {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const instalado = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  const suporta = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return { ios, instalado, suporta, permissao: suporta ? Notification.permission : 'indisponivel' };
}

export function nomeDoAparelho() {
  const ua = navigator.userAgent || '';
  const sistema = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Aparelho';
  const navegador = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'navegador';
  return `${sistema} · ${navegador}`;
}

function bytesDaChave(b64) {
  const t = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
}

function mesmaChave(buffer, b64) {
  if (!buffer) return false;
  const a = new Uint8Array(buffer), b = bytesDaChave(b64);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

async function inscricaoAtual() {
  const reg = await navigator.serviceWorker.ready;
  return { reg, inscricao: await reg.pushManager.getSubscription() };
}

// Espera a função de avisos criar as chaves (primeira vez depois de publicada).
async function esperarChave(ctx) {
  let chave = ctx.ok(await ctx.sb.rpc('preparar_avisos'));
  for (let i = 0; !chave && i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    chave = ctx.ok(await ctx.sb.rpc('chave_push'));
  }
  return chave;
}

async function gravar(ctx, inscricao) {
  const j = inscricao.toJSON();
  ctx.ok(await ctx.sb.rpc('inscrever_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_aparelho: nomeDoAparelho() }));
}

export async function ligarAvisos(ctx) {
  const s = situacaoAparelho();
  if (!s.suporta) { ctx.toast('Este navegador não recebe avisos.'); return false; }
  const chave = await esperarChave(ctx);
  if (!chave) {
    ctx.toast('A função de avisos ainda não respondeu. Ela já foi publicada no Supabase? Tente de novo em 1 minuto.');
    return false;
  }
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') {
    ctx.toast(permissao === 'denied' ? 'Avisos bloqueados neste aparelho: libere nos ajustes do celular.' : 'Sem permissão para avisos.');
    return false;
  }
  const { reg } = await inscricaoAtual();
  let inscricao = await reg.pushManager.getSubscription();
  if (inscricao && !mesmaChave(inscricao.options?.applicationServerKey, chave)) {
    await inscricao.unsubscribe();   // chave do servidor mudou: inscreve de novo
    inscricao = null;
  }
  if (!inscricao) inscricao = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesDaChave(chave) });
  await gravar(ctx, inscricao);
  ctx.toast('Avisos ligados neste aparelho.');
  return true;
}

export async function desligarAvisos(ctx) {
  const { inscricao } = await inscricaoAtual();
  if (inscricao) {
    await ctx.sb.rpc('cancelar_push', { p_endpoint: inscricao.endpoint });
    await inscricao.unsubscribe().catch(() => {});
  }
  ctx.toast('Avisos desligados neste aparelho.');
}

// Ao abrir o app: se este aparelho já tem avisos, confirma no banco (o
// navegador às vezes troca o endereço da inscrição sozinho).
export async function renovarInscricao(ctx) {
  try {
    const s = situacaoAparelho();
    if (!s.suporta || s.permissao !== 'granted') return;
    const { inscricao } = await inscricaoAtual();
    if (inscricao) await gravar(ctx, inscricao);
  } catch { /* sem o SQL 013 ou sem rede: tenta na próxima vez */ }
}

// ---------------------------------------------------------------------------
// Cartão do Perfil
// ---------------------------------------------------------------------------
const PADRAO = {
  rega: true, placa: true, internet: false, banho: true, guarda_chuva: false, ficticios: true, silencio_inicio: null, silencio_fim: null, hora_guarda_chuva: '06:30:00',
  encomendas: true, chegadas: true, chuva: false, relatorio: true, ar: false,
};
const NOVOS_014 = ['encomendas', 'chegadas', 'chuva', 'relatorio', 'ar'];
const SILENCIOS = [['', 'Desligado'], ['22:00-07:00', 'Das 22h às 7h'], ['23:00-07:00', 'Das 23h às 7h'], ['23:00-08:00', 'Das 23h às 8h'], ['00:00-07:00', 'Da meia-noite às 7h']];

function estadoDoAviso(n) {
  if (n.so_app) return 'só no app (esse aviso está desligado aqui)';
  if (!n.enviada_em) {
    if (new Date(n.enviar_apos) > Date.now() + MIN) return `esperando o “não incomodar” (sai às ${fmtHora.format(new Date(n.enviar_apos))})`;
    return n.tentativas ? 'tentando de novo' : 'saindo…';
  }
  if (n.aparelhos > 0) return n.aparelhos === 1 ? 'chegou em 1 aparelho' : `chegou em ${n.aparelhos} aparelhos`;
  return n.erro && n.erro.startsWith('nenhum aparelho') ? 'nenhum aparelho com avisos ligados' : 'não chegou';
}

export async function cartaoAvisos(ctx) {
  const { el, sb, S, ok, toast } = ctx;
  const s = situacaoAparelho();
  const caixa = el('section', { class: 'card', id: 'cartao-avisos' });
  const redesenhar = async () => caixa.replaceWith(await cartaoAvisos(ctx));

  const [pref, aparelhos, ultimos, chave, colunas014] = await Promise.all([
    sb.from('preferencias_aviso').select('*').maybeSingle(),
    sb.from('inscricoes_push').select('id, endpoint, aparelho, criada_em, ultimo_envio_em, falhas').order('criada_em'),
    // '*' traz so_app quando o banco já tem o 015 e não quebra antes dele
    sb.from('notificacoes').select('*').order('criada_em', { ascending: false }).limit(8),
    sb.rpc('chave_push'),
    sb.from('preferencias_aviso').select('encomendas').limit(1),
  ]);
  const tem014 = !colunas014.error;
  if (pref.error && /preferencias_aviso|relation|schema cache/i.test(pref.error.message || '')) {
    caixa.append(el('h2', { style: 'font-size:17px' }, 'Avisos no celular'),
      el('span', { class: 'mini' }, ctx.ehDono() ? 'Falta rodar o SQL 013 no Supabase.' : 'Ainda não disponível.'));
    return caixa;
  }
  const p = { ...PADRAO, ...(pref.data || {}) };
  let aqui = null;
  if (s.suporta && s.permissao === 'granted') {
    try { aqui = (await inscricaoAtual()).inscricao; } catch { aqui = null; }
  }
  const meus = aparelhos.data || [];
  const ligadoAqui = Boolean(aqui && meus.some((a) => a.endpoint === aqui.endpoint));
  const salvar = async (mudanca) => {
    const novo = { ...p, ...mudanca, user_id: ctx.S.sessao.user.id, atualizado_em: new Date().toISOString() };
    delete novo.criado_em;
    if (!tem014) for (const k of NOVOS_014) delete novo[k];   // banco sem o SQL 014
    ok(await sb.from('preferencias_aviso').upsert(novo));
    await redesenhar();
  };

  // 1. este aparelho
  let situacao, botao = null;
  if (!s.suporta) {
    situacao = s.ios && !s.instalado
      ? el('div', { class: 'aviso-instalar' },
        el('strong', {}, 'No iPhone, os avisos só funcionam com o app instalado.'),
        el('span', {}, 'No Safari, toque em Compartilhar (o quadrado com a seta) → “Adicionar à Tela de Início”, abra o Home Analysis pelo ícone novo e volte aqui.'))
      : el('span', { class: 'mini' }, 'Este navegador não recebe avisos. No Android, use o Chrome; no iPhone, o app instalado na Tela de Início.');
  } else if (s.permissao === 'denied') {
    situacao = el('span', { class: 'mini' }, s.ios
      ? 'Os avisos estão bloqueados neste aparelho. Libere em Ajustes → Notificações → Home Analysis.'
      : 'Os avisos estão bloqueados neste navegador. Libere nas permissões do site (o cadeado ao lado do endereço).');
  } else {
    situacao = el('div', { class: `pilula-estado${ligadoAqui ? ' ligado' : ''}` },
      el('span', { class: 'ponto' }), ligadoAqui ? `Ligados neste aparelho (${nomeDoAparelho()})` : 'Desligados neste aparelho');
    botao = ligadoAqui
      ? el('button', { type: 'button', class: 'botao contorno pequeno', onclick: async (e) => { e.target.disabled = true; await desligarAvisos(ctx); await redesenhar(); } }, 'Desligar neste aparelho')
      : el('button', {
        type: 'button', class: 'botao',
        onclick: async (e) => {
          e.target.disabled = true;
          e.target.textContent = 'Ligando…';
          try { await ligarAvisos(ctx); } catch (erro) { console.error(erro); toast('Não deu para ligar os avisos agora.'); }
          await redesenhar();
        },
      }, 'Ligar avisos neste aparelho');
  }
  const semFuncao = !chave.error && !chave.data;

  // 2. quais avisos
  const ve = (k) => !S.projetos || Boolean(S.projetos[k]);
  const plantas = ['cacto', 'babosa', 'erva_baleeira'].some(ve);
  const chaveLiga = (campo, rotulo, detalhe) => el('div', { class: 'linha-toggle' },
    el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px;min-width:0' },
      el('span', { style: 'font-weight:600' }, rotulo),
      detalhe ? el('span', { class: 'mini' }, detalhe) : null),
    el('button', {
      type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(Boolean(p[campo])), 'aria-label': rotulo,
      onclick: () => salvar({ [campo]: !p[campo] }),
    }));
  const tipos = [
    ve('fora') ? el('div', { class: 'linha-toggle' },
      el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
        el('span', { style: 'font-weight:600' }, 'SOS'),
        el('span', { class: 'mini' }, 'Sempre ligado, inclusive no “não incomodar”. O aviso não leva a localização: ela fica só no app.')),
      el('span', { class: 'mini', style: 'font-weight:600' }, 'Sempre')) : null,
    ve('quarto') && tem014 ? el('div', { class: 'linha-toggle' },
      el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
        el('span', { style: 'font-weight:600' }, 'Chamada de ajuda do quarto'),
        el('span', { class: 'mini' }, 'Na hora, como o SOS, inclusive no “não incomodar”. E quem chamou fica sabendo quem está indo.')),
      el('span', { class: 'mini', style: 'font-weight:600' }, 'Sempre')) : null,
    plantas ? chaveLiga('rega', 'Hora de regar', 'Quando o solo de uma planta passa do ponto de rega.') : null,
    ve('banho') ? chaveLiga('banho', 'Banho', tem014 ? 'Quando a fila passa a vez para você e 5 minutos antes do seu tempo acabar.' : 'Quando a fila passa a vez para você.') : null,
    ve('encomendas') && tem014 ? chaveLiga('encomendas', 'Encomendas', 'Quando outra pessoa recebe a sua, quando chega uma fora da lista e, às 8h, as previstas para o dia. O código de rastreio nunca vai no aviso.') : null,
    ve('fora') && tem014 ? chaveLiga('chegadas', 'Chegou bem', 'Quando alguém que compartilha os deslocamentos avisa que chegou ou que está a caminho.') : null,
    ve('vigia') ? chaveLiga('placa', 'Placa parou ou voltou', 'E, quando volta, se foi a internet ou a energia.') : null,
    ve('internet') ? chaveLiga('internet', 'Internet caiu', 'Quedas de 15 minutos ou mais, contadas pela placa.') : null,
    ve('guarda_chuva') ? chaveLiga('guarda_chuva', 'Guarda-chuva de manhã', `Às ${p.hora_guarda_chuva.slice(0, 5)} (o horário muda na página do guarda-chuva).`) : null,
    ve('guarda_chuva') && tem014 ? chaveLiga('chuva', 'Chuva chegando', 'Até 1 hora antes, pela previsão de hora em hora (das 6h às 23h). Bom para a roupa no varal.') : null,
    ve('co2') && tem014 ? chaveLiga('ar', 'CO₂ alto', 'Quando o ar do quarto passa de 1.400 ppm por 15 minutos.') : null,
    tem014 ? chaveLiga('relatorio', 'Relatório do mês', 'No dia 1, o resumo do mês da casa.') : null,
    ctx.ehDono() ? chaveLiga('ficticios', 'Avisos dos dados fictícios', 'Do simulador, só para você, com “Fictício ·” no começo do título.') : null,
  ];
  const silencioAtual = p.silencio_inicio ? `${p.silencio_inicio.slice(0, 5)}-${p.silencio_fim.slice(0, 5)}` : '';
  const silencio = el('label', { class: 'campo' },
    el('span', {}, 'Não incomodar'),
    el('select', {
      class: 'input', onchange: (e) => {
        const [ini, fim] = e.target.value ? e.target.value.split('-') : [null, null];
        salvar({ silencio_inicio: ini, silencio_fim: fim });
      },
    }, [...SILENCIOS, ...(silencioAtual && !SILENCIOS.some(([v]) => v === silencioAtual) ? [[silencioAtual, silencioAtual.replace('-', ' às ')]] : [])]
      .map(([v, r]) => el('option', { value: v, selected: v === silencioAtual }, r))),
    el('span', { class: 'mini' }, tem014
      ? 'Nesse horário os avisos esperam e saem no fim. SOS, chamada do quarto e banho passam sempre; chuva chegando e CO₂ alto não vão para o celular (depois não servem mais), mas ficam na aba Alertas.'
      : 'Nesse horário os avisos esperam e saem no fim. SOS passa sempre.'));

  // 3. aparelhos e últimos avisos
  const listaAparelhos = meus.length ? el('div', { class: 'lista' }, meus.map((a) => el('div', { class: 'linha-lista' },
    el('span', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
      el('span', {}, a.aparelho || 'Aparelho', aqui && a.endpoint === aqui.endpoint ? el('span', { class: 'mini' }, ' · este') : null),
      el('span', { class: 'mini' }, a.ultimo_envio_em ? `Último aviso: ${fmtQuando.format(new Date(a.ultimo_envio_em))}` : `Ligado em ${fmtQuando.format(new Date(a.criada_em))}`)),
    el('button', {
      type: 'button', class: 'link perigo', onclick: async () => {
        ok(await sb.from('inscricoes_push').delete().eq('id', a.id));
        if (aqui && a.endpoint === aqui.endpoint) await aqui.unsubscribe().catch(() => {});
        await redesenhar();
      },
    }, 'Tirar')))) : el('span', { class: 'mini' }, 'Nenhum aparelho com avisos ligados ainda.');
  const listaAvisos = (ultimos.data || []).length ? el('div', { class: 'lista' }, ultimos.data.map((n) => el('div', { class: 'linha-lista', style: 'align-items:flex-start' },
    el('span', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
      el('span', { class: n.ficticio ? 'texto-ficticio' : '' }, n.titulo),
      el('span', { class: 'mini' }, `${fmtQuando.format(new Date(n.criada_em))} · ${estadoDoAviso(n)}`))))) : el('span', { class: 'mini' }, 'Nenhum aviso ainda.');

  caixa.append(...[
    el('h2', { style: 'font-size:17px' }, 'Avisos no celular'),
    situacao,
    semFuncao ? el('span', { class: 'mini' }, ctx.ehDono()
      ? 'A função de avisos ainda não rodou no Supabase. Depois de publicada, o primeiro “Ligar” cria as chaves sozinho.'
      : 'Os avisos ainda estão sendo instalados.') : null,
    botao,
    meus.length ? el('button', {
      type: 'button', class: 'link', style: 'align-self:flex-start', onclick: async () => {
        ok(await sb.rpc('notificacao_teste'));
        toast('Aviso de teste enviado. Deve chegar em alguns segundos.');
        setTimeout(redesenhar, 4000);
      },
    }, 'Mandar um aviso de teste') : null,
    el('h3', { class: 'subtitulo' }, 'Quais avisos'),
    el('span', { class: 'mini' }, 'Desligado aqui = não vai para o celular. O aviso continua aparecendo na aba Alertas, marcado “só no app”.'),
    el('div', { class: 'lista-toggles' }, tipos),
    silencio,
    el('details', { class: 'detalhes' },
      el('summary', {}, `Aparelhos (${meus.length}) e últimos avisos`),
      el('h3', { class: 'subtitulo' }, 'Seus aparelhos'), listaAparelhos,
      el('h3', { class: 'subtitulo' }, 'Últimos avisos'), listaAvisos),
  ].filter(Boolean));
  return caixa;
}
