// Lembrete de guarda-chuva e aviso de chuva chegando: decide pela previsão
// de chuva do Open-Meteo. O mesmo arquivo roda no app (página do
// guarda-chuva) e na função de avisos do Supabase (cópia idêntica em
// supabase/functions/notificar/; um teste confere que as duas não se
// separam). Sem dependências.
//
// Honestidade: no Brasil o Open-Meteo dá a previsão de hora em hora de
// modelos do tempo (não é radar). "Chuva chegando" quer dizer "a previsão da
// próxima hora mudou para chuva", com a precisão de uma hora.

const HORA = 3600000;
const MIN = 60000;

// A regra olha as horas em que a pessoa costuma estar na rua.
export const REGRA = {
  inicio: 7,         // das 7h...
  fim: 22,           // ...às 22h (hora de Brasília)
  probLeve: 50,      // alguma hora com chance de chuva ≥ 50%  → "Leve o guarda-chuva"
  mmLeve: 1,         // ou a chuva prevista somada ≥ 1 mm      → "Leve"
  probTalvez: 30,    // chance ≥ 30%                           → "Talvez"
  mmTalvez: 0.3,     // ou soma ≥ 0,3 mm                       → "Talvez"
  probHoraChuvosa: 40, // para dizer "mais entre 15h e 18h": horas com chance ≥ 40%...
  mmHoraChuvosa: 0.2,  // ...ou ≥ 0,2 mm na hora
};

export const FUSO_H = -3; // o Brasil está sem horário de verão desde 2019

export function urlChuva(lat, lon, base = 'https://api.open-meteo.com/v1/forecast') {
  const p = new URLSearchParams({
    latitude: Number(lat).toFixed(2), longitude: Number(lon).toFixed(2),
    hourly: 'precipitation_probability,precipitation,weather_code',
    forecast_days: '3', timeformat: 'unixtime', timezone: 'GMT',
  });
  return `${base}?${p}`;
}

const num = (v) => (Number.isFinite(v) ? v : null);

// No Open-Meteo, a chance e a chuva marcadas às 15h valem para 14h–15h.
// Devolve [{ t (início da hora, em ms), prob (%), mm, codigo (WMO) }].
export function chuvaDoOpenMeteo(j) {
  const h = j && j.hourly;
  if (!h || !Array.isArray(h.time)) return [];
  return h.time.map((s, i) => ({
    t: s * 1000 - HORA,
    prob: num(h.precipitation_probability ? h.precipitation_probability[i] : null),
    mm: num(h.precipitation ? h.precipitation[i] : null),
    codigo: num(h.weather_code ? h.weather_code[i] : null),
  }));
}

// Dia (AAAA-MM-DD) e hora no horário de Brasília.
export const diaLocal = (t) => new Date(t + FUSO_H * HORA).toISOString().slice(0, 10);
export const horaLocal = (t) => new Date(t + FUSO_H * HORA).getUTCHours();

const fmt1 = (x) => (Math.round(x * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

// Junta as horas chuvosas num período: "perto das 16h" ou "entre 15h e 18h".
function periodo(chuvosas) {
  if (!chuvosas.length) return '';
  const ini = chuvosas[0].hora;
  const fim = chuvosas[chuvosas.length - 1].hora + 1;
  return fim - ini <= 1 ? `perto das ${ini}h` : `entre ${ini}h e ${fim}h`;
}

// serie: [{ t, prob, mm }] (como sai de chuvaDoOpenMeteo). Decide para o dia
// `dia` (padrão: hoje em Brasília). nivel: 'leve' | 'talvez' | 'nao' | 'sem_previsao'.
export function decidirGuardaChuva(serie, { agora = Date.now(), dia = diaLocal(agora), regra = REGRA } = {}) {
  const horas = (serie || [])
    .filter((p) => diaLocal(p.t) === dia)
    .map((p) => ({ hora: horaLocal(p.t), prob: p.prob, mm: p.mm }))
    .filter((h) => h.hora >= regra.inicio && h.hora < regra.fim && (h.prob !== null || h.mm !== null))
    .sort((a, b) => a.hora - b.hora);
  if (horas.length < (regra.fim - regra.inicio) / 2) {
    return {
      nivel: 'sem_previsao', dia, horas,
      titulo: 'Sem previsão de chuva para hoje',
      corpo: 'Não consegui a previsão das próximas horas.',
    };
  }
  const probMax = Math.max(...horas.map((h) => h.prob ?? 0));
  const mmTotal = horas.reduce((s, h) => s + (h.mm ?? 0), 0);
  const chuvosas = horas.filter((h) => (h.prob ?? 0) >= regra.probHoraChuvosa || (h.mm ?? 0) >= regra.mmHoraChuvosa);
  const quando = periodo(chuvosas);
  const nivel = probMax >= regra.probLeve || mmTotal >= regra.mmLeve ? 'leve'
    : probMax >= regra.probTalvez || mmTotal >= regra.mmTalvez ? 'talvez' : 'nao';

  let titulo, corpo;
  if (nivel === 'leve') {
    titulo = 'Leve o guarda-chuva';
    corpo = `Chance de chuva de até ${Math.round(probMax)}% hoje${quando ? `, mais ${quando}` : ''}`
      + `${mmTotal >= 0.5 ? ` (cerca de ${fmt1(mmTotal)} mm no dia)` : ''}.`;
  } else if (nivel === 'talvez') {
    titulo = 'Talvez leve o guarda-chuva';
    corpo = `Chance de chuva de até ${Math.round(probMax)}% hoje${quando ? `, mais ${quando}` : ''}.`;
  } else {
    titulo = 'Sem chuva prevista hoje';
    corpo = `Chance de chuva de no máximo ${Math.round(probMax)}% entre ${regra.inicio}h e ${regra.fim}h.`;
  }
  return {
    nivel, dia, probMax, mmTotal, horas, titulo, corpo,
    inicioChuva: chuvosas.length ? chuvosas[0].hora : null,
    fimChuva: chuvosas.length ? chuvosas[chuvosas.length - 1].hora + 1 : null,
  };
}

// ---------------------------------------------------------------------------
// Chuva chegando (aviso de até 1 hora antes, para recolher a roupa do varal)
// ---------------------------------------------------------------------------
export const REGRA_CHUVA = {
  antecedenciaMin: 60, // avisa quando a hora chuvosa começa em até 60 minutos
  inicio: 6,           // só se a chuva começar entre 6h...
  fim: 23,             // ...e 23h (hora de Brasília)
  probMin: 50,         // hora chuvosa: chance ≥ 50% e ≥ 0,2 mm na hora...
  mmMin: 0.2,
  mmForte: 1,          // ...ou ≥ 1 mm na hora, com qualquer chance
  probTrovoada: 30,    // ...ou trovoada prevista (códigos 95 a 99) com chance ≥ 30%
  horasJuntas: 6,      // junta até 6 horas chuvosas seguidas numa chuva só
};

const ehTrovoada = (c) => c !== null && c !== undefined && c >= 95 && c <= 99;

export function horaChuvosa(p, regra = REGRA_CHUVA) {
  const prob = p.prob ?? 0;
  const mm = p.mm ?? 0;
  return (prob >= regra.probMin && mm >= regra.mmMin) || mm >= regra.mmForte
    || (ehTrovoada(p.codigo) && prob >= regra.probTrovoada);
}

// serie: [{ t, prob, mm, codigo }] (como sai de chuvaDoOpenMeteo).
// Devolve { vai, motivo, inicio, fim (ms), probMax, mmTotal, trovoada,
// titulo, corpo, proximas (as próximas horas, para a tela) }.
// motivo quando não vai: 'sem_previsao' | 'seco' | 'noite'.
export function decidirChuvaChegando(serie, { agora = Date.now(), regra = REGRA_CHUVA } = {}) {
  const horas = (serie || [])
    .filter((p) => p.t + HORA > agora && (p.prob !== null || p.mm !== null))
    .sort((a, b) => a.t - b.t);
  const proximas = horas.slice(0, 12).map((p) => ({ ...p, hora: horaLocal(p.t), chuvosa: horaChuvosa(p, regra) }));
  if (!horas.length || horas[0].t > agora + HORA) return { vai: false, motivo: 'sem_previsao', proximas };
  const limite = agora + regra.antecedenciaMin * MIN;
  const i = horas.findIndex((p) => p.t <= limite && horaChuvosa(p, regra));
  if (i < 0) return { vai: false, motivo: 'seco', proximas };
  let j = i;
  while (j + 1 < horas.length && j - i + 1 < regra.horasJuntas
         && horas[j + 1].t === horas[j].t + HORA && horaChuvosa(horas[j + 1], regra)) j += 1;
  const chuva = horas.slice(i, j + 1);
  const inicio = horas[i].t;
  const fim = horas[j].t + HORA;
  const hIni = horaLocal(Math.max(inicio, agora));
  if (hIni < regra.inicio || hIni >= regra.fim) return { vai: false, motivo: 'noite', inicio, fim, proximas };
  const probMax = Math.max(...chuva.map((p) => p.prob ?? 0));
  const mmTotal = chuva.reduce((s, p) => s + (p.mm ?? 0), 0);
  const trovoada = chuva.some((p) => ehTrovoada(p.codigo));
  const ja = inicio <= agora;
  const quando = ja ? 'Pode chover a qualquer momento' : `A previsão indica chuva a partir das ${horaLocal(inicio)}h`;
  const duracao = chuva.length > 1 ? `, até umas ${horaLocal(fim) % 24}h` : '';
  const titulo = trovoada ? 'Trovoada chegando' : 'Chuva chegando';
  const corpo = `${quando}${duracao} (chance de ${Math.round(probMax)}%${mmTotal >= 0.5 ? `, cerca de ${fmt1(mmTotal)} mm` : ''}).`
    + ' Se tem roupa no varal, é bom recolher. Previsão de modelo, hora a hora.';
  return { vai: true, motivo: ja ? 'agora' : 'em_breve', inicio, fim, probMax, mmTotal, trovoada, titulo, corpo, proximas };
}
