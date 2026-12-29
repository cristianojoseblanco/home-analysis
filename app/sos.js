// Home Analysis — SOS sem internet.
// Quando o pedido de SOS não sai pelo app (sem internet ou o envio falhou),
// abre uma tela com ligação e SMS para quem receberia o SOS e os números de
// emergência. Ligação e SMS usam o sinal do celular, não a internet.
// Os contatos (nome e celular que cada um cadastrou no Perfil) ficam
// guardados no aparelho para funcionar sem internet. A localização só vai no
// texto do SMS se a pessoa deixar marcado, e ela vê o texto antes de enviar.

export const EMERGENCIAS = [['190', 'Polícia'], ['192', 'SAMU'], ['193', 'Bombeiros']];
const CHAVE_CONTATOS = 'ha.sos.contatos';
const CHAVE_PENDENTE = 'ha.sos.pendente';
const CHAVE_NOME = 'ha.sos.nome';
const PENDENTE_VALE_H = 12;

// ---------------------------------------------------------------------
// Contas (testadas em testes/sos.test.mjs)
// ---------------------------------------------------------------------

// "(11) 91234-5678", "11912345678", "+55 11 91234-5678" → "+5511912345678"; senão null
export function normalizarTelefone(texto) {
  const bruto = String(texto ?? '').trim();
  const d = bruto.replace(/\D/g, '');
  if (bruto.startsWith('+')) return /^[1-9]\d{9,14}$/.test(d) ? `+${d}` : null;
  const n = d.replace(/^0+/, '');
  if (/^[1-9]\d{9,10}$/.test(n)) return `+55${n}`;            // DDD + número
  if (/^55[1-9]\d{9,10}$/.test(n)) return `+${n}`;            // já com o 55
  return null;
}

// "+5511912345678" → "(11) 91234-5678"; de fora do Brasil, como está
export function formatarTelefone(tel) {
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(String(tel ?? ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : String(tel ?? '');
}

export const ehIphone = (ua = globalThis.navigator?.userAgent || '', toques = globalThis.navigator?.maxTouchPoints || 0) =>
  /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && toques > 1);

// O iPhone separa o texto com "&", o Android com "?"
export function linkSms(tel, texto, iphone = ehIphone()) {
  return `sms:${tel}${iphone ? '&' : '?'}body=${encodeURIComponent(texto)}`;
}

export function textoSos({ nome, coords } = {}) {
  const quem = nome ? `SOS de ${nome}` : 'SOS';
  let t = `${quem}: preciso de ajuda agora.`;
  if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
    const lat = coords.latitude.toFixed(5);
    const lon = coords.longitude.toFixed(5);
    const prec = Number.isFinite(coords.accuracy) ? ` (±${Math.round(coords.accuracy)} m)` : '';
    t += ` Estou aqui: https://www.google.com/maps?q=${lat},${lon}${prec}`;
  }
  return t;
}

// Pedido que não saiu: vale por 12 horas (depois, não pergunta mais)
export function pendenteValido(p, agora = Date.now()) {
  return Boolean(p && Number.isFinite(p.quando) && agora - p.quando >= 0 && agora - p.quando < PENDENTE_VALE_H * 3600000);
}

export function ehErroDeRede(e, online = globalThis.navigator?.onLine ?? true) {
  if (!online) return true;
  return /failed to fetch|fetch failed|networkerror|network request failed|load failed|internet|tempo esgotado|timeout/i
    .test(String(e?.message || e || ''));
}

// ---------------------------------------------------------------------
// Guardado no aparelho
// ---------------------------------------------------------------------
const ler = (chave, padrao) => {
  try { const v = localStorage.getItem(chave); return v ? JSON.parse(v) : padrao; } catch { return padrao; }
};
const gravar = (chave, valor) => {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem armazenamento */ }
};

export function guardarContatos(casaId, casaNome, lista) {
  const todos = ler(CHAVE_CONTATOS, {});
  todos[casaId] = {
    casa: casaNome || '',
    contatos: (lista || []).map((c) => ({ nome: c.nome, telefone: c.telefone })),
    em: Date.now(),
  };
  gravar(CHAVE_CONTATOS, todos);
}
// Os da casa pedida; sem ela, os da primeira casa guardada
export function lerContatos(casaId) {
  const todos = ler(CHAVE_CONTATOS, {});
  return todos[casaId] || Object.values(todos)[0] || null;
}
export const temContatosGuardados = () => Object.keys(ler(CHAVE_CONTATOS, {})).length > 0;
export const esquecerContatos = () => { try { localStorage.removeItem(CHAVE_CONTATOS); } catch { /* nada */ } };
export const guardarNome = (nome) => gravar(CHAVE_NOME, nome || '');
export const lerNome = () => ler(CHAVE_NOME, '');

export const guardarPendente = (p) => gravar(CHAVE_PENDENTE, p);
export const lerPendente = () => {
  const p = ler(CHAVE_PENDENTE, null);
  return pendenteValido(p) ? p : null;
};
export const limparPendente = () => { try { localStorage.removeItem(CHAVE_PENDENTE); } catch { /* nada */ } };

// ---------------------------------------------------------------------
// Tela de ajuda sem internet
// ---------------------------------------------------------------------
// posicao: promessa das coordenadas (ou null); motivo: 'offline' ou 'falhou'
export function janelaSemInternet(ctx, { casaId, posicao, motivo }) {
  const { el, icone } = ctx;
  document.querySelector('.janela-fundo.sos-offline')?.remove();
  const guardados = lerContatos(casaId);
  const contatos = guardados?.contatos || [];
  let coords = null;
  let comLocal = true;

  const linksSms = [];
  const atualizarSms = () => {
    const texto = textoSos({ nome: lerNome(), coords: comLocal ? coords : null });
    linksSms.forEach(([a, tel]) => { a.href = linkSms(tel, texto); });
  };

  const estadoLocal = el('span', { class: 'mini' }, 'Buscando sua localização…');
  const caixaLocal = el('input', { type: 'checkbox', checked: true, disabled: true, onchange: (e) => { comLocal = e.target.checked; atualizarSms(); } });
  Promise.resolve(posicao).then((c) => {
    coords = c || null;
    caixaLocal.disabled = !coords;
    if (!coords) { caixaLocal.checked = false; comLocal = false; }
    estadoLocal.textContent = coords
      ? `Vai no texto do SMS, que você vê antes de enviar (±${Math.round(coords.accuracy || 0)} m).`
      : 'Sem localização (o GPS não respondeu ou não tem permissão). O SMS vai sem ela.';
    atualizarSms();
  }, () => { estadoLocal.textContent = 'Sem localização. O SMS vai sem ela.'; });

  const linhaContato = (c) => {
    const sms = el('a', { class: 'botao pequeno vermelho', href: '#' }, 'SMS');
    linksSms.push([sms, c.telefone]);
    return el('div', { class: 'contato-sos' },
      el('span', { class: 'contato-nome' }, el('strong', {}, c.nome), el('span', { class: 'mini' }, formatarTelefone(c.telefone))),
      el('a', { class: 'botao pequeno contorno', href: `tel:${c.telefone}` }, icone('telefone', { tam: 16 }), 'Ligar'),
      sms);
  };

  const fechar = () => fundo.remove();
  const fundo = el('div', { class: 'janela-fundo sos-offline', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Pedir ajuda sem internet' },
    el('div', { class: 'janela' },
      el('span', { class: 'etiqueta vermelha', style: 'align-self:flex-start' }, 'SOS'),
      el('h2', { style: 'font-size:20px;margin:0', 'data-titulo-sos': '' },
        motivo === 'offline' ? 'Sem internet: peça ajuda por aqui' : 'O SOS não saiu pelo app'),
      el('span', { class: 'texto-suave', 'data-texto-sos': '' },
        'Ligação e SMS usam o sinal do celular, não a internet. Quando a internet voltar, o app pergunta se ainda precisa registrar o SOS.'),
      el('label', { class: 'linha-escolha' }, caixaLocal,
        el('span', { style: 'display:flex;flex-direction:column;gap:2px' }, el('span', {}, 'Mandar minha localização no SMS'), estadoLocal)),
      contatos.length
        ? el('div', { class: 'lista' }, contatos.map(linhaContato))
        : el('span', { class: 'mini' }, 'Ninguém da casa cadastrou o celular ainda. Com internet, cada pessoa cadastra o seu no Perfil.'),
      el('h3', { class: 'subtitulo', style: 'margin:4px 0 0' }, 'Emergência'),
      el('div', { class: 'emergencias' }, EMERGENCIAS.map(([n, quem]) => el('a', { class: 'botao-emergencia', href: `tel:${n}` },
        el('strong', {}, n), el('span', {}, quem)))),
      el('button', { type: 'button', class: 'botao contorno', onclick: fechar }, 'Fechar')));
  atualizarSms();
  document.body.append(fundo);
  return {
    // o pedido acabou saindo pelo app (a internet voltou a tempo)
    saiu() {
      const t = fundo.querySelector('[data-titulo-sos]');
      const x = fundo.querySelector('[data-texto-sos]');
      if (t) t.textContent = 'O SOS saiu pelo app agora';
      if (x) x.textContent = 'A casa já recebeu o pedido. Se precisar, ligue também.';
    },
    fechar,
  };
}
