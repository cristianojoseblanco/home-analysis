// Leituras horárias das estações automáticas do INMET.
//
// A API do INMET pede um token pessoal (pedido por e-mail a
// cadastro.act@inmet.gov.br). O token fica só no banco (privado.config) e
// nunca aparece em mensagem de erro: o endereço com o token não é registrado.
//
//   GET https://apitempo.inmet.gov.br/token/estacao/{AAAA-MM-DD}/{AAAA-MM-DD}/{código}/{token}
//   → [{ "DT_MEDICAO": "2026-12-24", "HR_MEDICAO": "1300", "TEM_INS": "23.4",
//        "UMD_INS": "71", "PRE_INS": "924.1", "PTO_INS": "17.8", "CHUVA": "0",
//        "RAD_GLO": "1520.3", "VEN_VEL": "2.1", ... }, ...]
// A hora (HR_MEDICAO) é em UTC; os números costumam vir como texto.
// Sem dependências (roda no Deno da função e no Node dos testes).

export const URL_INMET = 'https://apitempo.inmet.gov.br/token/estacao';

const dia = (t) => new Date(t).toISOString().slice(0, 10);

export function urlInmet(estacao, desde, ate, token, base = URL_INMET) {
  if (!/^[A-Z][0-9]{3}$/.test(estacao)) throw new Error('código de estação inválido');
  return `${base.replace(/\/+$/, '')}/${dia(desde)}/${dia(ate)}/${estacao}/${encodeURIComponent(token)}`;
}

// Faixas possíveis; fora disso é defeito do sensor (vira vazio).
const FAIXAS = {
  temperatura: [-30, 50], umidade: [0, 100], pressao: [700, 1100], orvalho: [-40, 40],
  chuva: [0, 200], radiacao: [0, 5000], vento: [0, 60],
};
const CAMPOS = {
  temperatura: 'TEM_INS', umidade: 'UMD_INS', pressao: 'PRE_INS', orvalho: 'PTO_INS',
  chuva: 'CHUVA', radiacao: 'RAD_GLO', vento: 'VEN_VEL',
};

function numero(v, [min, max]) {
  if (v === null || v === undefined || v === '') return null;
  const x = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(x) && x >= min && x <= max ? x : null;
}

// Resposta da API → [{ t (segundos desde 1970), temperatura, umidade, ... }],
// em ordem, sem horas repetidas e sem as horas totalmente vazias.
export function linhasInmet(json) {
  if (!Array.isArray(json)) {
    const msg = json && typeof json === 'object' ? (json.message || json.erro || json.error) : null;
    throw new Error(msg ? `o INMET respondeu: ${String(msg).slice(0, 120)}` : 'resposta do INMET fora do formato (esperava uma lista)');
  }
  const porHora = new Map();
  for (const r of json) {
    if (!r || typeof r !== 'object') continue;
    const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(r.DT_MEDICAO || ''));
    const h = /^(\d{2})(\d{2})?$/.exec(String(r.HR_MEDICAO ?? '').trim().padStart(4, '0'));
    if (!d || !h) continue;
    const t = Date.UTC(+d[1], +d[2] - 1, +d[3], +h[1], +(h[2] || 0)) / 1000;
    if (!Number.isFinite(t)) continue;
    const linha = { t };
    let algum = false;
    for (const [campo, chave] of Object.entries(CAMPOS)) {
      linha[campo] = numero(r[chave], FAIXAS[campo]);
      if (linha[campo] !== null) algum = true;
    }
    if (algum) porHora.set(t, linha);
  }
  return [...porHora.values()].sort((a, b) => a.t - b.t);
}

// Estações automáticas perto das casas (catálogo do INMET, dez/2026).
export const ESTACOES_PERTO = [
  { codigo: 'A771', nome: 'São Paulo · Interlagos', lat: -23.7244, lon: -46.6775, alt: 771 },
  { codigo: 'A701', nome: 'São Paulo · Mirante de Santana', lat: -23.4963, lon: -46.6201, alt: 786 },
  { codigo: 'A755', nome: 'Barueri', lat: -23.5239, lon: -46.8694, alt: 777 },
  { codigo: 'A765', nome: 'Bertioga', lat: -23.8447, lon: -46.1433, alt: 5 },
];
