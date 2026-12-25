# Hardware falso para testar o firmware fora da placa (CPython e MicroPython do
# computador). Imita o barramento I2C com um BME280 e um BH1750 de mentira, os
# pinos analógicos dos sensores de solo, a luz da placa e o watchdog.
#
# O "ambiente" abaixo é o que os sensores falsos medem; os testes mudam esses
# valores para ver o firmware reagir.

AMBIENTE = {
    'chip_ar': 0x60,          # 0x60 = BME280, 0x58 = BMP280
    'tem_ar': True,
    'tem_luz': True,
    'end_ar': 0x76,
    'end_luz': 0x23,
    'adc_t': 519888,          # exemplo do datasheet (25,08 °C)
    'adc_p': 415148,          # exemplo do datasheet (1006,53 hPa)
    'adc_h': 30000,
    'lux': 812.0,
    'solo': {34: 2780, 35: 2410},
    'ruido_solo': 0,
    'falha_ar': False,
}

# Calibração do exemplo do datasheet do BMP280 + umidade típica de um BME280.
CALIB = {
    'T1': 27504, 'T2': 26435, 'T3': -1000,
    'P1': 36477, 'P2': -10685, 'P3': 3024, 'P4': 2855, 'P5': 140, 'P6': -7,
    'P7': 15500, 'P8': -14600, 'P9': 6000,
    'H1': 75, 'H2': 362, 'H3': 0, 'H4': 313, 'H5': 50, 'H6': 30,
}

reinicios = []


def _le16(v):
    v &= 0xFFFF
    return [v & 0xFF, v >> 8]


def bytes_calibracao(c):
    b = []
    for k in ('T1', 'T2', 'T3', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'):
        b += _le16(c[k])
    h4, h5 = c['H4'] & 0xFFF, c['H5'] & 0xFFF
    e1 = _le16(c['H2']) + [c['H3'] & 0xFF, h4 >> 4, (h4 & 0x0F) | ((h5 & 0x0F) << 4), h5 >> 4, c['H6'] & 0xFF]
    return bytes(b), bytes([c['H1'] & 0xFF]), bytes(e1)


class _ArFalso:
    def __init__(self):
        self.regs = {}
        self.escritas = []
        cal, h1, e1 = bytes_calibracao(CALIB)
        for i in range(24):
            self.regs[0x88 + i] = cal[i]
        self.regs[0xA1] = h1[0]
        for i in range(7):
            self.regs[0xE1 + i] = e1[i]
        self.regs[0xF3] = 0

    def ler(self, reg, n):
        if AMBIENTE['falha_ar']:
            raise OSError(19)  # ENODEV
        self.regs[0xD0] = AMBIENTE['chip_ar']
        return bytes([self.regs.get(reg + i, 0) for i in range(n)])

    def escrever(self, reg, dados):
        if AMBIENTE['falha_ar']:
            raise OSError(19)
        self.escritas.append((reg, dados[0]))
        if reg == 0xF4 and (dados[0] & 0x03) == 0x01:  # modo forçado: mede
            p, t, h = AMBIENTE['adc_p'], AMBIENTE['adc_t'], AMBIENTE['adc_h']
            vals = [p >> 12, (p >> 4) & 0xFF, (p & 0x0F) << 4, t >> 12, (t >> 4) & 0xFF, (t & 0x0F) << 4, h >> 8, h & 0xFF]
            for i in range(8):
                self.regs[0xF7 + i] = vals[i]


class _LuzFalsa:
    def __init__(self):
        self.mt = 69
        self.comandos = []
        self.contagem = 0

    def comando(self, c):
        self.comandos.append(c)
        if c & 0xF8 == 0x40:
            self.mt = (self.mt & 0x1F) | ((c & 0x07) << 5)
        elif c & 0xE0 == 0x60:
            self.mt = (self.mt & 0xE0) | (c & 0x1F)
        elif c in (0x20, 0x21, 0x23, 0x10, 0x11, 0x13):
            self.contagem = min(65535, int(AMBIENTE['lux'] * 1.2 * self.mt / 69 + 0.5))

    def ler(self, n):
        return bytes([self.contagem >> 8, self.contagem & 0xFF])


_ar = None
_luz = None


def dispositivos():
    """(ar, luz) falsos atuais, para os testes olharem por dentro."""
    return _ar, _luz


def reiniciar_dispositivos():
    global _ar, _luz
    _ar = _ArFalso()
    _luz = _LuzFalsa()


reiniciar_dispositivos()


class Pin:
    IN = 0
    OUT = 1

    def __init__(self, numero, modo=None, *args, **kwargs):
        self.numero = numero
        self.modo = modo
        self._v = 0

    def value(self, v=None):
        if v is None:
            return self._v
        self._v = v


class ADC:
    ATTN_0DB = 0
    ATTN_11DB = 3

    def __init__(self, pino, *args, **kwargs):
        self.pino = pino.numero
        self.atenuacao = None
        self._n = 0

    def atten(self, a):
        self.atenuacao = a

    def read_u16(self):
        self._n += 1
        bruto = AMBIENTE['solo'].get(self.pino, 0)
        r = AMBIENTE['ruido_solo']
        if r:
            # ruído determinístico, com picos de vez em quando
            bruto += ((self._n * 7919) % (2 * r + 1)) - r
            if self._n % 17 == 0:
                bruto += 900
        bruto = max(0, min(4095, bruto))
        return bruto << 4


class I2C:
    def __init__(self, *args, **kwargs):
        pass

    def scan(self):
        achados = []
        if AMBIENTE['tem_luz']:
            achados.append(AMBIENTE['end_luz'])
        if AMBIENTE['tem_ar']:
            achados.append(AMBIENTE['end_ar'])
        return achados

    def _alvo(self, end):
        if AMBIENTE['tem_ar'] and end == AMBIENTE['end_ar']:
            return 'ar'
        if AMBIENTE['tem_luz'] and end == AMBIENTE['end_luz']:
            return 'luz'
        raise OSError(19)

    def readfrom_mem(self, end, reg, n):
        if self._alvo(end) != 'ar':
            raise OSError(19)
        return _ar.ler(reg, n)

    def writeto_mem(self, end, reg, dados):
        if self._alvo(end) != 'ar':
            raise OSError(19)
        _ar.escrever(reg, dados)

    def writeto(self, end, dados):
        if self._alvo(end) != 'luz':
            raise OSError(19)
        for c in dados:
            _luz.comando(c)

    def readfrom(self, end, n):
        if self._alvo(end) != 'luz':
            raise OSError(19)
        return _luz.ler(n)


SoftI2C = I2C


class WDT:
    def __init__(self, timeout=5000, **kwargs):
        self.timeout = timeout
        self.alimentado = 0

    def feed(self):
        self.alimentado += 1


class Reinicio(Exception):
    pass


def reset():
    reinicios.append(1)
    raise Reinicio()
