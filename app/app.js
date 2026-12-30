// Home Analysis — app (PWA)
// Telas: login, primeira casa, Início, Fora de casa, Quarto, Encomendas, Banho,
// Plantas e Placas (plantas.js), Estação do tempo e Guarda-chuva (estacao.js),
// Vigia e Internet (vigia.js), modo ao vivo das placas (aovivo.js), Mapa do
// Wi-Fi (wifi.js), Ar do quarto (ar.js), as abas Relatório (relatorio.js, com
// os destaques de resumo.js) e Alertas (alertas.js) e o Perfil (com os avisos,
// avisos.js, e o uso do plano, plano.js). O Início tem os projetos fixados de
// cada pessoa e o modo fácil (facil.js); o SOS tem a saída sem internet (sos.js).
// Dados no Supabase; regras de acesso no banco (RLS), ver supabase/*.sql.

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, DIAS_LIMPEZA_SOS } from './config.js';
import { telaPlanta, telaPlacas, PLANTAS, chegouNovidade } from './plantas.js';
import { chipOrigem, fmt } from './graficos.js';
import { telaEstacao, telaGuardaChuva } from './estacao.js';
import { telaVigia, telaInternet } from './vigia.js';
import { cartaoAvisos, renovarInscricao } from './avisos.js';
import { telaAoVivo } from './aovivo.js';
import { telaWifi } from './wifi.js';
import { telaAr } from './ar.js';
import { telaRelatorio } from './relatorio.js';
import { telaAlertas } from './alertas.js';
import { blocoFacil } from './facil.js';
import {
  janelaSemInternet, ehErroDeRede, guardarContatos, esquecerContatos, temContatosGuardados, guardarNome,
  guardarPendente, lerPendente, limparPendente, normalizarTelefone, formatarTelefone, EMERGENCIAS,
} from './sos.js';
import { cartaoPlano } from './plano.js';

// ---------------------------------------------------------------------
// Utilitários de interface
// ---------------------------------------------------------------------
const ICONES = {
  voltar: '<path d="M15 18l-6-6 6-6"/>',
  sino: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  seta: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  casa: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  grafico: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  perfil: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  saida: '<path d="M14 4h5v16h-5"/><path d="M10 12H3"/><path d="M6 8l-4 4 4 4"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chegada: '<path d="M12 22s7-6 7-12a7 7 0 1 0-14 0c0 6 7 12 7 12z"/><path d="M9 10l2 2 4-4"/>',
  lua: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  telefone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  porta: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M3 21h18"/><circle cx="14.5" cy="12" r="1"/>',
  cama: '<path d="M3 18V7"/><path d="M3 14h18v4"/><path d="M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="2"/>',
  planta: '<path d="M12 21V9"/><path d="M12 13c-3 0-5-2-5-5 3 0 5 2 5 5z"/><path d="M12 11c0-3 2-5 5-5 0 3-2 5-5 5z"/><path d="M7 21h10"/>',
  onda: '<path d="M2 12h4l2-6 4 12 3-9 2 3h5"/>',
  lixeira: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  mais: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  pacote: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/><path d="M7.5 5.5l9 5"/>',
  relatorio: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/>',
  gota: '<path d="M12 21a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5S12.5 4.5 12 2c-.5 2.5-2 4.9-4 6.5S5 12 5 14a7 7 0 0 0 7 7z"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  wifi: '<path d="M5 12.6a10 10 0 0 1 14 0"/><path d="M2 9a15 15 0 0 1 20 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M12 20h.01"/>',
  nuvem: '<path d="M7 17a4.5 4.5 0 1 1 .9-8.9A6 6 0 0 1 19 9.5 3.8 3.8 0 0 1 17.5 17"/><path d="M9 19v2M13 18v3M17 19v2"/>',
  vento: '<path d="M17.7 7.7A2.5 2.5 0 1 1 19.5 12H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>',
  alerta: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  termometro: '<path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  parcial: '<path d="M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.71A4 4 0 0 0 8.4 9.25"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6z"/>',
  nublado: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"/>',
  raio: '<path d="M6 16.33A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.97"/><path d="m13 12-3 5h4l-3 5"/>',
  neblina: '<path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24"/><path d="M16 17H7M17 21H9"/>',
  copiar: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
};

function img3d(nome, tam, extra = '') {
  return el('img', { src: `img/${nome}.webp`, alt: '', width: String(tam), height: String(tam), style: `width:${tam}px;height:${tam}px;flex-shrink:0;${extra}` });
}

function icone(nome, { cor = 'currentColor', tam = 22, traco = 2 } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', tam);
  svg.setAttribute('height', tam);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', cor);
  svg.setAttribute('stroke-width', traco);
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONES[nome]; // conteúdo fixo do próprio app
  return svg;
}

// Cria elementos sem innerHTML (texto do usuário nunca vira HTML).
function el(tag, attrs = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') e.value = v;
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    e.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return e;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

const fmtHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const hora = (iso) => fmtHora.format(new Date(iso));
function inicioDoDia() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }

function ir(rota) { if (location.hash === rota) render(); else location.hash = rota; }

// ---------------------------------------------------------------------
// Catálogo de projetos (nome e imagem). Estado e quem vê ficam no banco
// (tabela projetos): cards novos aqui entram "em breve" quando o dono
// abre o app. automacao: true = ESP32/automação, só o dono libera.
// ---------------------------------------------------------------------
const CATALOGO = [
  { chave: 'fora', nome: 'Fora de casa', tipo: 'Segurança', img: 'porta', rota: '#/fora' },
  { chave: 'quarto', nome: 'Quarto da Evelyn', tipo: 'Bem-estar', img: 'quarto', rota: '#/quarto' },
  { chave: 'encomendas', nome: 'Encomendas', tipo: 'Casa', img: 'encomenda', rota: '#/encomendas' },
  { chave: 'banho', nome: 'Banho', tipo: 'Casa', img: 'chuveiro', rota: '#/banho' },
  { chave: 'cacto', nome: 'Cacto', tipo: 'Plantas', img: 'cacto', rota: '#/planta/cacto', status: 'Em breve · ESP32', automacao: true },
  { chave: 'erva_baleeira', nome: 'Erva-baleeira', tipo: 'Plantas', img: 'erva_baleeira', rota: '#/planta/erva_baleeira', status: 'Em breve · ESP32', automacao: true },
  { chave: 'babosa', nome: 'Babosa (aloe vera)', tipo: 'Plantas', img: 'babosa', rota: '#/planta/babosa', status: 'Em breve · ESP32', automacao: true },
  { chave: 'lab_babosa', nome: 'Laboratório da babosa', tipo: 'Ciência', img: 'lab_babosa', status: 'Em breve' },
  { chave: 'maquina', nome: 'Máquina de lavar', tipo: 'Casa', img: 'maquina', status: 'Em breve · ESP32', automacao: true },
  { chave: 'botijao', nome: 'Botijão de gás', tipo: 'Casa', img: 'botijao', status: 'Em breve · ESP32', automacao: true },
  { chave: 'remedios', nome: 'Armário de remédios', tipo: 'Bem-estar', img: 'remedios', status: 'Em breve · ESP32', automacao: true },
  { chave: 'porta_sensor', nome: 'Sensor de porta', tipo: 'Segurança', img: 'porta_sensor', status: 'Em breve · ESP32', automacao: true },
  { chave: 'camera', nome: 'Câmera do portão', tipo: 'Segurança', img: 'camera', status: 'Em breve · mini PC', automacao: true },
  { chave: 'chaves', nome: 'Achar chaves e carteira', tipo: 'Casa', img: 'chaves', status: 'Em breve · Bluetooth', automacao: true },
  { chave: 'tv', nome: 'Controle da TV', tipo: 'Casa', img: 'tv', status: 'Em breve · infravermelho', automacao: true },
  { chave: 'energia', nome: 'Energia da casa', tipo: 'Casa', img: 'energia', status: 'Em breve · ESP32', automacao: true },
  { chave: 'quadro', nome: 'Quadro de força inteligente', tipo: 'Casa', img: 'quadro', status: 'Em breve · apartamento SP', automacao: true },
  { chave: 'gas', nome: 'Alerta de gás de cozinha', tipo: 'Segurança', img: 'gas', status: 'Em breve · ESP32', automacao: true },
  { chave: 'nobreak', nome: 'Nobreak de 12 V', tipo: 'Casa', img: 'nobreak', status: 'Em breve · ESP32', automacao: true },
  { chave: 'alarme', nome: 'Alarme residencial', tipo: 'Segurança', img: 'alarme', status: 'Em breve · ESP32', automacao: true },
  { chave: 'radar', nome: 'Presença por radar', tipo: 'Casa', img: 'radar', status: 'Em breve · ESP32', automacao: true },
  { chave: 'guarda_chuva', nome: 'Lembrete de guarda-chuva', tipo: 'Casa', img: 'guarda_chuva', rota: '#/guarda-chuva', status: 'Em breve', automacao: true },
  { chave: 'vigia', nome: 'Vigia dos dispositivos', tipo: 'Casa', img: 'vigia', rota: '#/vigia', status: 'Em breve · ESP32', automacao: true },
  { chave: 'servidor', nome: 'Servidor central', tipo: 'Casa', img: 'servidor', status: 'Em breve · mini PC', automacao: true },
  { chave: 'wifi', nome: 'Wi-Fi e rádio', tipo: 'Ciência', img: 'wifi', rota: '#/wifi', status: 'Em breve · ESP32', automacao: true },
  { chave: 'estroboscopio', nome: 'Estroboscópio', tipo: 'Ciência', img: 'estroboscopio', status: 'Em breve · ESP32', automacao: true },
  { chave: 'aliasing', nome: 'Aliasing no ADC', tipo: 'Ciência', img: 'aliasing', status: 'Em breve · ESP32', automacao: true },
  { chave: 'meteor', nome: 'Satélites do tempo (Meteor-M)', tipo: 'Ciência', img: 'meteor', status: 'Em breve · SDR', automacao: true },
  { chave: 'radiossonda', nome: 'Radiossondas', tipo: 'Ciência', img: 'radiossonda', status: 'Em breve · SDR', automacao: true },
  { chave: 'vlf', nome: 'Rádio VLF (raios e assobios)', tipo: 'Ciência', img: 'vlf', status: 'Em breve · rádio' },
  { chave: 'jove', nome: 'Radio JOVE (Júpiter e Sol)', tipo: 'Ciência', img: 'jove', status: 'Em breve · rádio' },
  { chave: 'hall', nome: 'Efeito Hall', tipo: 'Ciência', img: 'hall', status: 'Em breve · ESP32', automacao: true },
  { chave: 'zener', nome: 'Tunelamento no Zener', tipo: 'Ciência', img: 'zener', status: 'Em breve · ESP32', automacao: true },
  { chave: 'muons', nome: 'Detector de múons', tipo: 'Ciência', img: 'muons', status: 'Em breve · ESP32', automacao: true },
  { chave: 'stirling', nome: 'Motor Stirling', tipo: 'Ciência', img: 'stirling', status: 'Em breve · ESP32', automacao: true },
  { chave: 'planck', nome: 'Constante de Planck com LEDs', tipo: 'Ciência', img: 'planck', status: 'Em breve · ESP32', automacao: true },
  { chave: 'pendulo', nome: 'Medir g com pêndulo', tipo: 'Ciência', img: 'pendulo', status: 'Em breve · ESP32', automacao: true },
  { chave: 'som', nome: 'Velocidade do som', tipo: 'Ciência', img: 'som', status: 'Em breve · ESP32', automacao: true },
  { chave: 'espectroscopio', nome: 'Espectroscópio com CD', tipo: 'Ciência', img: 'espectroscopio', status: 'Em breve' },
  { chave: 'newton', nome: 'Constante térmica da casa', tipo: 'Ciência', img: 'newton', status: 'Em breve · ESP32', automacao: true },
  { chave: 'fotossintese', nome: 'Fotossíntese em caixa fechada', tipo: 'Ciência', img: 'fotossintese', status: 'Em breve · ESP32', automacao: true },
  { chave: 'magnetometro', nome: 'Magnetômetro (tempestades solares)', tipo: 'Ciência', img: 'magnetometro', status: 'Em breve · ESP32', automacao: true },
  { chave: 'luz_micro', nome: 'Velocidade da luz no micro-ondas', tipo: 'Ciência', img: 'luz_micro', status: 'Em breve' },
  { chave: 'estacao', nome: 'Estação do tempo', tipo: 'Ciência', img: 'estacao', rota: '#/estacao', status: 'Em breve · ESP32', automacao: true },
  { chave: 'sismografo', nome: 'Sismógrafo', tipo: 'Ciência', img: 'sismografo', status: 'Em breve · ESP32', automacao: true },
  { chave: 'rega', nome: 'Rega automática', tipo: 'Plantas', img: 'rega', status: 'Em breve · ESP32', automacao: true },
  { chave: 'horta', nome: 'Horta medicinal', tipo: 'Plantas', img: 'horta', status: 'Em breve' },
  { chave: 'agua', nome: 'Qualidade da água', tipo: 'Casa', img: 'agua', status: 'Em breve · ESP32', automacao: true },
  { chave: 'corredor', nome: 'Luz do corredor', tipo: 'Casa', img: 'corredor', status: 'Em breve · ESP32', automacao: true },
  { chave: 'despertador_sol', nome: 'Despertador nascer do sol', tipo: 'Bem-estar', img: 'despertador_sol', status: 'Em breve · ESP32', automacao: true },
  { chave: 'acustico', nome: 'Isolamento acústico do quarto', tipo: 'Bem-estar', img: 'acustico', status: 'Em breve · ESP32', automacao: true },
  { chave: 'co2', nome: 'CO₂ e qualidade do ar', tipo: 'Bem-estar', img: 'co2', rota: '#/ar', status: 'Em breve · ESP32', automacao: true },
  { chave: 'sono', nome: 'Painel do sono', tipo: 'Bem-estar', img: 'sono', status: 'Em breve · ESP32', automacao: true },
  { chave: 'mofo', nome: 'Mofo e umidade', tipo: 'Casa', img: 'mofo', status: 'Em breve · ESP32', automacao: true },
  { chave: 'sdr', nome: 'Rádio: aviões e satélites', tipo: 'Ciência', img: 'sdr', status: 'Em breve · SDR', automacao: true },
  { chave: 'quantica', nome: 'Óptica quântica', tipo: 'Ciência', img: 'quantica', status: 'Em breve · laser' },
  { chave: 'levitacao', nome: 'Levitação magnética', tipo: 'Ciência', img: 'levitacao', status: 'Em breve · ESP32', automacao: true },
  { chave: 'mapa_temperatura', nome: 'Mapa de temperatura da casa', tipo: 'Ciência', img: 'mapa_temperatura', status: 'Em breve · ESP32', automacao: true },
  { chave: 'kalman', nome: 'Filtro de Kalman', tipo: 'Ciência', img: 'kalman', status: 'Em breve · ESP32', automacao: true },
  { chave: 'faraday', nome: 'Gaiola de Faraday', tipo: 'Ciência', img: 'faraday', status: 'Em breve · ESP32', automacao: true },
  { chave: 'ph', nome: 'Indicador de pH natural', tipo: 'Ciência', img: 'ph', status: 'Em breve' },
  { chave: 'holografia', nome: 'Holografia', tipo: 'Ciência', img: 'holografia', status: 'Em breve · laser' },
  { chave: 'microscopio', nome: 'Microscopia de folhas', tipo: 'Plantas', img: 'microscopio', status: 'Em breve' },
  { chave: 'pilha_planta', nome: 'Pilha de planta', tipo: 'Plantas', img: 'pilha_planta', status: 'Em breve' },
  { chave: 'nfc', nome: 'Etiquetas NFC de tarefas', tipo: 'Casa', img: 'nfc', status: 'Em breve · NFC', automacao: true },
  { chave: 'internet', nome: 'Monitor da internet', tipo: 'Casa', img: 'internet', rota: '#/internet', status: 'Em breve · ESP32', automacao: true },
];
const ROTA_PROJETO = Object.fromEntries(CATALOGO.filter((p) => p.rota).map((p) => [p.rota, p.chave]));
const ESTADOS = { ativo: 'Ativo', implementando: 'Implementando', em_breve: 'Em breve', parado: 'Parado' };

// ---------------------------------------------------------------------
// Supabase e estado
// ---------------------------------------------------------------------
const configurado = !SUPABASE_URL.startsWith('COLE_') && !SUPABASE_KEY.startsWith('COLE_');
const sb = configurado ? createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : null;

const S = {
  sessao: null,
  perfil: null,
  vinculos: [],      // casas em que sou morador
  casaId: null,
  moradores: [],     // moradores da casa atual
  nomes: {},         // user_id -> nome
  destino: '',
  filtro: 'Todos',
  filtroEstado: 'todos',
  projetos: null,    // chave -> { estado, automacao, liberado_membros } (só os que posso ver)
  checks: {},
  novaEnc: null,
  digitando: false,
  editando: false,
  canal: null,
  abaPlanta: 'geral', // 'geral' | 'ciencia' na página das plantas
  prefInicio: null,   // { fixados: [chaves], modo_facil } desta pessoa nesta casa
  temPrefInicio: false, // o banco já tem o SQL 016
  verCompleto: false, // no modo fácil, pediu para ver todos os projetos (só nesta visita)
  verTodos: (() => { try { return localStorage.getItem('ha.inicio.todos') === '1'; } catch { return false; } })(),
  contextoFalhou: false,
  naTelaSemInternet: false,
};

// Lança erro legível se o Supabase recusar.
function ok({ data, error }) {
  if (error) {
    const m = error.message || 'Algo deu errado.';
    toast(ehErroDeRede(error) ? 'Sem internet agora.' : m.includes('row-level security') ? 'Você não tem permissão para isso.' : m);
    throw error;
  }
  return data;
}

const uid = () => S.sessao?.user?.id;
const vinculoAtual = () => S.vinculos.find((v) => v.casa_id === S.casaId);
const ehDono = () => Boolean(uid()) && vinculoAtual()?.casas?.dono_id === uid();
const ehAdmin = () => ehDono() || vinculoAtual()?.papel === 'admin';
const papelTexto = (casa, user, papel) => (casa?.dono_id === user ? 'Dono' : papel === 'admin' ? 'Admin' : 'Membro');
const vePagina = (rota) => !ROTA_PROJETO[rota] || !S.projetos || Boolean(S.projetos[ROTA_PROJETO[rota]]);
const nome = (id) => S.nomes[id] || 'Alguém';

// O que os módulos de tela (plantas.js) usam daqui.
const ctx = {
  el, icone, img3d, sb, S, ok, toast, ir, hora, ehDono, ehAdmin,
  casa: () => vinculoAtual()?.casas || null,
  cabecalho: (...a) => cabecalho(...a), nav: (...a) => nav(...a),
  render: () => render(), atualizarNaoLidos: (forcar) => atualizarNaoLidos(forcar),
  botaoSos: () => botaoSos(), registrarDeslocamento: (t) => registrarDeslocamento(t),
  salvarInicio: (campos, msg) => salvarInicio(campos, msg),
  copiar: async (t) => {
    try { await navigator.clipboard.writeText(t); toast('Copiado.'); }
    catch { toast('Não deu para copiar sozinho: toque e segure no texto para copiar.'); }
  },
};

async function carregarContexto() {
  S.naoLidos = 0;
  naoLidosEm = 0;
  if (!S.sessao) {
    try { navigator.clearAppBadge?.(); } catch { /* nada a limpar */ }
    Object.assign(S, { perfil: null, vinculos: [], casaId: null, moradores: [], nomes: {} });
    return;
  }
  S.perfil = ok(await sb.from('perfis').select('id, nome').eq('id', uid()).maybeSingle());
  // latitude/longitude chegam com o SQL 012; sem ele, carrega o resto normalmente
  let vinculos = await sb.from('moradores')
    .select('casa_id, papel, compartilha_deslocamentos, casas ( id, nome, cidade, dono_id, latitude, longitude )')
    .eq('user_id', uid());
  if (vinculos.error && /latitude|longitude/i.test(vinculos.error.message || '')) {
    vinculos = await sb.from('moradores')
      .select('casa_id, papel, compartilha_deslocamentos, casas ( id, nome, cidade, dono_id )')
      .eq('user_id', uid());
  }
  S.vinculos = ok(vinculos);
  const salvo = localStorage.getItem('ha_casa');
  S.casaId = S.vinculos.some((v) => v.casa_id === salvo) ? salvo : (S.vinculos[0]?.casa_id || null);
  await carregarMoradores();
  await carregarProjetos();
  assinarTempoReal();
  renovarInscricao(ctx);
}

async function carregarMoradores() {
  if (!S.casaId) { S.moradores = []; S.nomes = {}; return; }
  S.moradores = ok(await sb.from('moradores')
    .select('user_id, papel, compartilha_deslocamentos, perfis ( nome )')
    .eq('casa_id', S.casaId));
  S.nomes = Object.fromEntries(S.moradores.map((m) => [m.user_id, m.perfis?.nome || 'Morador']));
}

// Projetos que posso ver nesta casa. O dono registra os cards novos do
// catálogo. Se a tabela ainda não existir (SQL 008 não aplicado), mostra tudo.
const sincronizadas = new Set();
// Configuração que o banco precisa do catálogo das plantas: o limiar de rega
// (para o aviso "Hora de regar") e como chamar a planta no aviso.
const CONFIG_PROJETOS = Object.entries(PLANTAS).map(([chave, p]) => ({
  chave, config: { limiar_rega: p.limiar, nome_aviso: `${p.artigo} ${p.nome.toLowerCase()}` },
}));
async function carregarProjetos() {
  if (!S.casaId) { S.projetos = {}; return; }
  let comConfig = true;
  const ler = () => sb.from('projetos').select(comConfig ? 'chave, estado, automacao, liberado_membros, config' : 'chave, estado, automacao, liberado_membros').eq('casa_id', S.casaId);
  let { data, error } = await ler();
  if (error && /config/i.test(error.message || '')) {   // sem o SQL 013
    comConfig = false;
    ({ data, error } = await ler());
  }
  if (error) { S.projetos = null; return; }
  if (ehDono() && !sincronizadas.has(S.casaId)) {
    sincronizadas.add(S.casaId);
    const tem = new Set(data.map((p) => p.chave));
    const mudou = CATALOGO.some((p) => !tem.has(p.chave) || Boolean(p.automacao) !== data.find((d) => d.chave === p.chave).automacao);
    if (mudou) {
      const { error: e2 } = await sb.rpc('sincronizar_projetos', { p_casa: S.casaId, p_itens: CATALOGO.map((p) => ({ chave: p.chave, automacao: Boolean(p.automacao), estado: p.rota && !p.status ? 'ativo' : 'em_breve' })) });
      if (!e2) ({ data } = await ler());
    }
    const falta = comConfig && CONFIG_PROJETOS.some((c) => {
      const d = data.find((x) => x.chave === c.chave);
      return d && Object.entries(c.config).some(([k, v]) => d.config?.[k] !== v);
    });
    if (falta) sb.rpc('configurar_projetos', { p_casa: S.casaId, p_itens: CONFIG_PROJETOS }).then(() => {}, () => {});
  }
  S.projetos = Object.fromEntries((data || []).map((p) => [p.chave, p]));
  await carregarInicio();
  atualizarContatosSos();
}

// Projetos fixados e modo fácil desta pessoa nesta casa (sem o SQL 016: o Início de antes).
async function carregarInicio() {
  S.prefInicio = null;
  S.temPrefInicio = false;
  S.verCompleto = false;
  if (!S.casaId) return;
  const { data, error } = await sb.from('preferencias_inicio').select('fixados, modo_facil').eq('casa_id', S.casaId).maybeSingle();
  if (error) return;
  S.temPrefInicio = true;
  S.prefInicio = data || { fixados: [], modo_facil: false };
}

async function salvarInicio(campos, mensagem) {
  try {
    ok(await sb.from('preferencias_inicio').upsert({ user_id: uid(), casa_id: S.casaId, ...campos, atualizado_em: new Date().toISOString() }));
    S.prefInicio = { ...(S.prefInicio || { fixados: [], modo_facil: false }), ...campos };
    if ('modo_facil' in campos) S.verCompleto = false;
    if (mensagem) toast(mensagem);
    render();
  } catch (e) { console.error(e); }
}

// Guarda no aparelho para quem ligar ou mandar SMS se o SOS não sair (funciona sem internet).
function atualizarContatosSos() {
  if (!S.casaId || !S.projetos?.fora) return;
  guardarNome(S.perfil?.nome || '');
  sb.rpc('contatos_sos', { p_casa: S.casaId }).then(({ data, error }) => {
    if (!error) guardarContatos(S.casaId, vinculoAtual()?.casas?.nome, data || []);
  }, () => {});
}

async function trocarCasa(id) {
  S.casaId = id;
  localStorage.setItem('ha_casa', id);
  await carregarMoradores();
  await carregarProjetos();
  assinarTempoReal();
  render();
}

// Atualiza a tela quando algo muda no banco (SOS, saídas, quarto...).
let tempoRealTimer;
function assinarTempoReal() {
  if (S.canal) { sb.removeChannel(S.canal); S.canal = null; }
  if (!S.casaId) return;
  const aoMudar = () => {
    clearTimeout(tempoRealTimer);
    tempoRealTimer = setTimeout(() => {
      const r = location.hash || '#/inicio';
      if (['#/inicio', '#/fora', '#/quarto', '#/encomendas', '#/banho'].includes(r) && !S.editando && !S.digitando) render();
    }, 300);
  };
  const filtro = `casa_id=eq.${S.casaId}`;
  S.canal = sb.channel(`casa-${S.casaId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos_sos', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'deslocamentos', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'comodos', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'encomendas', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'banhos', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chuveiros', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'fila_banho', filter: filtro }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'respostas_sos' }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chamadas_ajuda' }, aoMudar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'projetos', filter: filtro }, async () => { await carregarProjetos(); aoMudar(); })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificacoes', filter: `user_id=eq.${uid()}` }, () => {
      atualizarNaoLidos(true);
      if ((location.hash || '') === '#/alertas') render();
    })
    .subscribe();
}

// ---------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------
const raiz = document.getElementById('app');
let renderSeq = 0;

async function render() {
  const seq = ++renderSeq;
  let tela;
  S.naTelaSemInternet = false;
  try {
    if (!configurado) tela = telaConfig();
    else if (!S.sessao) tela = !navigator.onLine && temSessaoGuardada() ? telaSemInternet() : telaLogin();
    else if (!S.vinculos.length) tela = S.contextoFalhou || !navigator.onLine ? telaSemInternet() : telaSemCasa();
    else {
      const rota = location.hash || '#/inicio';
      const telas = {
        '#/inicio': telaInicio, '#/fora': telaFora, '#/quarto': telaQuarto, '#/encomendas': telaEncomendas, '#/banho': telaBanho,
        '#/perfil': telaPerfil, '#/placas': () => telaPlacas(ctx),
        '#/estacao': () => telaEstacao(ctx), '#/guarda-chuva': () => telaGuardaChuva(ctx),
        '#/vigia': () => telaVigia(ctx), '#/internet': () => telaInternet(ctx),
        '#/wifi': () => telaWifi(ctx), '#/ar': () => telaAr(ctx),
        '#/relatorio': () => telaRelatorio(ctx, null), '#/alertas': () => telaAlertas(ctx),
      };
      const planta = rota.match(/^#\/planta\/([a-z0-9_]+)$/);
      if (planta) telas[rota] = () => telaPlanta(ctx, planta[1]);
      const placa = rota.match(/^#\/placa\/([0-9a-f-]{36})$/);
      if (placa) telas[rota] = () => telaAoVivo(ctx, placa[1]);
      const relatorio = rota.match(/^#\/relatorio\/(\d{4}-\d{2}|hoje|7d)$/);
      if (relatorio) telas[rota] = () => telaRelatorio(ctx, relatorio[1]);
      tela = await (vePagina(rota) && telas[rota] || telaInicio)();
    }
  } catch (e) {
    console.error(e);
    tela = ehErroDeRede(e) ? telaSemInternet() : el('div', { class: 'carregando' }, 'Não deu para carregar agora. ',
      el('button', { class: 'link', onclick: () => render() }, 'Tentar de novo'));
  }
  if (seq !== renderSeq) return; // uma tela mais nova já foi pedida
  raiz.replaceChildren(tela);
  atualizarNaoLidos();
}

function nav(ativa) {
  const item = (rota, rotulo, ic, extra = null) => el('button', {
    type: 'button', class: ativa === rota ? 'ativo' : '', 'aria-label': rotulo,
    'aria-current': ativa === rota ? 'page' : null,
    onclick: () => ir(rota),
  }, icone(ic, { tam: 24 }), rotulo, extra);
  return el('nav', { class: 'nav', 'aria-label': 'Navegação principal' },
    item('#/inicio', 'Início', 'casa'),
    item('#/relatorio', 'Relatório', 'relatorio'),
    item('#/alertas', 'Alertas', 'sino', contador()),
    item('#/perfil', 'Perfil', 'perfil'));
}

// Número de avisos não lidos (na aba Alertas, no sininho e no ícone do app).
function contador() {
  const n = S.naoLidos || 0;
  return el('span', { class: 'contador', 'data-contador': 'alertas', hidden: !n, 'aria-label': `${n} não lidos` }, n > 99 ? '99+' : String(n));
}

let naoLidosEm = 0;
async function atualizarNaoLidos(forcar = false) {
  if (!S.sessao || !S.casaId) return;
  if (!forcar && Date.now() - naoLidosEm < 15000) return;
  naoLidosEm = Date.now();
  const { data, error } = await sb.rpc('avisos_nao_lidos', { p_casa: S.casaId });
  if (error) return;  // banco sem o 015: fica sem número
  S.naoLidos = Number(data) || 0;
  document.querySelectorAll('[data-contador="alertas"]').forEach((b) => {
    b.textContent = S.naoLidos > 99 ? '99+' : String(S.naoLidos);
    b.hidden = !S.naoLidos;
    b.setAttribute('aria-label', `${S.naoLidos} não lidos`);
  });
  try {
    if (S.naoLidos && navigator.setAppBadge) await navigator.setAppBadge(S.naoLidos);
    else if (navigator.clearAppBadge) await navigator.clearAppBadge();
    // o service worker parte deste número quando chega um aviso com o app fechado
    await (await caches.open('home-analysis-contador')).put('nao-lidos', new Response(String(S.naoLidos)));
  } catch { /* sem permissão para o número no ícone */ }
}

function cabecalho(titulo, voltar = '#/inicio') {
  return el('header', { class: 'cabecalho' },
    el('button', { type: 'button', class: 'botao-icone claro', 'aria-label': 'Voltar', onclick: () => ir(voltar) }, icone('voltar', { tam: 20 })),
    el('h1', {}, titulo),
    el('span'));
}

// ---------------------------------------------------------------------
// Tela: configuração faltando
// ---------------------------------------------------------------------
function telaConfig() {
  return el('main', { class: 'login' },
    el('h1', { class: 'sora', style: 'font-size:24px' }, 'Falta configurar'),
    el('p', { class: 'texto-suave' }, 'Preencha a Project URL e a chave pública do Supabase no arquivo app/config.js.'));
}

// ---------------------------------------------------------------------
// Tela: login com e-mail e senha (sem envio de e-mail)
// ---------------------------------------------------------------------
function telaLogin() {
  let modo = 'entrar'; // 'entrar' | 'criar'
  const caixa = el('div', { style: 'display:flex;flex-direction:column;gap:16px' });

  function montar() {
    const criar = modo === 'criar';
    const email = el('input', { class: 'input', type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: 'seu@email.com', required: true });
    const senha = el('input', { class: 'input', type: 'password', autocomplete: criar ? 'new-password' : 'current-password', minlength: '6', placeholder: criar ? 'Mínimo de 6 caracteres' : 'Sua senha', required: true });
    const nomeIn = criar ? el('input', { class: 'input', type: 'text', autocomplete: 'given-name', placeholder: 'Ex.: Cristiano', required: true }) : null;
    const botao = el('button', { class: 'botao', type: 'submit' }, criar ? 'Criar conta' : 'Entrar');

    const abas = el('div', { role: 'tablist', style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:14px;background:#EDE5DB' },
      ['entrar', 'criar'].map((m) => el('button', {
        type: 'button', role: 'tab', 'aria-selected': String(modo === m),
        style: `min-height:44px;border:none;border-radius:11px;font-size:14px;font-weight:600;background:${modo === m ? 'var(--destaque)' : 'transparent'};color:${modo === m ? '#fff' : 'var(--texto)'}`,
        onclick: () => { modo = m; montar(); },
      }, m === 'entrar' ? 'Entrar' : 'Criar conta')));

    const form = el('form', { style: 'display:flex;flex-direction:column;gap:14px', onsubmit: async (ev) => {
      ev.preventDefault();
      botao.disabled = true;
      try {
        const e = email.value.trim().toLowerCase();
        if (criar) {
          const r = ok(await sb.auth.signUp({ email: e, password: senha.value, options: { data: { nome: nomeIn.value.trim() } } }));
          if (!r.session) toast('Conta criada, mas o Supabase ainda pede confirmação por e-mail. Desligue "Confirm email" nas configurações.');
        } else {
          ok(await sb.auth.signInWithPassword({ email: e, password: senha.value }));
        }
      } catch { botao.disabled = false; }
    } },
      el('label', { class: 'campo' }, el('span', {}, 'E-mail'), email),
      criar ? el('label', { class: 'campo' }, el('span', {}, 'Seu nome'), nomeIn) : null,
      el('label', { class: 'campo' }, el('span', {}, 'Senha'), senha),
      botao,
      criar ? null : el('p', { class: 'mini', style: 'margin:0;text-align:center' }, 'Esqueceu a senha? Peça para um admin da casa redefinir.'));

    caixa.replaceChildren(abas, form);
  }

  montar();
  return el('main', { class: 'login' },
    el('div', { class: 'marca' },
      el('img', { src: 'icons/icon-192.png', alt: '' }),
      el('div', {}, el('h1', { style: 'font-size:24px' }, 'Home Analysis'), el('div', { class: 'texto-suave' }, 'A casa num lugar só'))),
    caixa);
}

// ---------------------------------------------------------------------
// Tela: ainda sem casa
// ---------------------------------------------------------------------
function telaSemCasa() {
  const nomeCasa = el('input', { class: 'input', placeholder: 'Ex.: São Bernardo', required: true });
  const cidade = el('input', { class: 'input', placeholder: 'Ex.: São Bernardo do Campo' });
  const botao = el('button', { class: 'botao', type: 'submit' }, 'Criar casa');
  return el('main', { class: 'login' },
    el('h1', { style: 'font-size:24px' }, `Olá, ${S.perfil?.nome || ''}!`),
    el('div', { class: 'card' },
      el('h2', { style: 'font-size:16px' }, 'Vai entrar numa casa que já existe?'),
      el('p', { class: 'texto-suave', style: 'margin:0' }, 'Peça para um admin da casa te adicionar com este e-mail:'),
      el('b', {}, S.sessao.user.email),
      el('button', { class: 'botao contorno', type: 'button', onclick: async () => { await carregarContexto(); render(); } }, 'Já me adicionaram, atualizar')),
    el('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      botao.disabled = true;
      try {
        const id = ok(await sb.rpc('criar_casa', { p_nome: nomeCasa.value.trim(), p_cidade: cidade.value.trim() || null }));
        localStorage.setItem('ha_casa', id);
        await carregarContexto();
        ir('#/inicio');
      } catch { botao.disabled = false; }
    } },
      el('h2', { style: 'font-size:16px' }, 'Ou crie uma casa nova (você vira admin)'),
      el('label', { class: 'campo' }, el('span', {}, 'Nome da casa'), nomeCasa),
      el('label', { class: 'campo' }, el('span', {}, 'Cidade'), cidade),
      botao),
    el('button', { class: 'link', type: 'button', onclick: () => sb.auth.signOut() }, 'Sair'));
}

// ---------------------------------------------------------------------
// Tela: Início
// ---------------------------------------------------------------------
async function telaInicio() {
  const [sosAbertos, chamadasAbertas, comodos, encPendentes, banhoAtual, plantas] = await Promise.all([
    sb.from('pedidos_sos').select('id, user_id, criado_em').eq('casa_id', S.casaId).is('resolvido_em', null).then(ok),
    sb.from('chamadas_ajuda').select('id, user_id, criado_em, comodos!inner ( casa_id, nome )')
      .eq('comodos.casa_id', S.casaId).is('atendida_em', null).then(ok),
    sb.from('comodos').select('id, nome, nao_incomodar').eq('casa_id', S.casaId).order('criado_em').then(ok),
    sb.from('encomendas').select('id, previsao_inicio, previsao_fim').eq('casa_id', S.casaId).is('recebida_em', null).then(ok),
    sb.from('banhos').select('id, ligado_por, ligado_em, chuveiros ( nome )').eq('casa_id', S.casaId).is('desligado_em', null).maybeSingle().then(ok),
    sb.rpc('resumo_plantas', { p_casa: S.casaId }).then((r) => (r.error ? {} : r.data || {})),  // sem o SQL 011, sem selo
  ]);
  const encHoje = encPendentes.filter((e) => statusEncomenda(e).chave === 'hoje').length;
  const pendente = cartaoSosPendente(sosAbertos);

  const seletor = el('select', { class: 'seletor-casa', 'aria-label': 'Casa', onchange: (e) => trocarCasa(e.target.value) },
    S.vinculos.map((v) => el('option', { value: v.casa_id, selected: v.casa_id === S.casaId }, v.casas?.nome || 'Casa')));

  let status;
  if (sosAbertos.length) {
    const s = sosAbertos[0];
    status = el('button', { type: 'button', class: 'card-status alerta', style: 'border:none;text-align:left', onclick: () => ir('#/fora') },
      el('span', { class: 'etiqueta vermelha' }, 'SOS'),
      el('span', { class: 'titulo-status' }, `${nome(s.user_id)} pediu ajuda`),
      el('span', { class: 'texto-suave' }, `Às ${hora(s.criado_em)}. Toque para ver.`));
  } else if (chamadasAbertas.length) {
    const c = chamadasAbertas[0];
    status = el('button', { type: 'button', class: 'card-status alerta', style: 'border:none;text-align:left', onclick: () => ir('#/quarto') },
      el('span', { class: 'etiqueta vermelha' }, 'Ajuda'),
      el('span', { class: 'titulo-status' }, `${nome(c.user_id)} chamou ajuda`),
      el('span', { class: 'texto-suave' }, `${c.comodos?.nome || 'Quarto'} · ${hora(c.criado_em)}`));
  } else {
    const quarto = comodos[0];
    status = el('section', { class: 'card-status', style: 'flex-direction:row;align-items:center;gap:10px' },
      el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:8px;min-width:0' },
        el('span', { class: 'etiqueta verde' }, 'Agora'),
        el('span', { class: 'titulo-status' }, 'Tudo tranquilo em casa'),
        el('span', { class: 'texto-suave' },
          [quarto?.nao_incomodar ? `Nenhum pedido de ajuda · ${quarto.nome}: não incomodar` : 'Nenhum pedido de ajuda aberto',
            encHoje ? ` · ${encHoje === 1 ? '1 encomenda pode chegar hoje' : `${encHoje} encomendas podem chegar hoje`}` : '',
            banhoAtual ? ` · Chuveiro ${banhoAtual.chuveiros?.nome || ''} em uso` : ''].join(''))),
      el('img', { src: 'img/casa.webp', alt: '', width: '480', height: '480', style: 'width:118px;height:118px;flex-shrink:0;margin:-8px -6px -8px 0' }));
  }

  const textoAtivo = {
    quarto: null,
    encomendas: encPendentes.length ? `${encPendentes.length} a receber` : 'Ativo',
    banho: banhoAtual ? 'Em uso' : 'Livre',
  };
  const projetos = CATALOGO
    .filter((p) => !S.projetos || S.projetos[p.chave])
    .map((p) => {
      const estado = S.projetos ? S.projetos[p.chave].estado : (p.rota ? 'ativo' : 'em_breve');
      const solo = plantas[p.chave];
      const status = solo ? `Solo ${fmt(Math.max(0, Math.min(100, solo.valor)), 0)}%`
        : estado === 'ativo' ? (textoAtivo[p.chave] || 'Ativo')
          : estado === 'em_breve' ? (p.status || 'Em breve') : ESTADOS[estado];
      return { ...p, nome: p.chave === 'quarto' ? (comodos[0]?.nome || p.nome) : p.nome, estado, status, origem: solo?.origem };
    });
  // fixados em cima; os outros ficam guardados embaixo
  const fixados = new Set(S.prefInicio?.fixados || []);
  const meus = projetos.filter((p) => fixados.has(p.chave));
  const outros = meus.length ? projetos.filter((p) => !fixados.has(p.chave)) : projetos;
  const tipos = ['Todos', 'Segurança', 'Bem-estar', 'Casa', 'Plantas', 'Ciência'];
  const estados = [['todos', 'Todos'], ['ativo', 'Ativos'], ['implementando', 'Implementando'], ['em_breve', 'Em breve'], ['parado', 'Parados']]
    .filter(([v]) => v === 'todos' || outros.some((p) => p.estado === v) || S.filtroEstado === v);
  const visiveis = outros.filter((p) => (S.filtro === 'Todos' || p.tipo === S.filtro)
    && (S.filtroEstado === 'todos' || p.estado === S.filtroEstado));
  const contagem = (e) => outros.filter((p) => p.estado === e).length;
  const topo = el('section', { class: 'topo-escuro' },
    el('div', { class: 'topo-linha' },
      el('div', { style: 'display:flex;flex-direction:column;gap:2px' }, el('span', { class: 'rotulo-claro' }, 'Casa'), seletor),
      el('button', { type: 'button', class: 'botao-icone', 'aria-label': 'Alertas', onclick: () => ir('#/alertas') }, icone('sino', { tam: 20 }), contador())));

  // modo fácil: só os botões grandes
  if (S.prefInicio?.modo_facil && !S.verCompleto) {
    return el('div', { class: 'tela' }, topo, status, pendente,
      el('div', { class: 'conteudo facil' }, ...blocoFacil(ctx, { comodo: comodos[0], encPendentes, banhoAtual })),
      nav('#/inicio'));
  }

  const verTodos = !meus.length || (S.verTodos && outros.length > 0);
  const botaoFixar = (rotulo) => (S.temPrefInicio
    ? el('button', { type: 'button', class: 'link', style: 'min-height:32px', onclick: () => janelaFixar(projetos) }, rotulo) : null);
  const contagemTexto = [`${contagem('ativo')} ativos`, contagem('implementando') ? `${contagem('implementando')} implementando` : null, contagem('em_breve') ? `${contagem('em_breve')} em breve` : null, contagem('parado') ? `${contagem('parado')} parado${contagem('parado') > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ');

  return el('div', { class: 'tela' },
    topo,
    status,
    pendente,
    S.prefInicio?.modo_facil ? el('button', { type: 'button', class: 'link', style: 'margin:12px 20px 0;align-self:flex-start', onclick: () => { S.verCompleto = false; render(); } }, '← Voltar ao modo fácil') : null,
    meus.length ? [
      el('div', { class: 'secao-titulo', style: 'padding:20px 20px 12px' }, el('h2', {}, 'Fixados'), botaoFixar('Editar')),
      el('div', { class: 'grade-projetos' }, meus.map(cartaoProjeto)),
      outros.length ? el('button', { type: 'button', class: 'botao-todos', 'aria-expanded': String(verTodos), onclick: () => {
        S.verTodos = !S.verTodos;
        try { localStorage.setItem('ha.inicio.todos', S.verTodos ? '1' : '0'); } catch { /* sem armazenamento */ }
        render();
      } }, el('span', {}, verTodos ? 'Esconder os outros projetos' : `Ver os outros projetos (${outros.length})`), icone('seta', { tam: 18 })) : null,
    ] : null,
    verTodos ? [
    el('div', { class: 'filtros' },
      el('label', { class: 'filtro' },
        el('span', { class: 'oculto' }, 'Tipo de projeto'),
        el('select', { onchange: (e) => { S.filtro = e.target.value; render(); } },
          tipos.map((f) => el('option', { value: f, selected: S.filtro === f }, f === 'Todos' ? 'Todos os tipos' : f)))),
      el('label', { class: 'filtro' },
        el('span', { class: 'oculto' }, 'Status do projeto'),
        el('select', { onchange: (e) => { S.filtroEstado = e.target.value; render(); } },
          estados.map(([v, r]) => el('option', { value: v, selected: S.filtroEstado === v }, v === 'todos' ? 'Todos os status' : r))))),
    el('div', { class: 'secao-titulo', style: 'padding:20px 20px 12px;gap:10px' },
      el('div', { style: 'display:flex;flex-direction:column;gap:2px' },
        el('h2', {}, meus.length ? 'Outros projetos' : 'Projetos'),
        meus.length ? null : botaoFixar('Fixar os que você usa')),
      el('span', { class: 'mini', style: 'text-align:right;max-width:58%' }, contagemTexto)),
    el('div', { class: 'grade-projetos' },
      visiveis.length ? null : el('p', { class: 'texto-suave', style: 'grid-column:1/-1;margin:0' }, 'Nenhum projeto com esses filtros.'),
      visiveis.map(cartaoProjeto)),
    ] : null,
    nav('#/inicio'));
}

function cartaoProjeto(p) {
  // o dono abre qualquer card com tela, até "em breve" (para ver em construção)
  const ativo = Boolean(p.rota) && (p.estado === 'ativo' || p.estado === 'implementando' || ehDono());
  const filhos = [
    el('div', { class: 'imagem' },
      el('img', { src: `img/${p.img}.webp`, alt: '', loading: 'lazy', width: '480', height: '480', style: 'width:100%;height:100%;object-fit:contain' }),
      p.origem ? el('span', { class: 'selo-card' }, chipOrigem(p.origem)) : null),
    el('span', { class: 'nome' }, p.nome),
    el('span', { class: 'tipo' }, p.tipo),
    el('div', { class: 'rodape' },
      el('span', { class: `pilula${ativo ? '' : ' desligada'}` },
        el('span', {}, p.status),
        ativo ? icone('seta', { cor: '#fff', tam: 18 }) : null)),
  ];
  return ativo
    ? el('button', { type: 'button', class: 'card-projeto', onclick: () => { if (PLANTAS[p.chave]) S.abaPlanta = 'geral'; ir(p.rota); } }, filhos)
    : el('div', { class: 'card-projeto desligado' }, filhos);
}

// O celular da pessoa, para os outros da casa ligarem ou mandarem SMS quando o SOS não sair.
function cartaoTelefone(atual) {
  const entrada = el('input', { class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: '20',
    placeholder: '(11) 91234-5678', value: atual ? formatarTelefone(atual) : '' });
  return el('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    const n = normalizarTelefone(entrada.value);
    if (!n) { toast('Confira o número: DDD e celular, como (11) 91234-5678.'); return; }
    try {
      ok(await sb.from('telefones').upsert({ user_id: uid(), telefone: n, atualizado_em: new Date().toISOString() }));
      toast('Celular salvo.');
      render();
    } catch (err) { console.error(err); }
  } },
    el('h2', { style: 'font-size:17px' }, 'Seu celular para o SOS sem internet'),
    el('span', { class: 'mini' }, 'Se alguém da casa pedir SOS sem internet, o app oferece ligar ou mandar SMS para você. Seu número aparece só para quem mora com você e vê o Fora de casa, e fica guardado no celular dessas pessoas.'),
    el('label', { class: 'campo' }, el('span', {}, 'Celular com DDD'), entrada),
    el('div', { class: atual ? 'duas-colunas' : '' },
      el('button', { class: 'botao contorno', type: 'submit' }, atual ? 'Salvar' : 'Cadastrar'),
      atual ? el('button', { type: 'button', class: 'botao contorno perigo', onclick: async () => {
        try {
          ok(await sb.from('telefones').delete().eq('user_id', uid()));
          toast('Número tirado. Sai dos outros celulares quando eles abrirem o app.');
          render();
        } catch (err) { console.error(err); }
      } }, 'Tirar') : null));
}

// Escolher os projetos fixados no Início (entre os que a pessoa vê).
function janelaFixar(projetos) {
  const marcados = new Set(S.prefInicio?.fixados || []);
  const grupos = ['Segurança', 'Bem-estar', 'Casa', 'Plantas', 'Ciência']
    .map((t) => [t, projetos.filter((p) => p.tipo === t)]).filter(([, l]) => l.length);
  const fechar = () => fundo.remove();
  const fundo = el('div', { class: 'janela-fundo', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Fixar projetos no Início',
    onclick: (e) => { if (e.target === fundo) fechar(); } },
    el('div', { class: 'janela' },
      el('h2', { style: 'font-size:18px' }, 'Fixar no Início'),
      el('span', { class: 'mini' }, 'Os fixados ficam em cima; os outros ficam guardados embaixo, em "Outros projetos". Vale só para você, nesta casa.'),
      grupos.map(([t, lista]) => [
        el('h3', { class: 'subtitulo' }, t),
        el('div', { class: 'lista escolhas' }, lista.map((p) => el('label', { class: 'linha-escolha' },
          el('input', { type: 'checkbox', checked: marcados.has(p.chave), onchange: (e) => {
            if (e.target.checked) marcados.add(p.chave); else marcados.delete(p.chave);
          } }),
          el('span', {}, p.nome)))),
      ]),
      el('div', { class: 'botoes-janela' },
        el('button', { type: 'button', class: 'botao contorno', onclick: fechar }, 'Cancelar'),
        el('button', { type: 'button', class: 'botao', onclick: () => {
          fechar();
          salvarInicio({ fixados: projetos.filter((p) => marcados.has(p.chave)).map((p) => p.chave) },
            marcados.size ? 'Início atualizado.' : 'Nada fixado: o Início volta a mostrar tudo.');
        } }, 'Salvar'))));
  document.body.append(fundo);
}

// Pedido de SOS que não saiu por falta de internet: pergunta se ainda precisa.
function cartaoSosPendente(sosAbertos) {
  const p = lerPendente();
  if (!p || (p.casa && p.casa !== S.casaId)) return null;
  if (sosAbertos.some((s) => s.user_id === uid())) { limparPendente(); return null; }  // acabou saindo
  return el('section', { class: 'card pendente-sos', role: 'alert' },
    el('strong', {}, `Você tentou pedir ajuda às ${hora(new Date(p.quando).toISOString())}, sem internet.`),
    el('span', { class: 'texto-suave' }, 'A internet voltou. Ainda precisa de ajuda?'),
    el('div', { class: 'duas-colunas' },
      el('button', { type: 'button', class: 'botao vermelho', onclick: () => dispararSos().catch(() => {}) }, 'Registrar o SOS'),
      el('button', { type: 'button', class: 'botao contorno', onclick: () => { limparPendente(); render(); } }, 'Já estou bem')));
}

// ---------------------------------------------------------------------
// Tela: Fora de casa
// ---------------------------------------------------------------------
const ROTULOS = {
  saiu: (d) => (d ? `Saí de casa · indo para: ${d}` : 'Saí de casa'),
  a_caminho: (d) => (d ? `Estou a caminho · ${d}` : 'Estou a caminho'),
  chegou_destino: (d) => (d ? `Cheguei bem no destino: ${d}` : 'Cheguei bem no destino'),
  chegou_casa: () => 'Cheguei em casa',
};
const CORES = { saiu: '#D9A21B', a_caminho: '#C2532B', chegou_destino: '#2F7D52', chegou_casa: '#5B3E96', sos: '#D7263D', sos_ok: '#3B7DD8' };

function posicaoAtual() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(p.coords),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  });
}

const comPrazo = (promessa, ms) => Promise.race([promessa,
  new Promise((_, falha) => { setTimeout(() => falha(new Error('tempo esgotado')), ms); })]);

// Abre a ligação e o SMS para quem receberia o SOS, e lembra de perguntar
// quando a internet voltar.
function abrirSemInternet(posicao, motivo) {
  const casaId = S.casaId || localStorage.getItem('ha_casa');
  guardarPendente({ casa: casaId, quando: Date.now() });
  return janelaSemInternet(ctx, { casaId, posicao, motivo });
}

async function dispararSos() {
  navigator.vibrate?.(200);
  const posicao = posicaoAtual();
  if (!navigator.onLine || !S.sessao || !S.casaId) { abrirSemInternet(posicao, 'offline'); return; }
  toast('Enviando SOS…');
  const c = await posicao;
  const envio = Promise.resolve(sb.from('pedidos_sos').insert({
    casa_id: S.casaId,
    latitude: c ? c.latitude : null,
    longitude: c ? c.longitude : null,
    precisao_m: c ? Math.round(c.accuracy) : null,
  }));
  try {
    const r = await comPrazo(envio, 12000);
    if (r.error) throw r.error;
  } catch (e) {
    console.error(e);
    const janela = abrirSemInternet(Promise.resolve(c), ehErroDeRede(e) ? 'offline' : 'falhou');
    // se o envio terminar depois do prazo e der certo, avisa
    envio.then((r) => { if (!r.error) { limparPendente(); janela.saiu(); toast('O SOS saiu pelo app.'); } }, () => {});
    return;
  }
  limparPendente();
  toast(c ? 'SOS enviado com sua localização.' : 'SOS enviado (sem localização: permissão negada ou indisponível).');
  render();
}

const temSessaoGuardada = () => {
  try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch { return false; }
};

// Sem internet: o SOS continua (ligação e SMS) e os números de emergência.
function telaSemInternet() {
  S.naTelaSemInternet = true;
  const podeSos = Boolean(S.projetos?.fora) || temContatosGuardados();
  return el('div', { class: 'tela sem-nav' },
    el('header', { class: 'cabecalho' }, el('span'), el('h1', {}, 'Sem internet'), el('span')),
    el('div', { class: 'conteudo' },
      el('p', { class: 'texto-suave', style: 'margin:0' }, 'Sem internet o app não mostra a casa. Quando ela voltar, esta tela se atualiza sozinha.'),
      podeSos ? el('section', { class: 'card-sos' },
        botaoSos(),
        el('span', { class: 'sora', style: 'font-size:15px;font-weight:600;margin-top:6px' }, 'Segure 3 s para pedir ajuda'),
        el('span', { style: 'font-size:12px;color:var(--suave-claro);text-align:center;max-width:280px;line-height:1.45' },
          'Sem internet, abre a ligação e o SMS para quem mora com você.')) : null,
      el('section', { class: 'card' },
        el('h2', { style: 'font-size:17px' }, 'Emergência'),
        el('div', { class: 'emergencias' }, EMERGENCIAS.map(([n, quem]) => el('a', { class: 'botao-emergencia', href: `tel:${n}` },
          el('strong', {}, n), el('span', {}, quem))))),
      el('button', { type: 'button', class: 'botao contorno', onclick: () => voltouInternet() }, 'Tentar de novo')));
}

async function voltouInternet() {
  if (S.naTelaSemInternet || S.contextoFalhou || !S.sessao) {
    try {
      if (!S.sessao) S.sessao = (await sb.auth.getSession()).data.session;
      await carregarContexto();
      S.contextoFalhou = false;
    } catch (e) { console.error(e); }
    render();
  } else if (lerPendente() && ['', '#/inicio'].includes(location.hash)) {
    render();
  }
}

function botaoSos() {
  const NS = 'http://www.w3.org/2000/svg';
  const anel = document.createElementNS(NS, 'svg');
  anel.setAttribute('class', 'anel');
  anel.setAttribute('viewBox', '0 0 184 184');
  anel.setAttribute('aria-hidden', 'true');
  const circ = document.createElementNS(NS, 'circle');
  circ.setAttribute('cx', '92'); circ.setAttribute('cy', '92'); circ.setAttribute('r', '85');
  anel.append(circ);

  let timer = null;
  const b = el('button', { type: 'button', class: 'botao-sos', 'aria-label': 'SOS: segure por 3 segundos para pedir ajuda e enviar sua localização atual' }, anel);
  const parar = () => { clearTimeout(timer); timer = null; b.classList.remove('segurando'); };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    b.classList.add('segurando');
    timer = setTimeout(() => { parar(); dispararSos().catch(() => {}); }, 3000);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, parar));
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  // Teclado: segurar Enter/Espaço por 3 s
  b.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !timer) {
      e.preventDefault();
      b.classList.add('segurando');
      timer = setTimeout(() => { parar(); dispararSos().catch(() => {}); }, 3000);
    }
  });
  b.addEventListener('keyup', parar);
  return b;
}

async function registrarDeslocamento(tipo) {
  const destino = tipo === 'chegou_casa' ? null : (S.destino.trim() || null);
  ok(await sb.from('deslocamentos').insert({ casa_id: S.casaId, tipo, destino }));
  if (tipo === 'chegou_casa') S.destino = '';
  toast('Registrado.');
  render();
}

async function telaFora() {
  const hoje = inicioDoDia();
  const [abertos, sosHoje, desloc] = await Promise.all([
    sb.from('pedidos_sos').select('id, user_id, criado_em, latitude, longitude, precisao_m, respostas_sos ( user_id )')
      .eq('casa_id', S.casaId).is('resolvido_em', null).order('criado_em', { ascending: false }).then(ok),
    sb.from('pedidos_sos').select('id, user_id, criado_em, resolvido_em, resolvido_por')
      .eq('casa_id', S.casaId).gte('criado_em', hoje).then(ok),
    sb.from('deslocamentos').select('id, user_id, tipo, destino, criado_em')
      .eq('casa_id', S.casaId).gte('criado_em', hoje).order('criado_em', { ascending: false }).limit(60).then(ok),
  ]);

  const alertas = abertos.map((s) => {
    const indo = (s.respostas_sos || []).map((r) => nome(r.user_id));
    const jaVou = (s.respostas_sos || []).some((r) => r.user_id === uid());
    return el('section', { class: 'alerta-sos', role: 'alert' },
      el('span', { class: 'topo' }, `PEDIDO DE AJUDA ABERTO · ${hora(s.criado_em)}`),
      el('span', { class: 'sora', style: 'font-size:17px;font-weight:700' }, `${nome(s.user_id)} pediu ajuda`),
      s.latitude != null
        ? el('a', { class: 'link', href: `https://maps.apple.com/?ll=${s.latitude},${s.longitude}&q=SOS`, target: '_blank', rel: 'noopener', style: 'text-align:left;display:flex;align-items:center' },
          `Ver localização no mapa${s.precisao_m ? ` (±${s.precisao_m} m)` : ''}`)
        : el('span', { class: 'texto-suave' }, 'Localização não enviada.'),
      indo.length ? el('span', { class: 'texto-suave' }, `Indo: ${indo.join(', ')}`) : null,
      el('div', { class: 'duas-colunas', style: 'margin-top:4px' },
        el('button', { type: 'button', class: 'botao vermelho', disabled: jaVou, onclick: async () => { ok(await sb.rpc('responder_sos', { p_sos: s.id })); render(); } }, jaVou ? 'Indo ✓' : 'Estou indo'),
        el('button', { type: 'button', class: 'botao contorno', onclick: async () => { ok(await sb.rpc('resolver_sos', { p_sos: s.id })); toast('Marcado como resolvido.'); render(); } }, 'Resolvido')));
  });

  const eventos = [
    ...desloc.map((d) => ({ quando: d.criado_em, quem: d.user_id, texto: ROTULOS[d.tipo](d.destino), cor: CORES[d.tipo] })),
    ...sosHoje.map((s) => ({ quando: s.criado_em, quem: s.user_id, texto: s.resolvido_em ? `Pediu ajuda (SOS) · resolvido às ${hora(s.resolvido_em)}` : 'Pediu ajuda (SOS)', cor: s.resolvido_em ? CORES.sos_ok : CORES.sos })),
  ].sort((a, b) => b.quando.localeCompare(a.quando));

  const compartilho = vinculoAtual()?.compartilha_deslocamentos;
  const destino = el('input', { class: 'input', type: 'text', maxlength: '80', placeholder: 'Ex.: trabalho, casa da mãe', value: S.destino, oninput: (e) => { S.destino = e.target.value; } });

  const acao = (tipo, rotulo, imagem) => el('button', { type: 'button', class: 'acao', onclick: () => registrarDeslocamento(tipo).catch(() => {}) },
    img3d(imagem, 46), rotulo);

  return el('div', { class: 'tela sem-nav' },
    cabecalho('Fora de casa'),
    el('div', { class: 'conteudo' },
      alertas,
      el('section', { class: 'card-sos' },
        botaoSos(),
        el('span', { class: 'sora', style: 'font-size:15px;font-weight:600;margin-top:6px' }, 'Segure 3 s para pedir ajuda'),
        el('span', { style: 'font-size:12px;color:var(--suave-claro);text-align:center;max-width:280px;line-height:1.45' },
          `Envia sua localização atual uma única vez para os moradores. Ela é apagada ${DIAS_LIMPEZA_SOS} dias depois de resolvido. Sem internet, abre ligação e SMS. Não substitui o 190.`),
        el('a', { href: 'tel:190', style: 'min-height:40px;display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--destaque-claro);text-decoration:none' },
          icone('telefone', { cor: '#F2A27E', tam: 16 }), 'Ligar 190')),
      el('label', { class: 'campo' },
        el('span', {}, 'Para onde você vai? ', el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, '(opcional)')),
        destino),
      el('div', { class: 'acoes-3' },
        acao('saiu', 'Saí', 'icone_sai'),
        acao('a_caminho', 'A caminho', 'icone_caminho'),
        acao('chegou_destino', 'Cheguei no destino', 'icone_cheguei'),
        acao('chegou_casa', 'Cheguei em casa', 'icone_casa')),
      compartilho ? null : el('div', { class: 'card tracejado' },
        el('span', { class: 'texto-suave' }, 'Suas saídas e chegadas estão visíveis só para você.'),
        el('button', { type: 'button', class: 'link', style: 'text-align:left', onclick: async () => {
          ok(await sb.rpc('definir_compartilhamento', { p_casa: S.casaId, p_ligado: true }));
          vinculoAtual().compartilha_deslocamentos = true;
          toast('Agora a casa vê suas saídas e chegadas.');
          render();
        } }, 'Compartilhar com a casa')),
      el('section', { style: 'display:flex;flex-direction:column;gap:10px' },
        el('div', { class: 'secao-titulo' }, el('h2', {}, 'Registros'), el('span', { class: 'mini' }, 'Hoje')),
        eventos.length
          ? eventos.map((ev) => el('div', { class: 'registro' },
            el('span', { class: 'ponto', style: `background:${ev.cor}`, 'aria-hidden': 'true' }),
            el('div', { class: 'meio' }, el('span', { class: 'quem' }, nome(ev.quem)), el('span', { class: 'texto-suave' }, ev.texto)),
            el('span', { class: 'hora' }, hora(ev.quando))))
          : el('p', { class: 'texto-suave', style: 'margin:0' }, 'Nenhum registro hoje.'))));
}

// ---------------------------------------------------------------------
// Tela: Quarto
// ---------------------------------------------------------------------
const REGRAS_DO_QUADRO = [
  { tipo: 'confirmar', texto: 'Estou de banho tomado' },
  { tipo: 'confirmar', texto: 'Minhas roupas estão limpas' },
  { tipo: 'confirmar', texto: 'Meus sapatos estão do lado de fora' },
  { tipo: 'confirmar', texto: 'Os objetos que trouxe de fora foram esterilizados' },
  { tipo: 'confirmar', texto: 'Estou sem sintomas de qualquer origem' },
  { tipo: 'obrigatorio', texto: 'Notebook, fones, celulares e chaves devem ser esterilizados antes de entrar.' },
  { tipo: 'aviso', texto: 'Roupa de cama, mesa e banho vai no cesto do lado de fora.' },
];

async function criarQuartoPadrao() {
  const comodo = ok(await sb.from('comodos').insert({ casa_id: S.casaId, nome: 'Quarto da Evelyn' }).select('id').single());
  ok(await sb.from('regras_comodo').insert(REGRAS_DO_QUADRO.map((r, i) => ({ ...r, ordem: i, comodo_id: comodo.id }))));
  toast('Quarto criado com as regras do quadro.');
  render();
}

async function telaQuarto() {
  const comodos = ok(await sb.from('comodos').select('*').eq('casa_id', S.casaId).order('criado_em'));
  const admin = ehAdmin();

  if (!comodos.length) {
    return el('div', { class: 'tela sem-nav' },
      cabecalho('Quarto'),
      el('div', { class: 'conteudo' },
        el('div', { class: 'card' },
          el('h2', { style: 'font-size:17px' }, 'Nenhum cômodo cadastrado nesta casa'),
          admin
            ? [el('p', { class: 'texto-suave', style: 'margin:0' }, 'Crie o Quarto da Evelyn já com as regras do quadro da porta. Depois dá para editar tudo.'),
              el('button', { type: 'button', class: 'botao', onclick: () => criarQuartoPadrao().catch(() => {}) }, 'Criar Quarto da Evelyn')]
            : el('p', { class: 'texto-suave', style: 'margin:0' }, 'Um admin da casa precisa criar o quarto.'))));
  }

  const q = comodos[0];
  const [regras, chamadas] = await Promise.all([
    sb.from('regras_comodo').select('*').eq('comodo_id', q.id).order('tipo').order('ordem').then(ok),
    sb.from('chamadas_ajuda').select('id, user_id, criado_em').eq('comodo_id', q.id).is('atendida_em', null).order('criado_em', { ascending: false }).then(ok),
  ]);
  const doTipo = (t) => regras.filter((r) => r.tipo === t);
  const confirmar = doTipo('confirmar');
  const todas = confirmar.length > 0 && confirmar.every((r) => S.checks[r.id]);

  const statusTexto = q.nao_incomodar
    ? `Ativado${q.status_atualizado_por ? ` por ${nome(q.status_atualizado_por)}` : ''}${q.status_atualizado_em ? ` às ${hora(q.status_atualizado_em)}` : ''}. Todos na casa veem.`
    : 'Desligado. Pode bater na porta.';

  const interruptor = el('button', {
    type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(q.nao_incomodar), 'aria-label': 'Não incomodar',
    disabled: !admin,
    onclick: async () => { ok(await sb.from('comodos').update({ nao_incomodar: !q.nao_incomodar }).eq('id', q.id)); render(); },
  });

  async function salvarTexto(r, texto) {
    if (!texto.trim() || texto === r.texto) return;
    ok(await sb.from('regras_comodo').update({ texto: texto.trim() }).eq('id', r.id));
    r.texto = texto.trim();
    toast('Regra salva.');
  }
  const linhaEdicao = (r) => el('div', { class: 'linha-edicao' },
    el('input', { class: 'input', value: r.texto, maxlength: '200', 'aria-label': 'Texto da regra', onchange: (e) => salvarTexto(r, e.target.value).catch(() => {}) }),
    el('button', { type: 'button', class: 'botao-icone claro', 'aria-label': 'Apagar regra', style: 'background:var(--fundo)', onclick: async () => {
      ok(await sb.from('regras_comodo').delete().eq('id', r.id)); render();
    } }, icone('lixeira', { tam: 18, cor: '#B81F33' })));
  const adicionar = (tipo) => el('button', { type: 'button', class: 'link', style: 'text-align:left;display:flex;align-items:center;gap:6px', onclick: async () => {
    const ordem = Math.max(-1, ...doTipo(tipo).map((r) => r.ordem)) + 1;
    ok(await sb.from('regras_comodo').insert({ comodo_id: q.id, tipo, ordem, texto: 'Nova regra' }));
    render();
  } }, icone('mais', { tam: 16 }), 'Adicionar item');

  const blocoTexto = (tipo, titulo, cor) => {
    const itens = doTipo(tipo);
    if (!itens.length && !S.editando) return null;
    return [
      el('span', { class: 'rotulo-caps', style: `color:${cor}` }, titulo),
      S.editando ? itens.map(linhaEdicao) : itens.map((r) => el('span', { style: 'font-size:14px;line-height:1.45' }, r.texto)),
      S.editando ? adicionar(tipo) : null,
    ];
  };

  return el('div', { class: 'tela sem-nav' },
    el('div', { class: 'hero-quarto' },
      el('button', { type: 'button', class: 'botao-icone claro voltar', 'aria-label': 'Voltar', onclick: () => { S.editando = false; ir('#/inicio'); } }, icone('voltar', { tam: 20 })),
      el('img', { src: 'img/quarto.webp', alt: '', width: '480', height: '480', style: 'position:absolute;left:50%;bottom:-6px;transform:translateX(-50%);width:230px;height:230px' })),
    el('div', { class: 'conteudo', style: 'padding-top:20px' },
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px' },
        el('div', {}, el('h1', { style: 'font-size:24px' }, q.nome), el('span', { class: 'mini' }, 'Bem-estar')),
        el('span', { class: 'etiqueta', style: `flex-shrink:0;padding:6px 12px;border-radius:10px;background:${q.nao_incomodar ? 'var(--roxo-fundo)' : 'var(--verde-fundo)'};color:${q.nao_incomodar ? 'var(--roxo)' : 'var(--verde)'}` },
          q.nao_incomodar ? 'Não incomodar' : 'Liberado')),

      el('section', { class: 'card' },
        el('div', { class: 'linha-toggle' },
          img3d('icone_lua', 52),
          el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
            el('span', { class: 'sora', style: 'font-size:15px;font-weight:600' }, 'Não incomodar'),
            el('span', { class: 'mini', style: 'line-height:1.4' }, statusTexto)),
          interruptor),
        admin ? null : el('span', { class: 'mini' }, 'Só admins da casa mudam isto.')),

      chamadas.map((c) => el('section', { class: 'alerta-sos', role: 'alert' },
        el('span', { class: 'topo' }, `CHAMADA DE AJUDA · ${hora(c.criado_em)}`),
        el('span', { class: 'sora', style: 'font-size:16px;font-weight:700' }, `${nome(c.user_id)} chamou ajuda no quarto`),
        el('button', { type: 'button', class: 'botao vermelho', onclick: async () => { ok(await sb.rpc('atender_chamada', { p_chamada: c.id })); toast('Marcada como atendida.'); render(); } }, 'Fui atender'))),

      el('button', { type: 'button', class: 'botao escuro', style: 'min-height:64px;justify-content:flex-start;padding:0 18px', onclick: async () => {
        ok(await sb.from('chamadas_ajuda').insert({ comodo_id: q.id }));
        toast('Aviso enviado para os moradores.');
        render();
      } }, img3d('icone_sino', 44),
        el('span', { style: 'display:flex;flex-direction:column;align-items:flex-start;gap:2px' },
          el('span', {}, 'Chamar ajuda no quarto'),
          el('span', { style: 'font-size:12px;font-weight:400;color:var(--suave-claro)' }, 'Notifica todos na casa'))),

      el('section', { class: 'card' },
        el('div', { class: 'secao-titulo' },
          el('h2', {}, 'Antes de entrar'),
          admin ? el('button', { type: 'button', class: 'link', onclick: () => { S.editando = !S.editando; render(); } }, S.editando ? 'Concluir' : 'Editar regras') : null),
        S.editando
          ? [confirmar.map(linhaEdicao), adicionar('confirmar')]
          : [
            el('span', { class: 'texto-suave', style: 'margin-top:-4px' }, 'Certifique-se:'),
            confirmar.map((r) => el('button', { type: 'button', class: 'item-check', 'aria-pressed': String(Boolean(S.checks[r.id])), onclick: () => { S.checks[r.id] = !S.checks[r.id]; render(); } },
              el('span', { class: 'caixa', 'aria-hidden': 'true' }, S.checks[r.id] ? '✓' : ''), r.texto)),
            el('div', { class: `resultado${todas ? ' ok' : ''}` },
              el('span', { class: 'sora', style: `font-size:15px;font-weight:700;color:${todas ? 'var(--verde)' : 'var(--suave)'}` }, todas ? 'Seja bem-vindo!' : 'Falta confirmar'),
              el('span', { class: 'texto-suave' }, todas ? 'Use o álcool gel e pode entrar.' : 'Marque todos os itens para entrar.')),
          ]),

      (doTipo('obrigatorio').length || doTipo('aviso').length || S.editando)
        ? el('section', { class: 'card ambar' },
          blocoTexto('obrigatorio', 'OBRIGATÓRIO', 'var(--ambar)'),
          blocoTexto('aviso', 'AVISOS', 'var(--ambar)'))
        : null,

      el('section', { class: 'card tracejado' },
        el('span', { class: 'rotulo-caps', style: 'color:var(--suave)' }, 'EM BREVE · ESP32'),
        el('span', { class: 'texto-suave' }, 'Ruído, luz e temperatura do quarto, luz de status na porta e o projeto de isolamento acústico.'))));
}

// ---------------------------------------------------------------------
// Tela: Encomendas
// ---------------------------------------------------------------------
const hojeLocal = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso do celular
const fmtDia = (d) => { const [a, m, dd] = d.split('-'); return `${dd}/${m}`; };

// Status pela previsão: hoje, atrasada, próxima, sem data ou recebida.
function statusEncomenda(e) {
  if (e.recebida_em) return { chave: 'recebida', rotulo: 'Recebida', cor: 'var(--verde)', fundo: 'var(--verde-fundo)' };
  const hoje = hojeLocal();
  const ini = e.previsao_inicio;
  const fim = e.previsao_fim || e.previsao_inicio;
  if (!ini) return { chave: 'sem_data', rotulo: 'Sem previsão', cor: 'var(--suave)', fundo: 'var(--fundo)' };
  if (hoje > fim) return { chave: 'atrasada', rotulo: 'Atrasada', cor: '#B81F33', fundo: '#FBE3E6' };
  if (hoje >= ini) return { chave: 'hoje', rotulo: 'Pode chegar hoje', cor: 'var(--destaque)', fundo: '#F8E2D8' };
  return { chave: 'proxima', rotulo: 'A caminho', cor: 'var(--ambar)', fundo: 'var(--ambar-fundo)' };
}

function textoPrevisao(e) {
  if (e.chegou_sem_aviso) return `Chegou em ${fmtDia(new Date(e.recebida_em || e.criado_em).toLocaleDateString('sv-SE'))}`;
  if (!e.previsao_inicio) return 'Sem data prevista';
  if (!e.previsao_fim || e.previsao_fim === e.previsao_inicio) return `Prevista para ${fmtDia(e.previsao_inicio)}`;
  return `Entre ${fmtDia(e.previsao_inicio)} e ${fmtDia(e.previsao_fim)}`;
}

async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); toast('Código copiado.'); }
  catch { toast(`Código: ${texto}`); }
}

function formNovaEncomenda() {
  if (!S.novaEnc) S.novaEnc = { descricao: '', codigo: '', modo: 'nenhuma', inicio: '', fim: '' };
  const f = S.novaEnc;
  const foco = () => { S.digitando = true; };
  const desfoco = () => { S.digitando = false; };

  const descricao = el('input', { class: 'input', maxlength: '120', placeholder: 'Ex.: Fone novo, livro da faculdade', value: f.descricao, oninput: (e) => { f.descricao = e.target.value; }, onfocus: foco, onblur: desfoco });
  const codigo = el('input', { class: 'input', maxlength: '40', required: true, autocapitalize: 'characters', autocomplete: 'off', placeholder: 'Ex.: 4821', value: f.codigo, oninput: (e) => { f.codigo = e.target.value; }, onfocus: foco, onblur: desfoco, style: 'font-weight:600;letter-spacing:1px' });

  const modos = [['nenhuma', 'Sem data'], ['dia', 'Um dia'], ['intervalo', 'Intervalo']];
  const seletorModo = el('div', { role: 'radiogroup', 'aria-label': 'Data prevista', style: 'display:grid;grid-template-columns:repeat(3,1fr);gap:4px;padding:4px;border-radius:14px;background:#EDE5DB' },
    modos.map(([m, r]) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(f.modo === m),
      style: `min-height:44px;border:none;border-radius:11px;font-size:14px;font-weight:600;background:${f.modo === m ? 'var(--destaque)' : 'transparent'};color:${f.modo === m ? '#fff' : 'var(--texto)'}`,
      onclick: () => { f.modo = m; render(); },
    }, r)));

  const inicio = el('input', { class: 'input', type: 'date', value: f.inicio, required: f.modo !== 'nenhuma', oninput: (e) => { f.inicio = e.target.value; }, onfocus: foco, onblur: desfoco });
  const fim = el('input', { class: 'input', type: 'date', value: f.fim, min: f.inicio || null, required: f.modo === 'intervalo', oninput: (e) => { f.fim = e.target.value; }, onfocus: foco, onblur: desfoco });
  const botao = el('button', { class: 'botao', type: 'submit' }, icone('mais', { cor: '#fff', tam: 18 }), 'Adicionar encomenda');

  return el('form', { class: 'card', onsubmit: async (ev) => {
    ev.preventDefault();
    if (f.modo === 'intervalo' && f.fim && f.inicio && f.fim < f.inicio) { toast('O fim do intervalo precisa ser depois do início.'); return; }
    botao.disabled = true;
    try {
      ok(await sb.from('encomendas').insert({
        casa_id: S.casaId,
        codigo: f.codigo.trim(),
        descricao: f.descricao.trim() || null,
        previsao_inicio: f.modo === 'nenhuma' ? null : f.inicio || null,
        previsao_fim: f.modo === 'intervalo' ? f.fim || null : null,
      }));
      S.novaEnc = null;
      S.digitando = false;
      toast('Encomenda adicionada.');
      render();
    } catch { botao.disabled = false; }
  } },
    el('h2', { style: 'font-size:17px' }, 'Nova encomenda'),
    el('label', { class: 'campo' }, el('span', {}, 'Código para receber'), codigo),
    el('label', { class: 'campo' }, el('span', {}, 'Descrição ', el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, '(opcional)')), descricao),
    el('div', { class: 'campo' }, el('span', {}, 'Data prevista ', el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, '(opcional)')), seletorModo),
    f.modo === 'dia' ? el('label', { class: 'campo' }, el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, 'Dia'), inicio) : null,
    f.modo === 'intervalo' ? el('div', { class: 'duas-colunas' },
      el('label', { class: 'campo' }, el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, 'De'), inicio),
      el('label', { class: 'campo' }, el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, 'Até'), fim)) : null,
    botao);
}

function formChegouSemAviso() {
  const desc = el('input', { class: 'input', maxlength: '120', placeholder: 'Ex.: Caixa da Shopee para a Tatiana', onfocus: () => { S.digitando = true; }, onblur: () => { S.digitando = false; } });
  const botao = el('button', { class: 'botao escuro', type: 'submit' }, img3d('icone_recebida', 36), 'Registrar como recebida');
  return el('form', { class: 'card', onsubmit: async (ev) => {
    ev.preventDefault();
    botao.disabled = true;
    try {
      ok(await sb.rpc('registrar_encomenda_recebida', { p_casa: S.casaId, p_descricao: desc.value.trim() || null }));
      S.digitando = false;
      toast('Encomenda registrada como recebida.');
      render();
    } catch { botao.disabled = false; }
  } },
    el('h2', { style: 'font-size:17px' }, 'Chegou uma encomenda sem aviso?'),
    el('p', { class: 'texto-suave', style: 'margin:0' }, 'Registre o que chegou, mesmo que ninguém tenha cadastrado antes.'),
    el('label', { class: 'campo' }, el('span', {}, 'O que chegou ', el('span', { class: 'mini', style: 'font-family:Inter;font-weight:400' }, '(opcional)')), desc),
    botao);
}

function cardEncomenda(e) {
  const st = statusEncomenda(e);
  const podeApagar = e.criado_por === uid() || ehAdmin();
  return el('section', { class: 'card', style: e.recebida_em ? 'opacity:.75' : '' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:10px' },
      el('div', { style: 'display:flex;gap:12px;align-items:center;min-width:0' },
        el('span', { style: 'width:44px;height:44px;flex-shrink:0;border-radius:14px;background:var(--creme-2);display:flex;align-items:center;justify-content:center' }, icone('pacote', { cor: '#8A7F74' })),
        el('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
          el('span', { class: 'sora', style: 'font-size:15px;font-weight:600' }, e.descricao || 'Encomenda'),
          el('span', { class: 'mini' }, textoPrevisao(e)))),
      el('span', { class: 'etiqueta', style: `flex-shrink:0;padding:5px 10px;background:${st.fundo};color:${st.cor}` }, st.rotulo)),
    e.codigo ? el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:14px;background:var(--fundo)' },
      el('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0' },
        el('span', { class: 'mini' }, 'Código para receber'),
        el('span', { class: 'sora', style: 'font-size:22px;font-weight:700;letter-spacing:2px;word-break:break-all' }, e.codigo)),
      el('button', { type: 'button', class: 'botao-icone claro', 'aria-label': 'Copiar código', onclick: () => copiar(e.codigo) }, icone('copiar', { tam: 20 }))) : null,
    el('span', { class: 'mini' },
      e.chegou_sem_aviso
        ? `Chegou sem aviso · recebida por ${nome(e.recebida_por)}${e.recebida_em ? ` às ${hora(e.recebida_em)}` : ''}`
        : e.recebida_em
          ? `Recebida por ${nome(e.recebida_por)} às ${hora(e.recebida_em)} · cadastrada por ${nome(e.criado_por)}`
          : `Cadastrada por ${nome(e.criado_por)}`),
    el('div', { style: 'display:flex;gap:8px' },
      e.chegou_sem_aviso
        ? el('span', { style: 'flex:1' })
        : e.recebida_em
        ? el('button', { type: 'button', class: 'botao contorno', style: 'flex:1;min-height:44px', onclick: async () => { ok(await sb.rpc('marcar_encomenda_recebida', { p_encomenda: e.id, p_recebida: false })); render(); } }, 'Desfazer')
        : el('button', { type: 'button', class: 'botao', style: 'flex:1', onclick: async () => { ok(await sb.rpc('marcar_encomenda_recebida', { p_encomenda: e.id, p_recebida: true })); toast('Marcada como recebida.'); render(); } }, 'Recebi'),
      podeApagar ? el('button', { type: 'button', class: 'botao-icone claro', 'aria-label': 'Apagar encomenda', style: 'background:var(--fundo);width:52px;height:52px', onclick: async () => {
        if (!confirm('Apagar esta encomenda?')) return;
        ok(await sb.from('encomendas').delete().eq('id', e.id)); render();
      } }, icone('lixeira', { tam: 18, cor: '#B81F33' })) : null));
}

async function telaEncomendas() {
  const limite = new Date(Date.now() - 30 * 86400000).toISOString();
  const [pendentes, recebidas] = await Promise.all([
    sb.from('encomendas').select('*').eq('casa_id', S.casaId).is('recebida_em', null).then(ok),
    sb.from('encomendas').select('*').eq('casa_id', S.casaId).gte('recebida_em', limite).order('recebida_em', { ascending: false }).limit(20).then(ok),
  ]);
  const ordem = { atrasada: 0, hoje: 1, proxima: 2, sem_data: 3 };
  pendentes.sort((a, b) => (ordem[statusEncomenda(a).chave] - ordem[statusEncomenda(b).chave])
    || (a.previsao_inicio || '9999').localeCompare(b.previsao_inicio || '9999'));

  return el('div', { class: 'tela sem-nav' },
    cabecalho('Encomendas'),
    el('div', { class: 'conteudo' },
      formChegouSemAviso(),
      formNovaEncomenda(),
      el('div', { class: 'secao-titulo' }, el('h2', {}, 'A receber'), el('span', { class: 'mini' }, String(pendentes.length))),
      pendentes.length ? pendentes.map(cardEncomenda) : el('p', { class: 'texto-suave', style: 'margin:0' }, 'Nenhuma encomenda esperada.'),
      recebidas.length ? [
        el('div', { class: 'secao-titulo', style: 'margin-top:8px' }, el('h2', {}, 'Recebidas'), el('span', { class: 'mini' }, 'Últimos 30 dias')),
        recebidas.map(cardEncomenda),
      ] : null));
}

// ---------------------------------------------------------------------
// Tela: Banho (um chuveiro ligado por vez — a trava está no banco)
// ---------------------------------------------------------------------
const CHUVEIROS_PADRAO = ['1º andar', '2º andar · frente', '2º andar · fundo'];
const minutosDesde = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
const fmtDuracao = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

async function telaBanho() {
  const admin = ehAdmin();
  const [chuveiros, banhosHoje, filaHoje, minutosBanho] = await Promise.all([
    sb.from('chuveiros').select('id, nome, ordem').eq('casa_id', S.casaId).order('ordem').then(ok),
    sb.from('banhos').select('*').eq('casa_id', S.casaId)
      .or(`desligado_em.is.null,ligado_em.gte.${inicioDoDia()}`).order('ligado_em', { ascending: false }).limit(40).then(ok),
    sb.from('fila_banho').select('*').eq('casa_id', S.casaId)
      .or(`saiu_em.is.null,entrou_em.gte.${inicioDoDia()}`).order('entrou_em').limit(60)
      .then((r) => (r.error ? [] : r.data || [])),  // sem o SQL 009, segue sem fila
    sb.from('casas').select('minutos_banho').eq('id', S.casaId).maybeSingle()
      .then((r) => (r.error ? null : r.data?.minutos_banho ?? null)),  // sem o SQL 010, sem contagem
  ]);
  const seisHoras = Date.now() - 6 * 3600 * 1000;
  const fila = filaHoje.filter((f) => !f.saiu_em && new Date(f.entrou_em).getTime() > seisHoras);
  const minhaVez = fila.findIndex((f) => f.user_id === uid());
  const atual = banhosHoje.find((b) => !b.desligado_em);
  const nomeChuveiro = (id) => chuveiros.find((c) => c.id === id)?.nome || 'Chuveiro';

  if (!chuveiros.length) {
    return el('div', { class: 'tela sem-nav' },
      cabecalho('Banho'),
      el('div', { class: 'conteudo' },
        el('div', { class: 'card' },
          img3d('chuveiro', 120, 'align-self:center'),
          el('h2', { style: 'font-size:17px' }, 'Nenhum chuveiro cadastrado'),
          admin
            ? [el('p', { class: 'texto-suave', style: 'margin:0' }, `Cadastrar os três: ${CHUVEIROS_PADRAO.join(', ')}.`),
              el('button', { type: 'button', class: 'botao', onclick: async () => {
                ok(await sb.from('chuveiros').insert(CHUVEIROS_PADRAO.map((nome, i) => ({ casa_id: S.casaId, nome, ordem: i + 1 }))));
                toast('Chuveiros cadastrados.');
                render();
              } }, 'Cadastrar chuveiros')]
            : el('p', { class: 'texto-suave', style: 'margin:0' }, 'Um admin da casa precisa cadastrar os chuveiros.'))));
  }

  const desligar = async (b) => { ok(await sb.rpc('desligar_chuveiro', { p_banho: b.id })); toast('Chuveiro desligado.'); render(); };
  const ligar = async (c) => {
    if (fila.length && fila[0].user_id !== uid()
      && !confirm(`${nome(fila[0].user_id)} é o próximo da fila. Ligar mesmo assim?`)) return;
    ok(await sb.rpc('ligar_chuveiro', { p_chuveiro: c.id }));
    toast(`${c.nome}: ligado.`);
    render();
  };
  const entrarFila = async (c) => {
    ok(await sb.rpc('entrar_fila_banho', minutosBanho ? { p_casa: S.casaId, p_chuveiro: c.id } : { p_casa: S.casaId }));
    toast('Você entrou na fila.');
    render();
  };
  const tirarDaFila = async (f) => {
    const eu = f.user_id === uid();
    if (!confirm(eu ? 'Sair da fila?' : `Tirar ${nome(f.user_id)} da fila? Fica registrado que foi você.`)) return;
    ok(await sb.rpc('sair_fila_banho', { p_fila: f.id }));
    toast(eu ? 'Você saiu da fila.' : `${nome(f.user_id)} saiu da fila.`);
    render();
  };

  // Contagem regressiva: o banco encerra o banho quando o tempo acaba.
  const contagemBanho = (b) => {
    if (!minutosBanho) return null;
    const passou = (Date.now() - new Date(b.ligado_em).getTime()) / 60000;
    const resta = Math.max(0, Math.ceil(minutosBanho - passou));
    const frac = Math.min(1, passou / minutosBanho);
    const proximo = fila[0] ? `depois é a vez de ${nome(fila[0].user_id)}` : 'depois fica tudo livre';
    return el('div', { style: 'display:flex;flex-direction:column;gap:6px' },
      el('div', { style: 'height:8px;border-radius:99px;background:rgba(255,255,255,.15);overflow:hidden' },
        el('div', { style: `height:100%;width:${(frac * 100).toFixed(1)}%;background:${resta <= 5 ? 'var(--vermelho)' : 'var(--destaque)'};border-radius:99px` })),
      el('span', { style: 'font-size:13px;color:#E4DFE8' },
        resta > 0 ? `Encerra sozinho em ${fmtDuracao(resta)} · ${proximo}` : `Encerrando agora · ${proximo}`));
  };

  const destaque = atual
    ? el('section', { class: 'card-sos', style: 'align-items:stretch;gap:12px;padding:20px' },
      el('div', { style: 'display:flex;align-items:center;gap:14px' },
        img3d('chuveiro', 72),
        el('div', { style: 'display:flex;flex-direction:column;gap:2px' },
          el('span', { style: 'font-size:12px;color:var(--suave-claro)' }, 'EM USO AGORA'),
          el('span', { class: 'sora', style: 'font-size:20px;font-weight:700' }, nomeChuveiro(atual.chuveiro_id)),
          el('span', { style: 'font-size:13px;color:#E4DFE8' }, `${nome(atual.ligado_por)} · há ${fmtDuracao(minutosDesde(atual.ligado_em))}`))),
      contagemBanho(atual),
      el('button', { type: 'button', class: 'botao', onclick: () => desligar(atual).catch(() => {}) }, 'Desligar'))
    : el('section', { class: 'card', style: 'flex-direction:row;align-items:center;gap:14px;background:var(--verde-fundo)' },
      img3d('chuveiro', 64),
      el('div', { style: 'display:flex;flex-direction:column;gap:2px' },
        el('span', { class: 'sora', style: 'font-size:17px;font-weight:700;color:var(--verde)' }, 'Todos os chuveiros livres'),
        el('span', { class: 'texto-suave' }, fila.length
          ? (minhaVez === 0 ? 'É a sua vez: você é o 1º da fila.' : `Vez de ${nome(fila[0].user_id)} (1º da fila).`)
          : 'Só um pode ficar ligado por vez.')));

  const cards = chuveiros.map((c) => {
    const ligadoAqui = atual && atual.chuveiro_id === c.id;
    const outroLigado = atual && !ligadoAqui;
    return el('section', { class: 'card', style: 'flex-direction:row;align-items:center;gap:12px' },
      el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:4px;min-width:0' },
        el('span', { class: 'sora', style: 'font-size:16px;font-weight:600' }, c.nome),
        el('span', { class: 'etiqueta', style: `padding:4px 10px;background:${ligadoAqui ? '#F8E2D8' : outroLigado ? 'var(--fundo)' : 'var(--verde-fundo)'};color:${ligadoAqui ? 'var(--destaque)' : outroLigado ? 'var(--suave)' : 'var(--verde)'}` },
          ligadoAqui ? `Em uso · ${nome(atual.ligado_por)}` : outroLigado ? 'Aguardando' : 'Livre')),
      ligadoAqui
        ? el('button', { type: 'button', class: 'botao contorno', style: 'min-width:120px', onclick: () => desligar(atual).catch(() => {}) }, 'Desligar')
        : outroLigado
          ? (minhaVez >= 0
            ? el('button', { type: 'button', class: 'botao contorno', style: 'min-width:120px', disabled: true }, `Na fila · ${minhaVez + 1}º`)
            : el('button', { type: 'button', class: 'botao contorno', style: 'min-width:120px', onclick: () => entrarFila(c).catch(() => {}) }, 'Entrar na fila'))
          : el('button', { type: 'button', class: 'botao', style: 'min-width:120px', onclick: () => ligar(c).catch(() => {}) }, 'Ligar'));
  });

  const historico = banhosHoje.filter((b) => b.desligado_em);
  const secaoFila = fila.length
    ? [el('div', { class: 'secao-titulo', style: 'margin-top:8px' }, el('h2', {}, 'Fila'), el('span', { class: 'mini' }, `${fila.length} esperando`)),
      el('div', { class: 'lista' }, fila.map((f, i) => el('div', { class: 'linha-lista', style: 'gap:12px' },
        el('span', { class: 'sora', style: 'font-weight:700;width:26px;color:var(--destaque)' }, `${i + 1}º`),
        el('span', { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px' },
          el('span', {}, f.user_id === uid() ? `${nome(f.user_id)} (você)` : nome(f.user_id)),
          el('span', { class: 'mini' }, `na fila desde ${hora(f.entrou_em)}${f.chuveiro_id ? ` · ${nomeChuveiro(f.chuveiro_id)}` : ''}`)),
        el('button', { type: 'button', class: 'botao contorno', style: 'min-height:36px;padding:6px 14px;font-size:13px', onclick: () => tirarDaFila(f).catch(() => {}) },
          f.user_id === uid() ? 'Sair' : 'Tirar'))))]
    : null;
  const saidasFila = filaHoje.filter((f) => f.motivo_saida === 'removido' || f.motivo_saida === 'expirou');
  return el('div', { class: 'tela sem-nav' },
    cabecalho('Banho'),
    el('div', { class: 'conteudo' },
      destaque,
      cards,
      secaoFila,
      el('div', { class: 'secao-titulo', style: 'margin-top:8px' }, el('h2', {}, 'Hoje'), el('span', { class: 'mini' }, `${historico.length} banho${historico.length === 1 ? '' : 's'}`)),
      historico.length
        ? historico.map((b) => {
          const min = Math.max(1, Math.round((new Date(b.desligado_em) - new Date(b.ligado_em)) / 60000));
          return el('div', { class: 'registro' },
            el('span', { class: 'ponto', style: 'background:var(--azul)', 'aria-hidden': 'true' }),
            el('div', { class: 'meio' }, el('span', { class: 'quem' }, nome(b.ligado_por)), el('span', { class: 'texto-suave' }, `${nomeChuveiro(b.chuveiro_id)} · ${fmtDuracao(min)}${b.encerrado_por_tempo ? ' · tempo esgotado' : ''}`)),
            el('span', { class: 'hora' }, `${hora(b.ligado_em)}–${hora(b.desligado_em)}`));
        })
        : el('p', { class: 'texto-suave', style: 'margin:0' }, 'Nenhum banho registrado hoje.'),
      saidasFila.length
        ? [el('div', { class: 'secao-titulo', style: 'margin-top:8px' }, el('h2', {}, 'Saídas da fila')),
          saidasFila.map((f) => el('div', { class: 'registro' },
            el('span', { class: 'ponto', style: 'background:var(--destaque)', 'aria-hidden': 'true' }),
            el('div', { class: 'meio' }, el('span', { class: 'quem' }, nome(f.user_id)),
              el('span', { class: 'texto-suave' }, f.motivo_saida === 'expirou'
                ? 'Saiu sozinho depois de 6 horas na fila'
                : f.removido_por === f.user_id ? 'Saiu da fila' : `Tirado da fila por ${nome(f.removido_por)}`)),
            el('span', { class: 'hora' }, hora(f.saiu_em))))]
        : null));
}

// Plantas: a cada 3 min confere se chegou leitura nova e redesenha.
setInterval(async () => {
  const m = location.hash.match(/^#\/planta\/([a-z0-9_]+)$/);
  if (!m || S.digitando || document.visibilityState !== 'visible' || document.querySelector('.grafico-cheio, .janela-fundo')) return;
  try { if (await chegouNovidade(ctx, m[1])) render(); } catch { /* tenta de novo depois */ }
}, 180000);

// Atualiza o tempo do banho em andamento a cada 30 s.
setInterval(() => { if (location.hash === '#/banho' && !S.digitando && document.visibilityState === 'visible') render(); }, 30000);

// ---------------------------------------------------------------------
// Tela: Perfil
// ---------------------------------------------------------------------
// Perfil → Projetos e acesso (dono e admins)
function secaoAcesso() {
  const dono = ehDono();
  const ordem = { ativo: 0, implementando: 1, em_breve: 2, parado: 3 };
  const itens = CATALOGO.filter((p) => S.projetos[p.chave])
    .map((p) => ({ ...p, ...S.projetos[p.chave] }))
    .sort((a, b) => ordem[a.estado] - ordem[b.estado]);
  const linha = (p) => {
    const podeLiberar = p.estado === 'ativo' && (dono || !p.automacao);
    const chave = el('button', {
      type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(p.liberado_membros),
      'aria-label': `Liberar ${p.nome} para a casa`, disabled: !podeLiberar,
      style: podeLiberar ? '' : 'opacity:.35',
      onclick: async () => {
        ok(await sb.rpc('liberar_projeto', { p_casa: S.casaId, p_chave: p.chave, p_liberado: !p.liberado_membros }));
        await carregarProjetos();
        render();
      },
    });
    const estado = dono
      ? el('select', { class: 'input', style: 'padding:6px 8px;font-size:13px;width:auto', 'aria-label': `Estado de ${p.nome}`,
        onchange: async (e) => {
          ok(await sb.rpc('definir_estado_projeto', { p_casa: S.casaId, p_chave: p.chave, p_estado: e.target.value }));
          await carregarProjetos();
          render();
        } }, Object.entries(ESTADOS).map(([v, r]) => el('option', { value: v, selected: p.estado === v }, r)))
      : el('span', { class: 'mini' }, ESTADOS[p.estado]);
    return el('div', { class: 'linha-lista', style: 'gap:10px' },
      el('span', { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:4px' },
        el('span', {}, p.nome),
        p.automacao ? el('span', { class: 'mini' }, 'ESP32 / automação') : null),
      estado, chave);
  };
  return el('section', { class: 'card' },
    el('h2', { style: 'font-size:17px' }, 'Projetos e acesso'),
    el('span', { class: 'mini' }, dono
      ? 'O interruptor libera o card para o resto da casa (só cards ativos). "Em breve" e "parado" só você vê; a Evelyn vê ativos e implementando.'
      : 'O interruptor libera o card para o resto da casa. Projetos de ESP32 e automação só o Cristiano libera.'),
    el('div', { class: 'lista' }, itens.map(linha)));
}

// Localização aproximada da casa: só para buscar a previsão do tempo usada na
// rega das plantas. Guardada com 2 casas decimais (cerca de 1 km), sem endereço.
function cartaoLocalCasa() {
  const casa = vinculoAtual()?.casas || {};
  const tem = casa.latitude !== null && casa.latitude !== undefined;
  const arred = (x) => Math.round(x * 100) / 100;
  const numero = (t) => Number(String(t).trim().replace(',', '.'));
  const coord = (x) => Number(x).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const salvar = async (lat, lon) => {
    const { error } = await sb.from('casas').update({ latitude: lat, longitude: lon }).eq('id', S.casaId);
    if (error) {
      toast(/latitude|longitude|column/i.test(error.message || '') ? 'Falta rodar o SQL 012 no Supabase.' : 'Não deu para salvar a localização.');
      return;
    }
    if (vinculoAtual()?.casas) Object.assign(vinculoAtual().casas, { latitude: lat, longitude: lon });
    toast(lat === null ? 'Localização apagada.' : 'Localização salva. A previsão da rega já considera o tempo.');
    render();
  };
  const usarCelular = () => {
    if (!navigator.geolocation) { toast('Este aparelho não informa a localização. Use “Digitar”.'); return; }
    toast('Pegando a localização…');
    navigator.geolocation.getCurrentPosition(
      (pos) => salvar(arred(pos.coords.latitude), arred(pos.coords.longitude)),
      () => toast('Sem permissão de localização. Use “Digitar”.'),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  };
  const latIn = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'Latitude, ex.: -23,69', 'aria-label': 'Latitude', value: tem ? coord(casa.latitude) : '' });
  const lonIn = el('input', { type: 'text', inputmode: 'decimal', placeholder: 'Longitude, ex.: -46,56', 'aria-label': 'Longitude', value: tem ? coord(casa.longitude) : '' });
  return el('section', { class: 'card' },
    el('h2', { style: 'font-size:17px' }, 'Previsão do tempo'),
    el('span', { class: 'mini' }, 'A localização da casa serve só para buscar a previsão do tempo que entra na rega das plantas. Fica guardada arredondada (cerca de 1 km), sem endereço, e só é enviada ao Open-Meteo, que devolve a previsão.'),
    el('span', {}, tem ? `Definida: ${coord(casa.latitude)}, ${coord(casa.longitude)}` : 'Ainda não definida.'),
    el('button', { type: 'button', class: 'botao contorno', onclick: usarCelular }, tem ? 'Atualizar com a localização deste celular' : 'Usar a localização deste celular (estando em casa)'),
    el('details', { class: 'detalhes' },
      el('summary', {}, 'Digitar'),
      el('form', { style: 'display:flex;flex-direction:column;gap:10px', onsubmit: (e) => {
        e.preventDefault();
        const lat = numero(latIn.value), lon = numero(lonIn.value);
        if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { toast('Confira os números: latitude entre −90 e 90, longitude entre −180 e 180.'); return; }
        salvar(arred(lat), arred(lon));
      } }, latIn, lonIn, el('button', { type: 'submit', class: 'botao' }, 'Salvar'))),
    tem ? el('button', { type: 'button', class: 'botao contorno pequeno perigo', onclick: () => salvar(null, null) }, 'Apagar localização') : null);
}

async function telaPerfil() {
  await carregarMoradores();
  const v = vinculoAtual();
  const admin = ehAdmin();
  let avisos = null;
  try { avisos = await cartaoAvisos(ctx); } catch (e) { console.error(e); }
  const meuTel = S.projetos?.fora ? await sb.from('telefones').select('telefone').maybeSingle() : { error: true };

  const nomeIn = el('input', { class: 'input', value: S.perfil?.nome || '', maxlength: '40' });
  const emailIn = el('input', { class: 'input', type: 'email', placeholder: 'email@da.pessoa', required: true });
  const papelIn = el('select', { class: 'input', 'aria-label': 'Papel' },
    el('option', { value: 'membro' }, 'Membro (acesso parcial)'),
    el('option', { value: 'admin' }, 'Admin (tudo menos ESP32 e automações)'));
  const novaCasa = el('input', { class: 'input', placeholder: 'Nome da casa', required: true });
  const novaCidade = el('input', { class: 'input', placeholder: 'Cidade' });

  const interruptor = el('button', {
    type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(Boolean(v?.compartilha_deslocamentos)),
    'aria-label': 'Compartilhar minhas saídas e chegadas',
    onclick: async () => {
      const novo = !v.compartilha_deslocamentos;
      ok(await sb.rpc('definir_compartilhamento', { p_casa: S.casaId, p_ligado: novo }));
      v.compartilha_deslocamentos = novo;
      render();
    },
  });

  return el('div', { class: 'tela' },
    el('header', { class: 'cabecalho' }, el('span'), el('h1', {}, 'Perfil'), el('span')),
    el('div', { class: 'conteudo' },
      el('form', { class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        ok(await sb.from('perfis').update({ nome: nomeIn.value.trim() }).eq('id', uid()));
        S.perfil.nome = nomeIn.value.trim();
        await carregarMoradores();
        toast('Nome salvo.');
      } },
        el('label', { class: 'campo' }, el('span', {}, 'Seu nome'), nomeIn),
        el('span', { class: 'mini' }, S.sessao.user.email),
        el('button', { class: 'botao contorno', type: 'submit' }, 'Salvar nome')),

      el('section', { class: 'card' },
        el('div', { class: 'linha-toggle' },
          el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
            el('span', { class: 'sora', style: 'font-size:15px;font-weight:600' }, 'Compartilhar minhas saídas e chegadas'),
            el('span', { class: 'mini' }, `Nesta casa (${v?.casas?.nome || ''}). O SOS aparece para todos que têm o Fora de casa.`)),
          interruptor)),

      S.temPrefInicio ? el('section', { class: 'card' },
        el('div', { class: 'linha-toggle' },
          el('div', { style: 'flex:1;display:flex;flex-direction:column;gap:2px' },
            el('span', { class: 'sora', style: 'font-size:15px;font-weight:600' }, 'Modo fácil'),
            el('span', { class: 'mini' }, `Início com botões grandes só para o essencial: SOS, saí e cheguei, ajuda no quarto, banho e encomendas. Só para você, nesta casa (${v?.casas?.nome || ''}).`)),
          el('button', {
            type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(Boolean(S.prefInicio?.modo_facil)), 'aria-label': 'Modo fácil',
            onclick: () => {
              const novo = !S.prefInicio?.modo_facil;
              salvarInicio({ modo_facil: novo }, novo ? 'Modo fácil ligado: veja o Início.' : 'Modo fácil desligado.');
            },
          }))) : null,

      meuTel.error ? null : cartaoTelefone(meuTel.data?.telefone || null),

      avisos,

      admin && S.projetos ? secaoAcesso() : null,

      ehDono() ? el('section', { class: 'card' },
        el('h2', { style: 'font-size:17px' }, 'Placas e sensores'),
        el('span', { class: 'mini' }, 'Cadastre placas ESP32 reais ou simuladas (dados fictícios), gere tokens, monte e calibre sensores ao vivo. Só você vê.'),
        el('button', { type: 'button', class: 'botao contorno', onclick: () => ir('#/placas') }, 'Abrir placas')) : null,

      ehDono() ? await cartaoPlano(ctx) : null,

      admin ? cartaoLocalCasa() : null,

      el('section', { class: 'card' },
        el('h2', { style: 'font-size:17px' }, 'Moradores'),
        el('div', { class: 'lista' },
          S.moradores.map((m) => el('div', { class: 'linha-lista' },
            el('span', {}, m.perfis?.nome || 'Morador'),
            el('span', { class: 'mini' }, papelTexto(v?.casas, m.user_id, m.papel))))),
        admin ? el('form', { style: 'display:flex;flex-direction:column;gap:10px;margin-top:6px', onsubmit: async (e) => {
          e.preventDefault();
          ok(await sb.rpc('adicionar_morador', { p_casa: S.casaId, p_email: emailIn.value.trim(), p_papel: papelIn.value }));
          emailIn.value = '';
          toast('Morador adicionado.');
          render();
        } },
          el('span', { class: 'mini' }, 'A pessoa precisa ter entrado no app uma vez.'),
          el('label', {}, el('span', { class: 'oculto' }, 'E-mail'), emailIn),
          el('label', {}, el('span', { class: 'oculto' }, 'Papel'), papelIn),
          el('button', { class: 'botao', type: 'submit' }, 'Adicionar morador')) : null),

      el('section', { class: 'card' },
        el('h2', { style: 'font-size:17px' }, 'Casas'),
        el('div', { class: 'lista' },
          S.vinculos.map((c) => el('div', { class: 'linha-lista' },
            el('span', {}, c.casas?.nome || 'Casa', el('span', { class: 'mini' }, ` · ${papelTexto(c.casas, uid(), c.papel)}`)),
            c.casa_id === S.casaId ? el('span', { class: 'mini' }, 'Atual')
              : el('button', { type: 'button', class: 'link', onclick: () => trocarCasa(c.casa_id) }, 'Usar esta')))),
        el('form', { style: 'display:flex;flex-direction:column;gap:10px;margin-top:6px', onsubmit: async (e) => {
          e.preventDefault();
          const id = ok(await sb.rpc('criar_casa', { p_nome: novaCasa.value.trim(), p_cidade: novaCidade.value.trim() || null }));
          await carregarContexto();
          await trocarCasa(id);
          toast('Casa criada.');
        } },
          el('label', {}, el('span', { class: 'oculto' }, 'Nome da casa'), novaCasa),
          el('label', {}, el('span', { class: 'oculto' }, 'Cidade'), novaCidade),
          el('button', { class: 'botao contorno', type: 'submit' }, 'Criar outra casa'))),

      el('button', { type: 'button', class: 'botao contorno', onclick: () => sb.auth.signOut() }, 'Sair')),
    nav('#/perfil'));
}

// ---------------------------------------------------------------------
// Início do app
// ---------------------------------------------------------------------
window.addEventListener('hashchange', () => render());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') atualizarNaoLidos(true); });
window.addEventListener('online', () => { voltouInternet(); });
window.addEventListener('offline', () => { if (!S.naTelaSemInternet && ['', '#/inicio'].includes(location.hash)) render(); });

async function iniciar() {
  raiz.replaceChildren(el('div', { class: 'carregando' }, 'Carregando…'));
  if (!configurado) { render(); return; }
  const { data } = await sb.auth.getSession();
  S.sessao = data.session;
  try { await carregarContexto(); S.contextoFalhou = false; } catch (e) { S.contextoFalhou = true; console.error(e); }
  render();
  sb.auth.onAuthStateChange(async (evento, sessao) => {
    if (evento === 'SIGNED_OUT') { esquecerContatos(); limparPendente(); }
    if (evento === 'SIGNED_IN' || evento === 'SIGNED_OUT') {
      const mudou = (sessao?.user?.id || null) !== (S.sessao?.user?.id || null);
      S.sessao = sessao;
      if (mudou) {
        try { await carregarContexto(); } catch (e) { console.error(e); }
        if (evento === 'SIGNED_IN') location.hash = '#/inicio';
        render();
      }
    } else if (evento === 'TOKEN_REFRESHED') {
      S.sessao = sessao;
    }
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  // tocou num aviso com o app aberto: vai para a tela do aviso
  navigator.serviceWorker.addEventListener('message', (e) => {
    const url = e.data && e.data.tipo === 'abrir' ? String(e.data.url || '') : '';
    if (/^#\/[a-z0-9/_-]*$/.test(url)) ir(url);
  });
}

iniciar();
