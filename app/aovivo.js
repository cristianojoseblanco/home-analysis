// Home Analysis — modo ao vivo de uma placa: montagem e calibração (só o dono).
//
// Enquanto a sessão vale, a placa real manda uma leitura a cada 5 segundos.
// A tela mostra cada sensor respondendo (ou a dica de fiação quando não
// responde) e guia a calibração do sensor de solo: 6 leituras no ar, 6 na
// água, a mediana de cada uma vira o "seco" e o "molhado". As leituras do
// modo ao vivo não entram no histórico nem disparam avisos.
// Placa simulada não liga nem desliga: para ela há uma demonstração com
// leituras inventadas na própria tela (marcada como fictícia, nada é salvo).

import { chipOrigem, fmt, comUnidade } from './graficos.js';
import { cartao, explicacao, haQuanto, PLANTAS } from './plantas.js';
import { situacaoSensor, janela, umidadeSolo, conferirCalibracao, leiturasDemo } from './montagem.js';

const NOMES = {
  temp: 'Temperatura', umid: 'Umidade do ar', press: 'Pressão', luz: 'Luz', co2: 'CO₂',
  sinal_wifi: 'Sinal do Wi-Fi', latencia: 'Tempo de cada envio', sem_rede: 'Conexão com o app',
};
const DECIMAIS = { temperatura: 2, umidade_ar: 1, pressao: 2, luz: 0, co2: 0, sinal_wifi: 0, latencia: 0, sem_rede: 0, umidade_solo: 1 };
const LEITURAS_CALIB = 6;
const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

// Estado que sobrevive às atualizações a cada 3 s (por placa).
const estados = new Map();
function estadoDe(id) {
  if (!estados.has(id)) estados.set(id, { demo: false, calib: {}, feitos: {}, timer: null, demoInicio: Date.now() });
  return estados.get(id);
}

const nomePlanta = (s) => PLANTAS[s.projeto]?.nome || s.projeto || s.chave.replace('solo_', '');

function nomeSensor(s) {
  if (s.grandeza === 'umidade_solo') return `Solo · ${nomePlanta(s)}`;
  return `${NOMES[s.chave] || s.nome}${s.modelo && !['ESP32 (Wi-Fi)'].includes(s.modelo) ? ` (${s.modelo})` : ''}`;
}

// Leituras inventadas para a demonstração, no formato do banco.
function dadosDemo(base, est) {
  const agora = Date.now();
  const copia = JSON.parse(JSON.stringify(base));
  copia.sessao = { motivo: 'montagem', ate: new Date(est.demoInicio + 30 * 60000).toISOString(), restante_s: 1800, intervalo_s: 5 };
  const nLeit = Math.min(24, Math.floor((agora - est.demoInicio) / 5000) + 1);
  for (const s of copia.sensores) {
    const passo = est.calib[s.id];
    const solo = passo ? (passo.tipo === 'seco' ? 'ar' : 'agua') : 'terra';
    const lista = [];
    for (let k = nLeit - 1; k >= 0; k--) {
      const t = agora / 1000 - k * 5 - 1;
      const d = leiturasDemo(t, { solo });
      let v = d[s.grandeza];
      let bruto = null;
      if (s.grandeza === 'umidade_solo') {
        bruto = d.umidade_solo_bruto;
        v = umidadeSolo(bruto, s.calibracao?.seco ?? 2800, s.calibracao?.molhado ?? 1250);
      }
      if (s.grandeza === 'co2') v = Math.round(780 + 6 * Math.sin(t / 9));
      lista.push([t, v, bruto]);
    }
    s.ao_vivo = Number.isFinite(lista[lista.length - 1]?.[1]) ? lista : [];
  }
  return copia;
}

function miniLinha(ctx, leit) {
  const vs = leit.map((l) => l[1]).filter(Number.isFinite);
  if (vs.length < 2) return null;
  const min = Math.min(...vs), max = Math.max(...vs);
  const w = 90, h = 24;
  const pts = vs.map((v, i) => `${((i / (vs.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / (max - min || 1)) * (h - 4)).toFixed(1)}`).join(' ');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'mini-linha');
  svg.setAttribute('aria-hidden', 'true');
  const pl = document.createElementNS(ns, 'polyline');
  pl.setAttribute('points', pts);
  svg.append(pl);
  return svg;
}

function linhaSensor(ctx, s, agora) {
  const { el } = ctx;
  const st = situacaoSensor(s, agora);
  const ult = s.ao_vivo[s.ao_vivo.length - 1];
  const valor = ult ? (s.grandeza === 'umidade_solo'
    ? `${fmt(ult[2], 0)} bruto · ${comUnidade(fmt(ult[1], 1), '%')}`
    : comUnidade(fmt(ult[1], DECIMAIS[s.grandeza] ?? 1), s.unidade)) : '–';
  const icone = { ok: '✓', estranho: '!', calado: '✕', esperando: '…' }[st.estado];
  return el('div', { class: `sensor-vivo ${st.estado}` },
    el('span', { class: 'marca', 'aria-hidden': 'true' }, icone),
    el('div', { class: 'meio' },
      el('span', { class: 'nome' }, nomeSensor(s)),
      el('span', { class: 'mini' }, st.texto),
      st.estado !== 'ok' && st.dica ? el('span', { class: 'mini dica' }, st.dica) : null),
    el('div', { class: 'valor' }, el('strong', {}, valor), miniLinha(ctx, s.ao_vivo)));
}

function cartaoCalibracao(ctx, s, est, demo, aoSalvar) {
  const { el } = ctx;
  const c = s.calibracao || {};
  const passo = est.calib[s.id] || null;
  const feitos = est.feitos[s.id] || (est.feitos[s.id] = {});
  const valores = passo ? s.ao_vivo.filter((l) => l[0] * 1000 >= passo.desde).map((l) => l[2]) : [];
  const j = janela(valores);
  const pronto = j.n >= LEITURAS_CALIB;
  const ult = s.ao_vivo[s.ao_vivo.length - 1];
  const comecar = (tipo) => { est.calib[s.id] = { tipo, desde: Date.now() }; aoSalvar(); };
  const salvar = async (tipo, valor) => {
    const outro = tipo === 'seco' ? c.molhado : c.seco;
    const conf = conferirCalibracao(tipo, valor, outro);
    if (!conf.ok) { ctx.toast(conf.motivo); return; }
    if (demo) {
      ctx.toast('Demonstração: nada foi salvo.');
      if (tipo === 'seco') c.seco = Math.round(valor); else c.molhado = Math.round(valor);
    } else {
      try {
        const r = ctx.ok(await ctx.sb.rpc('calibrar_sensor', { p_sensor: s.id, p_tipo: tipo, p_bruto: Math.round(valor), p_metodo: 'assistente' }));
        ctx.toast(`${tipo === 'seco' ? 'Seco' : 'Molhado'} salvo (${fmt(Math.round(valor), 0)}). ${fmt(r.recalculadas, 0)} leituras antigas recalculadas.`);
      } catch { return; }
    }
    delete est.calib[s.id];
    feitos[tipo] = Math.round(valor);
    aoSalvar(true);
  };
  const etapa = (n, titulo, feito, ativo, ...filhos) => el('div', { class: `etapa${feito ? ' feita' : ''}${ativo ? ' ativa' : ''}` },
    el('span', { class: 'numero' }, feito ? '✓' : String(n)),
    el('div', { class: 'meio' }, el('strong', {}, titulo), ...filhos));
  const coletando = (tipo) => passo && passo.tipo === tipo;
  const bloco = (tipo) => {
    if (!coletando(tipo)) {
      return el('button', { type: 'button', class: 'botao contorno pequeno', onclick: () => comecar(tipo) }, tipo === 'seco' ? 'Medir no ar' : 'Medir na água');
    }
    return el('div', { class: 'coleta' },
      el('div', { class: 'barra-uso' }, el('span', { style: `width:${Math.min(100, (100 * j.n) / LEITURAS_CALIB)}%;background:#3B7DD8` })),
      el('span', { class: 'mini' }, pronto
        ? `Mediana ${fmt(j.mediana, 0)} · varia ±${fmt(j.desvio, 0)} entre ${fmt(j.min, 0)} e ${fmt(j.max, 0)}${j.estavel ? ' · estável' : ' · ainda mexendo: espere mais um pouco se puder'}`
        : `${j.n} de ${LEITURAS_CALIB} leituras (uma a cada 5 s)…`),
      pronto ? el('button', { type: 'button', class: 'botao pequeno', onclick: () => salvar(tipo, j.mediana) }, `Salvar ${fmt(j.mediana, 0)} como ${tipo === 'seco' ? 'seco' : 'molhado'}`) : null,
      el('button', { type: 'button', class: 'link', onclick: () => { delete est.calib[s.id]; aoSalvar(); } }, 'Cancelar'));
  };
  return cartao(ctx, `Calibrar o solo · ${nomePlanta(s)}`,
    el('span', { class: 'mini' }, `Agora: seco ${fmt(c.seco, 0)} · molhado ${fmt(c.molhado, 0)}${c.padrao ? ' (valores de fábrica)' : c.calibrado_em ? ` · calibrado ${haQuanto(c.calibrado_em)}` : ''}`),
    etapa(1, feitos.seco ? `No ar: ${fmt(feitos.seco, 0)}` : 'No ar', Boolean(feitos.seco) && !coletando('seco'), coletando('seco'),
      el('span', { class: 'mini' }, 'Tire o sensor da terra, limpe e seque. Segure no ar, longe da mão e de metal.'), bloco('seco')),
    etapa(2, feitos.molhado ? `Na água: ${fmt(feitos.molhado, 0)}` : 'Na água', Boolean(feitos.molhado) && !coletando('molhado'), coletando('molhado'),
      el('span', { class: 'mini' }, 'Mergulhe a parte lisa num copo d’água até a linha branca. Não molhe os componentes de cima.'), bloco('molhado')),
    ult && Number.isFinite(ult[2]) ? el('div', { class: 'destaque-linha' },
      el('span', { class: 'texto-suave' }, 'Com a calibração atual, a leitura de agora dá'),
      el('strong', {}, comUnidade(fmt(umidadeSolo(ult[2], c.seco, c.molhado), 1), '%'))) : null,
    explicacao(ctx, 'O sensor capacitivo mede a umidade pela capacitância: mais água, leitura bruta menor. Cada sensor muda um pouco (solda, comprimento do fio), por isso a calibração: no ar é 0%, na água é 100%. A mediana de 6 leituras ignora um pico isolado.'));
}

export async function telaAoVivo(ctx, id) {
  const { el } = ctx;
  if (!ctx.ehDono()) { ctx.ir('#/inicio'); return el('div'); }
  const est = estadoDe(id);
  const area = el('div', { class: 'conteudo', style: 'margin-top:4px' });
  const pagina = el('div', { class: 'tela sem-nav' }, ctx.cabecalho('Montagem e calibração', '#/placas'), area);

  let base = null;
  const buscar = async () => {
    const { data, error } = await ctx.sb.rpc('ao_vivo', { p_dispositivo: id, p_segundos: 150 });
    if (error) throw error;
    base = data;
    return est.demo ? dadosDemo(base, est) : base;
  };

  const pintar = (d) => {
    const agora = Date.now();
    const disp = d.dispositivo;
    const sessao = d.sessao;
    const sensores = d.sensores || [];
    const algum = sensores.some((s) => s.ao_vivo.length);
    const simulada = disp.origem === 'simulado';
    const blocos = [];
    blocos.push(el('div', { class: 'linha-entre' },
      el('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
        el('strong', { class: 'sora', style: 'font-size:18px' }, disp.nome),
        el('span', { class: 'mini' }, `${disp.modelo}${disp.firmware ? ` · firmware ${disp.firmware}` : ''}${disp.ultimo_contato_em ? ` · último contato ${haQuanto(disp.ultimo_contato_em)}` : ''}`)),
      est.demo ? chipOrigem('simulado') : chipOrigem(disp.origem)));

    if (est.demo) {
      blocos.push(el('section', { class: 'faixa-origem ficticio', role: 'note' }, el('strong', {}, 'Demonstração com dados fictícios'),
        el('span', {}, 'As leituras abaixo são inventadas na própria tela para você ver como funciona. Nada é salvo.'),
        el('button', { type: 'button', class: 'link', style: 'align-self:flex-start', onclick: () => { est.demo = false; est.calib = {}; est.feitos = {}; ctx.render(); } }, 'Sair da demonstração')));
    } else if (simulada) {
      blocos.push(el('section', { class: 'faixa-origem ficticio', role: 'note' }, el('strong', {}, 'Placa simulada'),
        el('span', {}, 'O modo ao vivo é da placa de verdade (o simulador não liga nem desliga). Dá para ver a tela funcionando numa demonstração.'),
        el('button', { type: 'button', class: 'botao contorno pequeno', style: 'align-self:flex-start', onclick: () => { est.demo = true; est.demoInicio = Date.now(); ctx.render(); } }, 'Ver demonstração')));
    }

    // sessão
    if (!est.demo && !simulada) {
      const acao = async (fn, msg) => { try { ctx.ok(await fn()); if (msg) ctx.toast(msg); atualizar(); } catch { /* aviso já mostrado */ } };
      if (sessao) {
        const fim = new Date(sessao.ate);
        blocos.push(el('section', { class: 'card cartao-vivo' },
          el('div', { class: 'pilula-estado ligado' }, el('span', { class: 'ponto pulsando' }),
            `Ao vivo até ${fmtHora.format(fim)} (${sessao.motivo === 'wifi' ? 'medindo o Wi-Fi' : 'montagem'})`),
          algum ? el('span', { class: 'mini' }, 'A placa está mandando uma leitura a cada 5 segundos.')
            : el('div', { class: 'aviso-suave' },
              el('strong', {}, 'Esperando a placa entrar no modo ao vivo. '),
              'Aperte o botão EN da placa (ou tire e ponha o cabo): ela confere o app ao ligar e começa em uns 30 segundos. Sem apertar, ela fica sabendo no próximo envio (até 10 minutos).'),
          el('div', { class: 'duas-colunas' },
            el('button', { type: 'button', class: 'botao contorno pequeno', onclick: () => acao(() => ctx.sb.rpc('iniciar_ao_vivo', { p_dispositivo: id, p_motivo: sessao.motivo, p_minutos: 30 }), 'Renovado: mais 30 minutos a partir de agora.') }, 'Renovar 30 min'),
            el('button', { type: 'button', class: 'botao contorno pequeno perigo', onclick: () => acao(() => ctx.sb.rpc('encerrar_ao_vivo', { p_dispositivo: id }), 'Modo ao vivo encerrado.') }, 'Encerrar'))));
      } else {
        blocos.push(cartao(ctx, 'Ligar o modo ao vivo',
          explicacao(ctx, 'Por 30 minutos a placa manda uma leitura a cada 5 segundos: dá para ver cada sensor respondendo enquanto monta, e calibrar o sensor de solo. Essas leituras ficam fora do histórico e não disparam avisos (o sensor no ar não vira “hora de regar”).'),
          el('button', { type: 'button', class: 'botao', onclick: () => acao(() => ctx.sb.rpc('iniciar_ao_vivo', { p_dispositivo: id, p_motivo: 'montagem', p_minutos: 30 })) }, 'Ligar por 30 minutos'),
          d.ultima_sessao ? el('span', { class: 'mini' }, `Última sessão: ${new Date(d.ultima_sessao.inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`) : null));
      }
    }

    // sensores
    if (sessao || est.demo) {
      const comuns = sensores.filter((s) => !['sinal_wifi', 'latencia', 'sem_rede'].includes(s.grandeza));
      const saude = sensores.filter((s) => ['sinal_wifi', 'latencia', 'sem_rede'].includes(s.grandeza));
      const ok = comuns.filter((s) => situacaoSensor(s, agora).estado === 'ok').length;
      blocos.push(cartao(ctx, `Sensores (${ok} de ${comuns.length} respondendo)`,
        el('div', { class: 'lista-vivo' }, comuns.map((s) => linhaSensor(ctx, s, agora))),
        saude.length ? el('details', { class: 'detalhes' }, el('summary', {}, 'Saúde da placa (Wi-Fi e envio)'),
          el('div', { class: 'lista-vivo' }, saude.map((s) => linhaSensor(ctx, s, agora)))) : null));
      for (const s of sensores.filter((x) => x.grandeza === 'umidade_solo')) {
        blocos.push(cartaoCalibracao(ctx, s, est, est.demo, (recarregar) => { if (recarregar && !est.demo) atualizar(); else pintar(est.demo ? dadosDemo(base, est) : d); }));
      }
    }
    blocos.push(cartao(ctx, 'Se algo não responde',
      explicacao(ctx, 'Na placa: o LED pisca uma vez a cada envio que deu certo e três vezes quando o app recusa. No Thonny (cabo USB), o firmware escreve o que achou ao ligar (“BME280 encontrado no endereço 0x76”) e o que faltou. Fio solto no I2C derruba o BME280 e o BH1750 juntos; sensor de solo solto dá leitura bruta perto de 4 095.')));
    area.replaceChildren(...blocos.filter(Boolean));
  };

  const atualizar = async () => {
    try { pintar(await buscar()); } catch (e) {
      area.replaceChildren(cartao(ctx, /ao_vivo|function|schema/i.test(e?.message || '') ? 'Falta o SQL 014' : 'Não deu para carregar',
        explicacao(ctx, /ao_vivo|function|schema/i.test(e?.message || '') ? 'Rode supabase/014_avisos_ao_vivo_ar_relatorio.sql no Supabase.' : (e?.message || 'Tente de novo.'))));
    }
  };
  await atualizar();
  clearInterval(est.timer);
  est.timer = setInterval(() => {
    if (!pagina.isConnected || location.hash !== `#/placa/${id}`) { clearInterval(est.timer); est.timer = null; return; }
    if (document.visibilityState === 'visible') atualizar();
  }, 3000);
  return pagina;
}
