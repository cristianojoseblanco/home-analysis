# BH1750 (luz, em lux), pelo I2C.
#
# Mede em alta resolução (1 lux). Se a leitura saturar, o que acontece com sol
# direto, mede de novo com a sensibilidade mínima do sensor: assim a faixa vai
# de 0 até cerca de 120 mil lux.

import time

MT_PADRAO = 69   # sensibilidade de fábrica
MT_MINIMO = 31   # menor sensibilidade permitida


def lux(bruto, mt=MT_PADRAO):
    """Conversão do datasheet: lux = contagem / 1,2, corrigida pela sensibilidade."""
    return bruto / 1.2 * (MT_PADRAO / mt)


class BH1750:
    ENDERECOS = (0x23, 0x5C)
    LIGAR = 0x01
    ZERAR = 0x07
    UMA_VEZ_ALTA = 0x20  # mede uma vez em alta resolução e volta a dormir

    def __init__(self, i2c, endereco=0x23):
        self.i2c = i2c
        self.end = endereco
        self._cmd(self.LIGAR)
        self._cmd(self.ZERAR)
        self.mt = None

    def _cmd(self, c):
        self.i2c.writeto(self.end, bytes([c]))

    def _sensibilidade(self, mt):
        if mt != self.mt:
            self._cmd(0x40 | (mt >> 5))
            self._cmd(0x60 | (mt & 0x1F))
            self.mt = mt

    def _medir(self, mt):
        self._sensibilidade(mt)
        self._cmd(self.LIGAR)
        self._cmd(self.UMA_VEZ_ALTA)
        time.sleep((180 * mt / MT_PADRAO + 20) / 1000)  # pior caso do datasheet + folga
        d = self.i2c.readfrom(self.end, 2)
        return (d[0] << 8) | d[1]

    def ler(self):
        bruto = self._medir(MT_PADRAO)
        if bruto < 65000:
            return lux(bruto, MT_PADRAO)
        return lux(self._medir(MT_MINIMO), MT_MINIMO)
