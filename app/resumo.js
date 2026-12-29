// Home Analysis — a "inteligência" do Relatório: transforma os números de um
// período (e do período anterior, do mesmo tamanho) em destaques curtos.
//
// Por enquanto são regras e estatística simples sobre os dados do banco, sem
// IA. Cada destaque é um objeto organizado ({ secao, nivel, texto, url,
// ficticio, dados }) para que, no futuro, uma IA possa receber exatamente
// esta lista e escrever um texto corrido por cima, sem ver os dados brutos.
//
// Sem dependências do navegador: roda nos testes do Node.

export const FUSO = 'America/Sao_Paulo';

// Partes do relatório, na ordem em que aparecem, e os projetos que dão
// acesso a cada uma (sem projeto = todo morador vê).
export const SECOES = [
  { chave: 'fora', nome: 'Fora de casa', projetos: ['fora'] },
  { chave: 'quarto', nome: 'Quarto', projetos: ['quarto'] },
  { chave: 'plantas', nome: 'Plantas', projetos: ['cacto', 'babosa', 'erva_baleeira'] },
  { chave: 'estacao', nome: 'Estação do tempo', projetos: ['estacao'] },
  { chave: 'internet', nome: 'Internet', projetos: ['internet'] },
  { chave: 'vigia', nome: 'Placas', projetos: ['vigia'] },
  { chave: 'ar', nome: 'Ar do quarto', projetos: ['co2'] },
  { chave: 'banho', nome: 'Banho', projetos: ['banho'] },
  { chave: 'encomendas', nome: 'Encomendas', projetos: ['encomendas'] },
  { chave: 'guarda_chuva', nome: 'Guarda-chuva', projetos: ['guarda_chuva'] },
  { chave: 'avisos', nome: 'Seus avisos', projetos: [] },
];
const ORDEM_SECAO = SECOES.map((s) => s.chave);
const ORDEM_NIVEL = { alerta: 0, atencao: 1, info: 2, bom: 3 };

// projetos: objeto { chave: ... } com os projetos que a pessoa vê, ou null
// (ainda não carregou: mostra tudo e o banco filtra).
export function secoesVisiveis(projetos) {
  return SECOES.filter((s) => !projetos || !s.projetos.length || s.projetos.some((p) => projetos[p]));
}

// Escolha salva (lista de chaves) ou null = todas as visíveis.
export function secoesEscolhidas(projetos, salvas) {
  const visiveis = secoesVisiveis(projetos).map((s) => s.chave);
  if (!Array.isArray(salvas)) return new Set(visiveis);
  return new Set(visiveis.filter((k) => salvas.includes(k)));
}

const formatadores = new Map();
export function num(v, casas = 0) {
  if (!Number.isFinite(v)) return '–';
  if (!formatadores.has(casas)) {
    formatadores.set(casas, new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }));
  }
  return formatadores.get(casas).format(v);
}

// 1520 → "1.520"
export const milhar = (v) => num(Math.round(v));

export function plural(n, um, varios) {
  return `${num(n)} ${n === 1 ? um : varios}`;
}

// segundos → "37 min", "2 h 10 min", "1 dia e 3 h"
export function duracao(seg) {
  if (!Number.isFinite(seg) || seg < 0) return '–';
  const min = Math.max(1, Math.round(seg / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  const dias = `${d} ${d === 1 ? 'dia' : 'dias'}`;
  return hh ? `${dias} e ${hh} h` : dias;
}

const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const fmtDiaHora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Horas do período (para saber se cabe a hora sozinha ou precisa do dia).
export function horasDoPeriodo(rel) {
  if (!rel?.de || !rel?.ate) return 0;
  return (new Date(rel.ate) - new Date(rel.de)) / 3600000;
}

// Destaques de um período comparado com o anterior.
//   atual, anterior: o que o banco devolve ({ de, ate, secoes }) ou null
//   rotuloAnterior: "ontem até esta hora", "os 7 dias anteriores"...
//   nomes: nome de cada planta pela chave do projeto
export function destaques(atual, anterior, rotuloAnterior = 'o período anterior', nomes = {}) {
  const s = atual?.secoes || {};
  const a = anterior?.secoes || {};
  const temAnterior = Boolean(anterior);
  const horas = horasDoPeriodo(atual);
  const quando = (iso) => (horas > 26 ? fmtDiaHora : fmtHora).format(new Date(iso)).replace(', ', ' ');
  const antes = (texto) => (temAnterior ? `; ${rotuloAnterior}: ${texto}` : '');
  const out = [];
  const add = (secao, nivel, icone, texto, url, ficticio = false, dados = {}) =>
    out.push({ secao, nivel, icone, texto, url, ficticio, dados });

  // Fora de casa: pedidos de SOS
  if (s.fora?.sos > 0) {
    const abertos = s.fora.sos - (s.fora.resolvidos || 0);
    const fim = abertos > 0 ? `, ${plural(abertos, 'ainda aberto', 'ainda abertos')}`
      : (s.fora.sos === 1 ? ', resolvido' : ', todos resolvidos');
    add('fora', abertos > 0 ? 'alerta' : 'atencao', 'alerta', `${plural(s.fora.sos, 'pedido', 'pedidos')} de SOS${fim}`, '#/fora', false,
      { sos: s.fora.sos, abertos });
  }

  // Quarto: chamadas de ajuda (sem a parte = nenhuma chamada)
  if (s.quarto?.chamadas > 0) {
    const q = s.quarto;
    let texto = `${plural(q.chamadas, 'chamada', 'chamadas')} de ajuda no quarto`;
    if (q.atendidas && Number.isFinite(q.minutos_ate_atender)) {
      const m = q.minutos_ate_atender;
      texto += m < 1 ? '; alguém foi em menos de 1 min, em média' : `; alguém foi em ${num(m, m < 10 ? 1 : 0)} min, em média`;
    }
    texto += antes(num(a.quarto?.chamadas || 0));
    add('quarto', 'atencao', 'cama', texto, '#/quarto', false, { chamadas: q.chamadas, anterior: a.quarto?.chamadas || 0 });
  }

  // Placas: buracos nas leituras (sem energia ou travou). Um "tudo certo" por origem.
  const placas = s.vigia || [];
  for (const v of placas) {
    if (v.buracos > 0) {
      add('vigia', 'atencao', 'chip',
        `A placa “${v.nome}” ficou ${duracao(v.minutos_sem_medir * 60)} sem medir (${plural(v.buracos, 'vez', 'vezes')}): faltou energia ou ela travou`,
        '#/vigia', v.origem === 'simulado', { placa: v.nome, buracos: v.buracos, minutos: v.minutos_sem_medir });
    }
  }
  for (const origem of ['real', 'simulado']) {
    const grupo = placas.filter((v) => v.origem === origem);
    if (grupo.length && grupo.every((v) => !v.buracos)) {
      add('vigia', 'bom', 'chip', grupo.length === 1 ? `A placa “${grupo[0].nome}” mediu sem interrupção` : 'As placas mediram sem interrupção',
        '#/vigia', origem === 'simulado', { placas: grupo.length });
    }
  }

  // Internet (contada pela placa)
  const i = s.internet;
  if (i && i.horas_observadas > 0) {
    const f = i.origem === 'simulado';
    const ant = a.internet;
    if (i.quedas > 0) {
      add('internet', 'atencao', 'wifi',
        `A internet caiu ${plural(i.quedas, 'vez', 'vezes')} (${duracao(i.horas_fora * 3600)} fora)${ant ? antes(plural(ant.quedas, 'vez', 'vezes')) : ''}`,
        '#/internet', f, { quedas: i.quedas, horas_fora: i.horas_fora, anterior: ant?.quedas ?? null });
    } else if (i.curtas > 0) {
      add('internet', 'info', 'wifi', `Internet sem quedas longas; ${plural(i.curtas, 'falha curta', 'falhas curtas')}`, '#/internet', f,
        { curtas: i.curtas });
    } else {
      const obs = i.horas_observadas;
      const noAr = Math.max(0, obs - i.horas_fora);
      const quanto = obs < 2 ? `nas ${duracao(obs * 3600)} observadas`
        : `${num((100 * noAr) / obs, noAr / obs > 0.99 && noAr < obs ? 1 : 0)}% (${num(Math.round(noAr))} de ${num(Math.round(obs))} h)`;
      add('internet', 'bom', 'wifi', `Internet no ar o tempo todo: ${quanto}`, '#/internet', f, { horas: obs });
    }
  }

  // Ar do quarto (CO₂)
  const ar = s.ar;
  if (ar) {
    const f = ar.origem === 'simulado';
    const comp = a.ar ? antes(`média de ${milhar(a.ar.media)} ppm`) : '';
    if (ar.horas_acima_1400 > 0) {
      add('ar', 'atencao', 'vento', `O CO₂ passou de 1.400 ppm por ${duracao(ar.horas_acima_1400 * 3600)} (pico de ${milhar(ar.maximo)} ppm)${comp}`,
        '#/ar', f, { horas_acima_1400: ar.horas_acima_1400, maximo: ar.maximo });
    } else if (ar.horas_acima_1000 > 0) {
      add('ar', 'info', 'vento', `CO₂ acima de 1.000 ppm por ${duracao(ar.horas_acima_1000 * 3600)}; média de ${milhar(ar.media)} ppm${comp}`,
        '#/ar', f, { horas_acima_1000: ar.horas_acima_1000, media: ar.media });
    } else {
      add('ar', 'bom', 'vento', `Ar do quarto bom: CO₂ médio de ${milhar(ar.media)} ppm${comp}`, '#/ar', f, { media: ar.media });
    }
  }

  // Plantas
  for (const p of s.plantas || []) {
    const nome = nomes[p.projeto] || p.projeto;
    const f = p.origem === 'simulado';
    if (p.horas_abaixo > 0) {
      add('plantas', 'atencao', 'gota', `${nome}: ${duracao(p.horas_abaixo * 3600)} abaixo do ponto de rega (${num(p.limiar)}%)`,
        `#/planta/${p.projeto}`, f, { planta: p.projeto, horas_abaixo: p.horas_abaixo });
    }
    if (p.regas > 0) {
      add('plantas', 'info', 'gota', `${nome}: ${plural(p.regas, 'rega percebida', 'regas percebidas')}; solo de ${num(p.minimo)}% a ${num(p.maximo)}%`,
        `#/planta/${p.projeto}`, f, { planta: p.projeto, regas: p.regas });
    }
  }

  // Estação do tempo (com menos de 2 horas de período, mínima e máxima não dizem nada)
  const t = s.estacao?.temperatura;
  if (t?.minimo && t?.maximo && horas >= 2) {
    let texto = `Temperatura de ${num(t.minimo.valor, 1)} °C (${quando(t.minimo.em)}) a ${num(t.maximo.valor, 1)} °C (${quando(t.maximo.em)})`;
    const ta = a.estacao?.temperatura;
    if (ta && Number.isFinite(ta.media)) {
      const d = t.media - ta.media;
      if (Math.abs(d) >= 1) texto += `; em média ${num(Math.abs(d), 1)} °C ${d > 0 ? 'mais quente' : 'mais fria'} que ${rotuloAnterior}`;
    }
    add('estacao', 'info', 'termometro', texto, '#/estacao', t.origem === 'simulado', { minimo: t.minimo.valor, maximo: t.maximo.valor });
  }
  const pr = s.estacao?.pressao;
  if (pr?.minimo && pr?.maximo && horas <= 36) {
    const amp = pr.maximo.valor - pr.minimo.valor;
    if (amp >= 6) {
      add('estacao', 'info', 'termometro', `A pressão variou ${num(amp, 1)} hPa: sinal de mudança no tempo`, '#/estacao', pr.origem === 'simulado',
        { amplitude: amp });
    }
  }

  // Banho (da casa, sem dizer quem; e a própria pessoa)
  if (s.banho?.banhos > 0) {
    const b = s.banho;
    let texto = `${plural(b.banhos, 'banho', 'banhos')} na casa, ${num(b.minutos_medio)} min em média`;
    if (b.voce?.banhos) texto += `; você: ${num(b.voce.banhos)}`;
    texto += antes(num(a.banho?.banhos || 0));
    add('banho', 'info', 'onda', texto, '#/banho', false, { banhos: b.banhos, anterior: a.banho?.banhos || 0 });
  }

  // Encomendas
  if (s.encomendas?.recebidas > 0) {
    const x = s.encomendas;
    if (x.atrasadas > 0) {
      add('encomendas', 'atencao', 'pacote', `${plural(x.atrasadas, 'encomenda chegou', 'encomendas chegaram')} depois do prazo`, '#/encomendas', false,
        { atrasadas: x.atrasadas });
    }
    add('encomendas', 'info', 'pacote',
      `${plural(x.recebidas, 'encomenda chegou', 'encomendas chegaram')}${x.sem_aviso ? ` (${num(x.sem_aviso)} fora da lista)` : ''}`,
      '#/encomendas', false, { recebidas: x.recebidas });
  }

  // Guarda-chuva (da própria pessoa)
  if (s.guarda_chuva?.dias > 0) {
    add('guarda_chuva', 'info', 'nuvem', `Lembrete de guarda-chuva em ${plural(s.guarda_chuva.dias, 'dia', 'dias')}`, '#/guarda-chuva', false,
      { dias: s.guarda_chuva.dias });
  }

  return out.sort((x, y) => (ORDEM_NIVEL[x.nivel] - ORDEM_NIVEL[y.nivel])
    || (ORDEM_SECAO.indexOf(x.secao) - ORDEM_SECAO.indexOf(y.secao)));
}

// Origens das partes que vêm de sensor ("real", "simulado").
export function origensDoRelatorio(secoes = {}) {
  return new Set([
    ...(secoes.plantas || []).map((p) => p.origem),
    ...Object.values(secoes.estacao || {}).map((x) => x?.origem),
    secoes.internet?.origem, ...(secoes.vigia || []).map((v) => v.origem), secoes.ar?.origem,
  ].filter(Boolean));
}
