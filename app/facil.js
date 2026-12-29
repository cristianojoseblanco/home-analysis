// Home Analysis — modo fácil: o Início só com botões grandes para o essencial
// (SOS, saí e cheguei, chamar ajuda no quarto, banho e encomendas).
// Cada pessoa liga ou desliga para si, no Perfil ou no fim desta tela.
// Só aparece o botão do projeto que a pessoa vê.

export const BOTOES_FACIL = [
  { chave: 'sos', projeto: 'fora' },
  { chave: 'saidas', projeto: 'fora' },
  { chave: 'ajuda', projeto: 'quarto' },
  { chave: 'banho', projeto: 'banho' },
  { chave: 'encomendas', projeto: 'encomendas' },
];

// projetos: S.projetos (null = ainda não sabemos: mostra tudo)
export const botoesFacil = (projetos) => BOTOES_FACIL.filter((b) => !projetos || projetos[b.projeto]).map((b) => b.chave);

// d: { comodo, encPendentes, banhoAtual }
export function blocoFacil(ctx, d) {
  const { el, img3d, S } = ctx;
  const botoes = botoesFacil(S.projetos);
  const partes = [];

  const largo = (titulo, texto, imagem, onclick, classe = '') => el('button', { type: 'button', class: `botao-facil ${classe}`, onclick },
    img3d(imagem, 64),
    el('span', { class: 'botao-facil-texto' }, el('strong', {}, titulo), texto ? el('span', {}, texto) : null));

  if (botoes.includes('sos')) {
    partes.push(el('section', { class: 'card-sos facil' },
      ctx.botaoSos(),
      el('span', { class: 'sora', style: 'font-size:18px;font-weight:700;margin-top:6px' }, 'Segure 3 s para pedir ajuda'),
      el('span', { style: 'font-size:14px;color:var(--suave-claro);text-align:center;max-width:300px;line-height:1.45' },
        'Avisa a casa com sua localização. Sem internet, abre a ligação e o SMS.')));
  }
  if (botoes.includes('saidas')) {
    const acao = (tipo, titulo, imagem) => el('button', { type: 'button', class: 'botao-facil coluna', onclick: () => ctx.registrarDeslocamento(tipo).catch(() => {}) },
      img3d(imagem, 64), el('strong', {}, titulo));
    partes.push(el('div', { class: 'duas-colunas facil' },
      acao('saiu', 'Saí de casa', 'icone_sai'),
      acao('chegou_casa', 'Cheguei em casa', 'icone_casa')));
  }
  if (botoes.includes('ajuda') && d.comodo) {
    partes.push(largo('Chamar ajuda', d.comodo.nome, 'icone_sino', () => confirmarAjuda(ctx, d.comodo), 'escuro'));
  }
  if (botoes.includes('banho')) {
    partes.push(largo('Banho', d.banhoAtual ? `Em uso · ${d.banhoAtual.chuveiros?.nome || 'chuveiro'}` : 'Livre agora', 'chuveiro', () => ctx.ir('#/banho')));
  }
  if (botoes.includes('encomendas')) {
    const n = d.encPendentes?.length || 0;
    partes.push(largo('Encomendas', n ? (n === 1 ? '1 a receber' : `${n} a receber`) : 'Nenhuma a receber', 'encomenda', () => ctx.ir('#/encomendas')));
  }
  if (!partes.length) {
    partes.push(el('section', { class: 'card' }, el('span', { class: 'texto-suave' }, 'Nenhum dos projetos do modo fácil está liberado para você nesta casa.')));
  }
  partes.push(el('div', { class: 'rodape-facil' },
    el('button', { type: 'button', class: 'botao contorno', onclick: () => { S.verCompleto = true; ctx.render(); } }, 'Ver todos os projetos'),
    el('button', { type: 'button', class: 'link', onclick: () => ctx.salvarInicio({ modo_facil: false }, 'Modo fácil desligado.') }, 'Sair do modo fácil')));
  return partes;
}

function confirmarAjuda(ctx, comodo) {
  const { el } = ctx;
  const fechar = () => fundo.remove();
  const fundo = el('div', { class: 'janela-fundo', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Chamar ajuda',
    onclick: (e) => { if (e.target === fundo) fechar(); } },
    el('div', { class: 'janela' },
      el('h2', { style: 'font-size:20px;margin:0' }, 'Chamar ajuda agora?'),
      el('span', { class: 'texto-suave' }, `Avisa todos da casa que alguém precisa de ajuda no ${comodo.nome}.`),
      el('div', { class: 'botoes-janela' },
        el('button', { type: 'button', class: 'botao contorno', onclick: fechar }, 'Cancelar'),
        el('button', { type: 'button', class: 'botao vermelho', onclick: async () => {
          try {
            ctx.ok(await ctx.sb.from('chamadas_ajuda').insert({ comodo_id: comodo.id }));
            fechar();
            ctx.toast('Aviso enviado para a casa.');
            ctx.render();
          } catch (e) { ctx.toast(e?.message || 'Não deu para chamar agora.'); }
        } }, 'Chamar'))));
  document.body.append(fundo);
}
