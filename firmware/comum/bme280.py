# BME280 (temperatura, umidade e pressão) e BMP280 (o irmão sem umidade), pelo I2C.
#
# Cada leitura é feita no "modo forçado": o sensor mede uma vez e volta a
# dormir, o que evita que ele se esquente sozinho. As contas de compensação são
# as fórmulas inteiras do datasheet da Bosch (seção 4.2.3): exatas, sem
# depender da precisão do float da placa.

import time


def _u16(b, i):
    return b[i] | (b[i + 1] << 8)


def _s16(b, i):
    v = _u16(b, i)
    return v - 65536 if v > 32767 else v


def _s8(v):
    return v - 256 if v > 127 else v


def _s12(v):
    return v - 4096 if v > 2047 else v


def _div(a, b):
    # divisão inteira que corta em direção ao zero, como no C do datasheet
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b >= 0) else -q


class BME280:
    ENDERECOS = (0x76, 0x77)

    def __init__(self, i2c, endereco=0x76):
        self.i2c = i2c
        self.end = endereco
        chip = self._ler(0xD0, 1)[0]
        if chip == 0x60:
            self.modelo = 'BME280'
        elif chip in (0x56, 0x57, 0x58):
            self.modelo = 'BMP280'
        else:
            raise OSError('chip desconhecido (id 0x%02x)' % chip)
        self._escrever(0xE0, 0xB6)  # reinício por software
        time.sleep(0.01)
        for i in range(20):  # espera a calibração sair da memória interna
            if not (self._ler(0xF3, 1)[0] & 0x01):
                break
            time.sleep(0.005)
        self._ler_calibracao()
        self._escrever(0xF5, 0x00)  # sem filtro

    def _ler(self, reg, n):
        return self.i2c.readfrom_mem(self.end, reg, n)

    def _escrever(self, reg, valor):
        self.i2c.writeto_mem(self.end, reg, bytes([valor]))

    def _ler_calibracao(self):
        c = self._ler(0x88, 24)
        self.T1, self.T2, self.T3 = _u16(c, 0), _s16(c, 2), _s16(c, 4)
        self.P1 = _u16(c, 6)
        self.P2, self.P3, self.P4 = _s16(c, 8), _s16(c, 10), _s16(c, 12)
        self.P5, self.P6, self.P7 = _s16(c, 14), _s16(c, 16), _s16(c, 18)
        self.P8, self.P9 = _s16(c, 20), _s16(c, 22)
        if self.modelo == 'BME280':
            self.H1 = self._ler(0xA1, 1)[0]
            h = self._ler(0xE1, 7)
            self.H2 = _s16(h, 0)
            self.H3 = h[2]
            self.H4 = _s12((h[3] << 4) | (h[4] & 0x0F))
            self.H5 = _s12((h[5] << 4) | (h[4] >> 4))
            self.H6 = _s8(h[6])

    def ler(self):
        """Mede uma vez. Devolve (temperatura °C, pressão hPa, umidade % ou None)."""
        if self.modelo == 'BME280':
            self._escrever(0xF2, 0x01)  # umidade x1 (tem que vir antes do 0xF4)
        self._escrever(0xF4, 0x25)      # temperatura x1, pressão x1, modo forçado
        time.sleep(0.012)
        for i in range(25):
            if not (self._ler(0xF3, 1)[0] & 0x08):
                break
            time.sleep(0.002)
        n = 8 if self.modelo == 'BME280' else 6
        d = self._ler(0xF7, n)
        adc_p = (d[0] << 12) | (d[1] << 4) | (d[2] >> 4)
        adc_t = (d[3] << 12) | (d[4] << 4) | (d[5] >> 4)
        adc_h = ((d[6] << 8) | d[7]) if n == 8 else None
        if adc_t == 0x80000 or adc_p == 0x80000:
            raise OSError('o sensor devolveu uma medida vazia')
        return self.compensar(adc_t, adc_p, adc_h)

    def compensar(self, adc_t, adc_p, adc_h=None):
        t_fine, t_centesimos = self._temperatura(adc_t)
        p = self._pressao(adc_p, t_fine)  # Pa x 256
        h = None
        if adc_h is not None and adc_h != 0x8000 and self.modelo == 'BME280':
            h = self._umidade(adc_h, t_fine) / 1024
        return t_centesimos / 100, p / 25600, h

    def _temperatura(self, adc_t):
        v1 = (((adc_t >> 3) - (self.T1 << 1)) * self.T2) >> 11
        v2 = (((((adc_t >> 4) - self.T1) * ((adc_t >> 4) - self.T1)) >> 12) * self.T3) >> 14
        t_fine = v1 + v2
        return t_fine, (t_fine * 5 + 128) >> 8

    def _pressao(self, adc_p, t_fine):
        v1 = t_fine - 128000
        v2 = v1 * v1 * self.P6
        v2 = v2 + ((v1 * self.P5) << 17)
        v2 = v2 + (self.P4 << 35)
        v1 = ((v1 * v1 * self.P3) >> 8) + ((v1 * self.P2) << 12)
        v1 = (((1 << 47) + v1) * self.P1) >> 33
        if v1 == 0:
            return 0
        p = 1048576 - adc_p
        p = _div(((p << 31) - v2) * 3125, v1)
        v1 = (self.P9 * (p >> 13) * (p >> 13)) >> 25
        v2 = (self.P8 * p) >> 19
        return ((p + v1 + v2) >> 8) + (self.P7 << 4)

    def _umidade(self, adc_h, t_fine):
        v = t_fine - 76800
        v = ((((adc_h << 14) - (self.H4 << 20) - (self.H5 * v)) + 16384) >> 15) * \
            (((((((v * self.H6) >> 10) * (((v * self.H3) >> 11) + 32768)) >> 10) + 2097152) * self.H2 + 8192) >> 14)
        v = v - (((((v >> 15) * (v >> 15)) >> 7) * self.H1) >> 4)
        if v < 0:
            v = 0
        if v > 419430400:
            v = 419430400
        return v >> 12  # %UR x 1024
