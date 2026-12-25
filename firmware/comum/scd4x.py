# Sensor de CO₂ Sensirion SCD40/SCD41 (I2C, endereço 0x62).
#
# O SCD4x mede CO₂ de verdade (por absorção de infravermelho, "fotoacústico"),
# não "CO₂ equivalente" como os sensores baratos de gás. No modo periódico
# ele faz uma medida a cada 5 segundos sozinho; a placa só lê a última.
#
# Conversa: cada comando são 2 bytes (mais significativo primeiro). Cada
# palavra de dados (16 bits) vem seguida de um CRC-8 (polinômio 0x31, começa
# em 0xFF). Datasheet: "SCD4x — Breaking the size barrier in CO₂ sensing".
#
# Conversões:
#   CO₂ (ppm)          = palavra
#   temperatura (°C)   = -45 + 175 × palavra / 65535
#   umidade (%)        = 100 × palavra / 65535
#
# Calibração: com a autocalibração ligada (padrão), o sensor assume que vê ar
# de fora (~420 ppm) pelo menos uma vez por semana: abrir a janela do quarto
# de vez em quando basta. Para calibrar na hora: deixe 3 minutos ao ar livre
# medindo e use recalibrar(420).

import time

try:
    dormir_ms = time.sleep_ms
except AttributeError:  # no computador (testes)
    def dormir_ms(ms):
        time.sleep(ms / 1000)

ENDERECO = 0x62

INICIAR = 0x21B1           # modo periódico: uma medida a cada 5 s
LER = 0xEC05
PARAR = 0x3F86             # espera 500 ms depois
PRONTO = 0xE4B8
SERIAL = 0x3682
ALTITUDE = 0x2427          # só parado
PRESSAO = 0xE000           # pode no modo periódico
OFFSET_T = 0x241D          # só parado
RECALIBRAR = 0x362F        # só parado; espera 400 ms
AUTOCALIBRACAO = 0x2416    # só parado
REINICIAR = 0x3646         # só parado; espera 30 ms


class ErroCRC(OSError):
    pass


def crc8(dados):
    """CRC-8 da Sensirion: polinômio 0x31, começa em 0xFF (crc8(b'\\xbe\\xef') == 0x92)."""
    crc = 0xFF
    for b in dados:
        crc ^= b
        for _ in range(8):
            crc = ((crc << 1) ^ 0x31) & 0xFF if crc & 0x80 else (crc << 1) & 0xFF
    return crc


def para_temperatura(palavra):
    return -45 + 175 * palavra / 65535


def para_umidade(palavra):
    return 100 * palavra / 65535


class SCD4x:
    def __init__(self, i2c, endereco=ENDERECO):
        self.i2c = i2c
        self.end = endereco
        self.medindo = False

    # ------------------------------------------------------------------ baixo nível
    def _comando(self, cmd, palavra=None, espera_ms=1):
        b = bytearray([cmd >> 8, cmd & 0xFF])
        if palavra is not None:
            d = bytes([(palavra >> 8) & 0xFF, palavra & 0xFF])
            b += d + bytes([crc8(d)])
        self.i2c.writeto(self.end, b)
        if espera_ms:
            dormir_ms(espera_ms)

    def _ler(self, cmd, n, espera_ms=1):
        """Manda o comando e lê n palavras, conferindo o CRC de cada uma."""
        self._comando(cmd, espera_ms=espera_ms)
        dados = self.i2c.readfrom(self.end, 3 * n)
        palavras = []
        for i in range(n):
            par = dados[3 * i:3 * i + 2]
            if crc8(par) != dados[3 * i + 2]:
                raise ErroCRC('SCD4x: CRC errado (fio ruim ou interferência)')
            palavras.append((par[0] << 8) | par[1])
        return palavras

    # ------------------------------------------------------------------ comandos
    def parar(self):
        self._comando(PARAR, espera_ms=500)
        self.medindo = False

    def iniciar(self):
        self._comando(INICIAR)
        self.medindo = True

    def pronto(self):
        """Tem medida nova esperando? (os 11 bits de baixo da resposta ≠ 0)"""
        return (self._ler(PRONTO, 1)[0] & 0x07FF) != 0

    def ler(self):
        """(CO₂ em ppm, temperatura em °C, umidade em %) da última medida."""
        co2, t, u = self._ler(LER, 3)
        return co2, para_temperatura(t), para_umidade(u)

    def serial(self):
        a, b, c = self._ler(SERIAL, 3)
        return (a << 32) | (b << 16) | c

    def definir_altitude(self, metros):
        """Compensa a pressão pela altitude (São Bernardo: ~760 m). Só parado."""
        self._comando(ALTITUDE, max(0, min(3000, int(metros))))

    def definir_pressao(self, hpa):
        """Compensa pela pressão medida agora (mais exato que a altitude)."""
        self._comando(PRESSAO, max(700, min(1200, int(round(hpa)))))

    def definir_offset_temperatura(self, graus):
        """Quanto o sensor esquenta a si mesmo (padrão de fábrica: 4 °C). Só parado."""
        self._comando(OFFSET_T, max(0, min(65535, int(round(graus * 65535 / 175)))))

    def autocalibracao(self, ligada):
        self._comando(AUTOCALIBRACAO, 1 if ligada else 0)

    def recalibrar(self, ppm_alvo=420):
        """Calibração forçada: depois de 3 minutos medindo em ar conhecido (lá fora:
        ~420 ppm). Só parado. Devolve a correção aplicada (ppm) ou None se falhou."""
        self._comando(RECALIBRAR, int(ppm_alvo), espera_ms=400)
        palavra = self._ler_resposta(1)[0]
        if palavra == 0xFFFF:
            return None
        return palavra - 0x8000

    def _ler_resposta(self, n):
        dados = self.i2c.readfrom(self.end, 3 * n)
        palavras = []
        for i in range(n):
            par = dados[3 * i:3 * i + 2]
            if crc8(par) != dados[3 * i + 2]:
                raise ErroCRC('SCD4x: CRC errado')
            palavras.append((par[0] << 8) | par[1])
        return palavras
