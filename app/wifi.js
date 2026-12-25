// Home Analysis — Mapa do Wi-Fi da casa.
//
// Com a placa no modo ao vivo (motivo "wifi") e ligada num carregador
// portátil, anda-se pela casa: em cada lugar, toca-se na planta e a placa
// mede o sinal do roteador por 15 segundos (a mediana vai para o banco). Com
// 3 pontos ou mais, a física do modelo log-distância dá o expoente de perda da
// casa e o sombreamento; o mapa de calor mostra onde o sinal fica fraco.
// O ESP32 só enxerga a rede de 2,4 GHz: é ela que aparece no mapa.

import { grafico, chipOrigem, fmt, CORES } from './graficos.js';
import { cartao, explicacao } from './plantas.js';
import { ajustarLogDistancia, interpolarMapa, faixaSinal, corSinal, FAIXAS_SINAL, demonstracao, prever, distancia } from './radio.js';

const E = { demo: false, mapaId: null, placaId: null, modo: 'medir', alvo: null, medindo: null, timer: null, vivo: null };
const MEDIR_S = 15;

function heroi(ctx) {
  const { el } = ctx;
  return el('section', { class: 'hero-planta' },
    el('button', { type: 'button', class: 'botao-icone claro voltar', 'aria-label': 'Voltar', onclick: () => ctx.ir('#/inicio') }, ctx.icone('voltar', { tam: 20 })),
    ctx.img3d('wifi', 150, 'position:absolute;right:6px;bottom:-6px'),
    el('div', { style: 'position:relative;z-index:1;max-width:62%' },
      el('span', { class: 'mini' }, 'Onde o sinal chega bem'),
      el('h1', { class: 'sora', style: 'font-size:26px;margin:2px 0 0' }, 'Mapa do Wi-Fi')));
}

// Fundo do mapa de calor desenhado num canvas e usado como imagem no SVG.
function imagemCalor(mapa, pontos, roteador, modelo) {
  const g = interpolarMapa(pontos, roteador, modelo, { largura: mapa.largura_m, altura: mapa.altura_m, passo: 0.1 });
  const c = document.createElement('canvas');
  c.width = g.nx;
  c.height = g.ny;
  const cx = c.getContext('2d');
  const img = cx.createImageData(g.nx, g.ny);
  for (let k = 0; k < g.valores.length; k++) {
    const [r, gg, b] = corSinal(g.valores[k]);
    img.data[4 * k] = r; img.data[4 * k + 1] = gg; img.data[4 * k + 2] = b; img.data[4 * k + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

function svgEl(tag, attrs = {}, ...filhos) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
  for (const f of filhos) if (f) e.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return e;
}

function planta(ctx, mapa, pontos, { modelo, aoTocar, alvo, paredes }) {
  const W = mapa.largura_m, H = mapa.altura_m;
  const rot = mapa.roteador_x !== null && mapa.roteador_x !== undefined ? { x: mapa.roteador_x, y: mapa.roteador_y } : null;
  const s = svgEl('svg', { viewBox: `-0.3 -0.3 ${W + 0.6} ${H + 0.6}`, class: 'planta-wifi', role: 'img', 'aria-label': `Planta ${mapa.nome}: ${pontos.length} pontos medidos` });
  s.append(svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: '#F6F1EA', stroke: '#1C1A20', 'stroke-width': 0.06 }));
  if (pontos.length >= 2) {
    s.append(svgEl('image', { href: imagemCalor(mapa, pontos, rot, modelo), x: 0, y: 0, width: W, height: H, preserveAspectRatio: 'none', opacity: 0.6 }));
  }
  for (let x = 1; x < W; x++) s.append(svgEl('line', { x1: x, x2: x, y1: 0, y2: H, stroke: '#1C1A20', 'stroke-opacity': 0.08, 'stroke-width': 0.02 }));
  for (let y = 1; y < H; y++) s.append(svgEl('line', { x1: 0, x2: W, y1: y, y2: y, stroke: '#1C1A20', 'stroke-opacity': 0.08, 'stroke-width': 0.02 }));
  for (const w of paredes || []) s.append(svgEl('line', { x1: w.a.x, y1: w.a.y, x2: w.b.x, y2: w.b.y, stroke: '#1C1A20', 'stroke-width': 0.12, 'stroke-linecap': 'round' }));
  if (rot) {
    s.append(svgEl('circle', { cx: rot.x, cy: rot.y, r: 0.32, fill: '#1C1A20' }));
    s.append(svgEl('text', { x: rot.x, y: rot.y + 0.12, 'text-anchor': 'middle', 'font-size': 0.32, fill: '#fff', 'font-weight': 700 }, 'R'));
  }
  for (const p of pontos) {
    const f = faixaSinal(p.rssi);
    s.append(svgEl('circle', { cx: p.x, cy: p.y, r: 0.22, fill: f.cor, stroke: '#fff', 'stroke-width': 0.06 }));
    s.append(svgEl('text', { x: p.x, y: p.y - 0.32, 'text-anchor': 'middle', 'font-size': 0.34, 'font-weight': 700, fill: '#1C1A20', stroke: '#fff', 'stroke-width': 0.08, 'paint-order': 'stroke' }, String(Math.round(p.rssi))));
  }
  if (alvo) {
    s.append(svgEl('circle', { cx: alvo.x, cy: alvo.y, r: 0.3, fill: 'none', stroke: '#3B7DD8', 'stroke-width': 0.08, 'stroke-dasharray': '0.15 0.1' }));
  }
  if (aoTocar) {
    s.style.cursor = 'crosshair';
    s.addEventListener('click', (ev) => {
      const r = s.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * (W + 0.6) - 0.3;
      const y = ((ev.clientY - r.top) / r.height) * (H + 0.6) - 0.3;
      if (x < 0 || y < 0 || x > W || y > H) return;
      aoTocar({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
    });
  }
  return ctx.el('div', { class: 'planta-caixa' }, s);
}

function legendaSinal(ctx) {
  const { el } = ctx;
  return el('div', { class: 'legenda-sinal' }, FAIXAS_SINAL.map((f) => el('span', {},
    el('span', { class: 'amostra', style: `background:${f.cor}` }),
    `${f.nome}${Number.isFinite(f.min) ? ` (≥ ${f.min})` : ' (< −85)'}`)));
}

function cartaoCiencia(ctx, pontos, rot, modelo, ficticio) {
  const { el } = ctx;
  if (!rot) return cartao(ctx, 'A física do sinal', explicacao(ctx, 'Marque onde fica o roteador na planta para ver a curva do sinal com a distância.'));
  if (!modelo) {
    return cartao(ctx, 'A física do sinal', explicacao(ctx, `Com 3 pontos ou mais (em distâncias diferentes do roteador), aparece aqui o modelo do sinal da casa. Agora: ${pontos.length} ${pontos.length === 1 ? 'ponto' : 'pontos'}.`));
  }
  const origem = ficticio ? 'simulado' : 'real';
  const dMax = Math.max(...modelo.residuos.map((r) => r.d)) * 1.1;
  const curva = [];
  for (let k = 0; k <= 40; k++) {
    const d = 0.5 + ((dMax - 0.5) * k) / 40;
    curva.push([d, prever(modelo, d)]);
  }
  const piores = modelo.residuos.slice().sort((a, b) => a.residuo - b.residuo).slice(0, 3).filter((r) => r.residuo < -Math.max(3, modelo.sigma));
  return cartao(ctx, 'A física do sinal',
    el('div', { class: 'lista' },
      el('div', { class: 'linha-lista' }, el('span', {}, 'Sinal a 1 metro (P0)'), el('strong', {}, `${fmt(modelo.P0, 1)} dBm`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Expoente de perda (n)'), el('strong', {}, `${fmt(modelo.n, 2)}${modelo.epN ? ` ± ${fmt(modelo.epN, 2)}` : ''}`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Sombreamento (σ)'), el('strong', {}, `${fmt(modelo.sigma, 1)} dB`)),
      el('div', { class: 'linha-lista' }, el('span', {}, 'Quanto a curva explica'), el('strong', {}, `R² = ${fmt(modelo.r2, 2)} (${modelo.pontos} pontos)`))),
    grafico({
      titulo: 'Sinal contra a distância do roteador', altura: 200, unidade: 'dBm', decimais: 0, eixoX: 'numero', unidadeX: 'm', decimaisX: 1,
      xMin: 0, xMax: Math.ceil(dMax),
      series: [
        { nome: 'Modelo log-distância', pontos: curva, cor: CORES.modelo, espessura: 1.6, unidade: 'dBm', decimais: 1 },
        { nome: 'Pontos medidos', tipo: 'pontos', raio: 3.2, pontos: modelo.residuos.map((r) => [r.d, r.rssi]).sort((a, b) => a[0] - b[0]), cor: CORES.umid, origem, unidade: 'dBm' },
      ],
      linhasH: [{ y: -67, rotulo: 'bom', cor: '#2F7D52' }, { y: -80, rotulo: 'fraco', cor: '#C2532B' }],
      resumo: 'Força do sinal medida em cada ponto contra a distância do roteador, com a curva do modelo.',
    }),
    explicacao(ctx, `RSSI = P0 − 10·n·log₁₀(d). No espaço livre n = 2; nesta casa n = ${fmt(modelo.n, 1)}: cada vez que a distância dobra, o sinal cai ${fmt(10 * modelo.n * Math.log10(2), 1)} dB. O σ é quanto cada lugar foge da curva por causa de paredes e móveis.`),
    piores.length ? el('div', { class: 'lista' }, el('span', { class: 'mini', style: 'font-weight:600' }, 'Onde o sinal fica bem abaixo da curva'),
      piores.map((r) => el('div', { class: 'linha-lista' }, el('span', {}, `Ponto (${fmt(r.x, 1)} m, ${fmt(r.y, 1)} m)`),
        el('strong', {}, `${fmt(r.residuo, 0)} dB: parede ou móvel no caminho`)))) : null);
}

async function painelMedicao(ctx, mapa, placas, recarregar) {
  const { el } = ctx;
  const caixa = el('section', { class: 'card' });
  const reais = placas.filter((p) => p.origem === 'real');
  if (!reais.length) {
    caixa.append(el('h2', { style: 'font-size:17px' }, 'Medir'),
      explicacao(ctx, 'Para medir, precisa de uma placa real (o ESP32). Quando ela estiver cadastrada, ligue-a num carregador portátil, ligue o modo medição aqui e ande pela casa.'));
    return caixa;
  }
  if (!E.placaId || !reais.some((p) => p.id === E.placaId)) E.placaId = reais[0].id;
  const pintar = () => {
    const v = E.vivo;
    const sessao = v?.sessao;
    const wifi = v?.sensores?.find((s) => s.grandeza === 'sinal_wifi');
    const ult = wifi?.ao_vivo?.[wifi.ao_vivo.length - 1];
    const fresco = ult && Date.now() - ult[0] * 1000 < 15000;
    const depois = E.medindo ? (wifi?.ao_vivo || []).filter((l) => l[0] * 1000 >= E.medindo.desde).length : 0;
    const filhos = [
      el('h2', { style: 'font-size:17px' }, 'Medir'),
      reais.length > 1 ? el('label', { class: 'campo' }, el('span', {}, 'Placa'),
        el('select', { class: 'input', onchange: (e) => { E.placaId = e.target.value; E.vivo = null; recarregar(); } },
          reais.map((p) => el('option', { value: p.id, selected: p.id === E.placaId }, p.nome)))) : null,
    ];
    if (!sessao || sessao.motivo !== 'wifi') {
      filhos.push(explicacao(ctx, 'Ligue a placa num carregador portátil (power bank) e toque em “Ligar modo medição”. Depois aperte o botão EN da placa: em uns 30 segundos o sinal aparece aqui, de 5 em 5 segundos.'),
        el('button', { type: 'button', class: 'botao', onclick: async () => {
          try { ctx.ok(await ctx.sb.rpc('iniciar_ao_vivo', { p_dispositivo: E.placaId, p_motivo: 'wifi', p_minutos: 60 })); ctx.toast('Modo medição ligado por 1 hora.'); atualizarVivo(); } catch { /* aviso */ }
        } }, 'Ligar modo medição (1 hora)'));
    } else {
      filhos.push(
        el('div', { class: 'sinal-agora' },
          el('span', { class: 'mini' }, fresco ? 'Sinal agora' : 'Esperando o sinal da placa (aperte o botão EN dela)…'),
          el('strong', { class: 'sora', style: `font-size:34px;color:${fresco ? faixaSinal(ult[1]).cor : '#9A949E'}` }, fresco ? `${Math.round(ult[1])} dBm` : '– dBm'),
          fresco ? el('span', { class: 'mini' }, faixaSinal(ult[1]).nome) : null),
        el('span', { class: 'mini' }, E.alvo ? `Ponto escolhido: ${fmt(E.alvo.x, 1)} m × ${fmt(E.alvo.y, 1)} m. Fique parado lá com a placa.` : 'Toque na planta no lugar onde você está com a placa.'),
        E.medindo
          ? el('div', { class: 'coleta' }, el('div', { class: 'barra-uso' }, el('span', { style: `width:${Math.min(100, (100 * depois) / 3)}%;background:#3B7DD8` })),
            el('span', { class: 'mini' }, `Medindo… ${depois} de 3 leituras`))
          : el('button', { type: 'button', class: 'botao', disabled: !E.alvo || !fresco, onclick: () => { E.medindo = { ...E.alvo, desde: Date.now() }; pintar(); } }, `Medir aqui (${MEDIR_S} s)`),
        el('button', { type: 'button', class: 'link', style: 'align-self:flex-start', onclick: async () => {
          try { ctx.ok(await ctx.sb.rpc('encerrar_ao_vivo', { p_dispositivo: E.placaId })); E.medindo = null; ctx.toast('Modo medição encerrado.'); atualizarVivo(); } catch { /* aviso */ }
        } }, 'Terminar a medição'));
      if (E.medindo && depois >= 3) {
        const m = E.medindo;
        E.medindo = null;
        ctx.sb.rpc('salvar_ponto_wifi', { p_mapa: mapa.id, p_x: m.x, p_y: m.y, p_dispositivo: E.placaId, p_segundos: MEDIR_S }).then(({ data, error }) => {
          if (error) { ctx.toast(error.message); return; }
          ctx.toast(`Ponto salvo: ${fmt(data.rssi, 0)} dBm (mediana de ${data.n} leituras).`);
          E.alvo = null;
          recarregar();
        });
      }
    }
    caixa.replaceChildren(...filhos.filter(Boolean));
  };
  const atualizarVivo = async () => {
    const { data } = await ctx.sb.rpc('ao_vivo', { p_dispositivo: E.placaId, p_segundos: 60 });
    E.vivo = data || null;
    if (caixa.isConnected || !E.vivo) pintar();
  };
  await atualizarVivo();
  pintar();
  clearInterval(E.timer);
  E.timer = setInterval(() => {
    if (!caixa.isConnected || location.hash !== '#/wifi') { clearInterval(E.timer); E.timer = null; return; }
    if (document.visibilityState === 'visible' && E.vivo?.sessao) atualizarVivo();
  }, 3000);
  E.repintar = pintar;
  return caixa;
}

export async function telaWifi(ctx) {
  const { el, sb } = ctx;
  const dono = ctx.ehDono();
  const blocos = [];
  let mapas = [], pontos = [], paredes = null;
  if (E.demo) {
    const d = demonstracao();
    mapas = [d.mapa];
    pontos = d.pontos;
    paredes = d.paredes;
  } else {
    const r = await sb.from('mapas_wifi').select('*').eq('casa_id', ctx.S.casaId).order('criado_em');
    if (r.error) {
      return el('div', { class: 'tela sem-nav' }, heroi(ctx), el('div', { class: 'conteudo', style: 'margin-top:14px' },
        cartao(ctx, /mapas_wifi|relation|schema/i.test(r.error.message || '') ? 'Falta o SQL 014' : 'Sem acesso',
          explicacao(ctx, /mapas_wifi|relation|schema/i.test(r.error.message || '') ? 'Rode supabase/014_avisos_ao_vivo_ar_relatorio.sql no Supabase.' : 'O Mapa do Wi-Fi não está liberado para você nesta casa.'))));
    }
    mapas = r.data || [];
  }
  if (!E.demo && (!E.mapaId || !mapas.some((m) => m.id === E.mapaId))) E.mapaId = mapas[0]?.id || null;
  const mapa = E.demo ? mapas[0] : mapas.find((m) => m.id === E.mapaId);
  if (!E.demo && mapa) {
    const r = await sb.from('pontos_wifi').select('*').eq('mapa_id', mapa.id).order('medido_em');
    pontos = r.data || [];
  }

  if (E.demo) {
    blocos.push(el('section', { class: 'faixa-origem ficticio', role: 'note' }, el('strong', {}, 'Exemplo com dados fictícios'),
      el('span', {}, 'Uma casa inventada de 12 × 8 metros, com o roteador na sala e quatro paredes. Os sinais vêm da física com ruído, não de uma medida.'),
      el('button', { type: 'button', class: 'link', style: 'align-self:flex-start', onclick: () => { E.demo = false; ctx.render(); } }, 'Sair do exemplo')));
  } else if (pontos.length) {
    const fict = pontos.some((p) => p.origem === 'simulado');
    blocos.push(el('section', { class: `faixa-origem ${fict ? 'misto' : 'real'}`, role: 'note' },
      el('strong', {}, fict ? 'Pontos reais e fictícios' : 'Dados reais'), el('span', {}, 'Cada ponto foi medido pela placa no lugar marcado.')));
  }

  if (!mapa) {
    if (dono) {
      const nome = el('input', { class: 'input', maxlength: '40', value: 'Térreo' });
      const larg = el('input', { class: 'input', type: 'number', inputmode: 'decimal', min: '2', max: '100', value: '12' });
      const alt = el('input', { class: 'input', type: 'number', inputmode: 'decimal', min: '2', max: '100', value: '8' });
      blocos.push(cartao(ctx, 'Comece pela planta',
        explicacao(ctx, 'Um retângulo do tamanho aproximado da casa (ou do andar), em metros. Depois você marca o roteador e os pontos tocando nele.'),
        el('label', { class: 'campo' }, el('span', {}, 'Nome'), nome),
        el('div', { class: 'duas-colunas' }, el('label', { class: 'campo' }, el('span', {}, 'Largura (m)'), larg), el('label', { class: 'campo' }, el('span', {}, 'Profundidade (m)'), alt)),
        el('button', { type: 'button', class: 'botao', onclick: async () => {
          const { data, error } = await sb.from('mapas_wifi').insert({ casa_id: ctx.S.casaId, nome: nome.value.trim() || 'Térreo', largura_m: Number(larg.value) || 12, altura_m: Number(alt.value) || 8 }).select().single();
          if (error) { ctx.toast(error.message); return; }
          E.mapaId = data.id;
          E.modo = 'roteador';
          ctx.render();
        } }, 'Criar a planta')));
    } else {
      blocos.push(cartao(ctx, 'Ainda sem mapa', explicacao(ctx, 'Quando o mapa for feito, aparece aqui onde o sinal do Wi-Fi chega bem e onde fica fraco.')));
    }
    blocos.push(el('button', { type: 'button', class: 'botao contorno', onclick: () => { E.demo = true; ctx.render(); } }, 'Ver um exemplo com dados fictícios'));
  } else {
    const rot = mapa.roteador_x !== null && mapa.roteador_x !== undefined ? { x: mapa.roteador_x, y: mapa.roteador_y } : null;
    const modelo = rot ? ajustarLogDistancia(pontos, rot) : null;
    const pode = dono && !E.demo;
    const modoRoteador = pode && (E.modo === 'roteador' || !rot);
    const aoTocar = !pode ? null : async (p) => {
      if (modoRoteador) {
        const { error } = await sb.from('mapas_wifi').update({ roteador_x: p.x, roteador_y: p.y }).eq('id', mapa.id);
        if (error) { ctx.toast(error.message); return; }
        E.modo = 'medir';
        ctx.toast('Roteador marcado.');
        ctx.render();
        return;
      }
      E.alvo = p;
      E.repintar?.();
      const svgAlvo = document.querySelector('.planta-caixa');
      if (svgAlvo) svgAlvo.replaceWith(planta(ctx, mapa, pontos, { modelo, aoTocar, alvo: E.alvo, paredes }));
    };
    const pior = pontos.length ? pontos.reduce((a, b) => (b.rssi < a.rssi ? b : a)) : null;
    blocos.push(cartao(ctx, mapa.nome,
      mapas.length > 1 && !E.demo ? el('select', { class: 'input', onchange: (e) => { E.mapaId = e.target.value; ctx.render(); } },
        mapas.map((m) => el('option', { value: m.id, selected: m.id === mapa.id }, m.nome))) : null,
      el('span', { class: 'mini' }, `${fmt(mapa.largura_m, 1)} × ${fmt(mapa.altura_m, 1)} m · ${pontos.length} ${pontos.length === 1 ? 'ponto medido' : 'pontos medidos'}`),
      modoRoteador ? el('div', { class: 'aviso-suave' }, el('strong', {}, 'Toque na planta onde fica o roteador.')) : null,
      planta(ctx, mapa, pontos, { modelo, aoTocar, alvo: E.alvo, paredes }),
      legendaSinal(ctx),
      pior ? el('span', { class: 'texto-suave' }, `Pior ponto: ${Math.round(pior.rssi)} dBm (${faixaSinal(pior.rssi).nome.toLowerCase()}), a ${fmt(rot ? distancia(pior, rot) : NaN, 1)} m do roteador.`) : null,
      pode && rot ? el('button', { type: 'button', class: 'link', style: 'align-self:flex-start', onclick: () => { E.modo = 'roteador'; ctx.render(); } }, 'Mudar o lugar do roteador') : null));
    if (pode && rot) {
      const { data: placas } = await sb.rpc('placas_casa', { p_casa: ctx.S.casaId });
      blocos.push(await painelMedicao(ctx, mapa, placas || [], () => ctx.render()));
    }
    blocos.push(cartaoCiencia(ctx, pontos, rot, modelo, E.demo));
    if (pode && pontos.length) {
      blocos.push(el('details', { class: 'detalhes card' }, el('summary', {}, `Pontos medidos (${pontos.length})`),
        el('div', { class: 'lista' }, pontos.map((p) => el('div', { class: 'linha-lista' },
          el('span', {}, `${fmt(p.x, 1)} × ${fmt(p.y, 1)} m · ${Math.round(p.rssi)} dBm `, chipOrigem(p.origem, { pequeno: true })),
          el('button', { type: 'button', class: 'link perigo', onclick: async () => {
            const { error } = await sb.from('pontos_wifi').delete().eq('id', p.id);
            if (error) ctx.toast(error.message); else ctx.render();
          } }, 'Apagar'))))));
    }
    if (!E.demo && !pontos.length) blocos.push(el('button', { type: 'button', class: 'botao contorno', onclick: () => { E.demo = true; ctx.render(); } }, 'Ver um exemplo com dados fictícios'));
  }
  blocos.push(cartao(ctx, 'Dicas para o roteador',
    explicacao(ctx, 'Acima de −67 dBm o sinal é bom para tudo; abaixo de −75 dBm vídeos travam; abaixo de −85 dBm a conexão cai. O melhor lugar para o roteador é no centro da casa, alto e longe de paredes grossas, espelhos, aquário e micro-ondas (que usa a mesma faixa de 2,4 GHz). A rede de 2,4 GHz atravessa paredes melhor que a de 5 GHz; a placa só enxerga a de 2,4 GHz.')));
  return el('div', { class: 'tela sem-nav' }, heroi(ctx), el('div', { class: 'conteudo', style: 'margin-top:14px' }, ...blocos));
}
