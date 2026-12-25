// Home Analysis — contas do modo ao vivo (montagem e calibração das placas).
//
// Enquanto a placa está no modo ao vivo, ela manda uma leitura a cada 5
// segundos. Aqui fica o que a tela decide com elas: se cada sensor está
// respondendo e com valor que faz sentido, a dica de fiação quando não está,
// e a estatística da janela de leituras usada na calibração do sensor de solo
// (a mediana ignora um pico isolado; o desvio diz se o sensor já estabilizou).
// Sem dependências: roda no app e nos testes (Node).

export const CALADO_S = 15;       // sem leitura nova há mais disso: sensor (ou placa) calado

// Faixa que faz sentido em casa (fora dela: solda, fio ou sensor no lugar errado).
export const FAIXAS = {
  temperatura: [0, 50], umidade_ar: [5, 100], pressao: [850, 1050], luz: [0, 130000],
  umidade_solo_bruto: [500, 3300], co2: [380, 5000], sinal_wifi: [-92, -20], latencia: [0, 15000], sem_rede: [0, 0],
};

const PINOS = 'SDA no GPIO21, SCL no GPIO22, VIN no 3V3 e GND no GND';
export const DICAS = {
  BME280: `Confira os quatro fios do BME280: ${PINOS}. O endereço dele é 0x76 (ou 0x77 se o pino SDO estiver no 3V3).`,
  BH1750: `O BH1750 divide o mesmo I2C: ${PINOS}. Com o pino ADDR solto ou no GND, o endereço é 0x23.`,
  SCD41: `Confira o SCD41: ${PINOS}. Ele leva uns 5 segundos para dar a primeira medida depois de ligar.`,
  'Capacitivo v1.2': 'Confira o sensor de solo: fio amarelo (AOUT) no pino do config.py (34 ou 35), vermelho no 3V3 e preto no GND.',
  'ESP32 (Wi-Fi)': 'Isto vem da própria placa: se não chega, é a conexão.',
};

const MS = 1000;

// sensor: { grandeza, modelo, ao_vivo: [[t_s, valor, bruto], ...] }
export function situacaoSensor(sensor, agora = Date.now()) {
  const leit = sensor.ao_vivo || [];
  const ult = leit[leit.length - 1];
  const dica = DICAS[sensor.modelo] || '';
  if (!ult) return { estado: 'esperando', texto: 'Esperando a primeira leitura ao vivo', dica };
  const idade = (agora - ult[0] * MS) / MS;
  if (idade > CALADO_S) return { estado: 'calado', texto: `Sem leitura nova há ${Math.round(idade)} s`, dica };
  const solo = sensor.grandeza === 'umidade_solo';
  const v = solo ? ult[2] : ult[1];
  const faixa = FAIXAS[solo ? 'umidade_solo_bruto' : sensor.grandeza];
  if (solo && Number.isFinite(v) && v >= 3300) {
    return { estado: 'estranho', texto: `Leitura bruta ${Math.round(v)}: parece desligado (pino solto)`, dica };
  }
  if (solo && Number.isFinite(v) && v <= 500) {
    return { estado: 'estranho', texto: `Leitura bruta ${Math.round(v)}: curto ou fio no lugar errado`, dica };
  }
  if (faixa && Number.isFinite(v) && (v < faixa[0] || v > faixa[1]) && sensor.grandeza !== 'sem_rede') {
    return { estado: 'estranho', texto: 'Valor fora do esperado em casa: confira a solda e se o sensor está no lugar certo', dica };
  }
  return { estado: 'ok', texto: 'Respondendo', dica: '' };
}

// Estatística de uma janela de leituras (calibração).
export function janela(valores, { desvioMax = 15 } = {}) {
  const v = (valores || []).filter(Number.isFinite).slice().sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, mediana: null, desvio: null, min: null, max: null, estavel: false };
  const mediana = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  const media = v.reduce((s, x) => s + x, 0) / n;
  const desvio = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - media) ** 2, 0) / (n - 1)) : 0;
  return { n, mediana, desvio, min: v[0], max: v[n - 1], estavel: n >= 4 && desvio <= desvioMax };
}

// % de umidade do solo com uma calibração (igual ao banco).
export function umidadeSolo(bruto, seco, molhado) {
  if (!Number.isFinite(bruto) || !(seco - molhado)) return null;
  return Math.round(((seco - bruto) / (seco - molhado)) * 1000) / 10;
}

// Confere um passo da calibração antes de mandar ao banco.
// tipo: 'seco' (no ar) ou 'molhado' (na água). Devolve { ok, motivo }.
export function conferirCalibracao(tipo, valor, outro) {
  if (!Number.isFinite(valor)) return { ok: false, motivo: 'Ainda sem leituras suficientes.' };
  if (tipo === 'seco') {
    if (valor < 2000) return { ok: false, motivo: `${Math.round(valor)} está baixo demais para o sensor no ar (o normal é 2.500 a 3.000). Ele está seco e fora da terra?` };
    if (Number.isFinite(outro) && valor - outro < 300) return { ok: false, motivo: `O seco precisa ficar pelo menos 300 acima do molhado (${Math.round(outro)}).` };
  } else {
    if (valor > 2000) return { ok: false, motivo: `${Math.round(valor)} está alto demais para o sensor na água (o normal é 1.100 a 1.500). A parte lisa está mergulhada até a linha?` };
    if (Number.isFinite(outro) && outro - valor < 300) return { ok: false, motivo: `O molhado precisa ficar pelo menos 300 abaixo do seco (${Math.round(outro)}).` };
  }
  return { ok: true, motivo: '' };
}

// Leituras ao vivo "de mentira" para a demonstração (placa simulada): o
// sensor de solo segue o passo da calibração que a pessoa está fazendo.
export function leiturasDemo(t, { solo = 'terra' } = {}) {
  const r = (a) => Math.sin(t / 7 + a) * 0.5 + Math.sin(t / 3.1 + a * 2) * 0.3;
  const bruto = solo === 'ar' ? 2785 + 9 * r(1) : solo === 'agua' ? 1268 + 7 * r(2) : 2050 + 12 * r(3);
  return {
    temperatura: 24.6 + 0.05 * r(4), umidade_ar: 61.2 + 0.3 * r(5), pressao: 925.4 + 0.04 * r(6),
    luz: 812 + 6 * r(7), sinal_wifi: Math.round(-61 + 2 * r(8)), latencia: Math.round(1080 + 90 * r(9)), sem_rede: 0,
    umidade_solo_bruto: Math.round(bruto),
  };
}
