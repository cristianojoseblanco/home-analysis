// Lembrete de guarda-chuva: decide pela previsão de chuva do Open-Meteo.
// O mesmo arquivo roda no app (página do guarda-chuva) e na função de
// avisos do Supabase (cópia idêntica em supabase/functions/notificar/; um
// teste confere que as duas não se separam). Sem dependências.

const HORA = 3600000;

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
    hourly: 'precipitation_probability,precipitation',
    forecast_days: '3', timeformat: 'unixtime', timezone: 'GMT',
  });
  return `${base}?${p}`;
}

const num = (v) => (Number.isFinite(v) ? v : null);

// No Open-Meteo, a chance e a chuva marcadas às 15h valem para 14h–15h.
// Devolve [{ t (início da hora, em ms), prob (%), mm }].
export function chuvaDoOpenMeteo(j) {
  const h = j && j.hourly;
  if (!h || !Array.isArray(h.time)) return [];
  return h.time.map((s, i) => ({
    t: s * 1000 - HORA,
    prob: num(h.precipitation_probability ? h.precipitation_probability[i] : null),
    mm: num(h.precipitation ? h.precipitation[i] : null),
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
