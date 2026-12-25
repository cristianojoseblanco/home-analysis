# Sensores da placa das plantas: BME280 (ar), BH1750 (luz) e um sensor de solo por vaso.
#
# Se um sensor some (fio solto, solda ruim), os outros continuam valendo, e a
# cada leitura a placa procura de novo o que faltou.

from machine import I2C, Pin

import solo
from bh1750 import BH1750
from bme280 import BME280
from registro import log

try:
    from machine import SoftI2C
except ImportError:
    SoftI2C = None


class Sensores:
    def __init__(self, cfg):
        self.cfg = cfg
        self.i2c = self._abrir_i2c()
        self.ar = None
        self.luz = None
        self.achados = []
        self._avisados = set()
        self.solos = {}
        for chave in cfg.SOLO:
            pino = cfg.SOLO[chave]
            try:
                self.solos[chave] = solo.abrir(pino)
            except Exception as e:
                log('O pino %d (%s) não abriu como analógico: %r' % (pino, chave, e))
        self.procurar()

    def _abrir_i2c(self):
        scl, sda = Pin(self.cfg.PINO_SCL), Pin(self.cfg.PINO_SDA)
        try:
            return I2C(0, scl=scl, sda=sda, freq=100000)
        except Exception:
            if SoftI2C is None:
                raise
            return SoftI2C(scl=scl, sda=sda, freq=100000)

    def procurar(self):
        try:
            self.achados = self.i2c.scan()
        except Exception as e:
            self.achados = []
            self._avisar('i2c', 'O I2C não respondeu: %r' % (e,))
        if self.ar is None:
            for end in BME280.ENDERECOS:
                if end in self.achados:
                    try:
                        self.ar = BME280(self.i2c, end)
                        log('%s encontrado no endereço 0x%02x.' % (self.ar.modelo, end))
                        if self.ar.modelo == 'BMP280':
                            log('É um BMP280: mede temperatura e pressão, mas não umidade.')
                        break
                    except Exception as e:
                        self._avisar('ar%d' % end, 'Algo em 0x%02x, mas não respondeu como BME280: %r' % (end, e))
            if self.ar is None:
                self._avisar('sem-ar', 'BME280 não encontrado no I2C (endereços 0x76 e 0x77).')
        if self.luz is None:
            for end in BH1750.ENDERECOS:
                if end in self.achados:
                    try:
                        self.luz = BH1750(self.i2c, end)
                        log('BH1750 encontrado no endereço 0x%02x.' % end)
                        break
                    except Exception as e:
                        self._avisar('luz%d' % end, 'Algo em 0x%02x, mas não respondeu como BH1750: %r' % (end, e))
            if self.luz is None:
                self._avisar('sem-luz', 'BH1750 não encontrado no I2C (endereços 0x23 e 0x5C).')
        return self.achados

    def chaves(self):
        c = set(self.solos)
        for k in ('temp', 'umid', 'press', 'luz'):
            c.add(k)
        return c

    def ler(self):
        if self.ar is None or self.luz is None:
            self.procurar()
        v = {}
        if self.ar is not None:
            try:
                t, p, h = self.ar.ler()
                v['temp'] = round(t, 2)
                v['press'] = round(p, 2)
                if h is not None:
                    v['umid'] = round(h, 1)
            except Exception as e:
                log('O BME280 parou de responder (%r); procuro de novo na próxima leitura.' % (e,))
                self.ar = None
                self._avisados.discard('sem-ar')
        if self.luz is not None:
            try:
                v['luz'] = round(self.luz.ler(), 1)
            except Exception as e:
                log('O BH1750 parou de responder (%r); procuro de novo na próxima leitura.' % (e,))
                self.luz = None
                self._avisados.discard('sem-luz')
        for chave in self.solos:
            try:
                bruto = solo.ler(self.solos[chave], self.cfg.AMOSTRAS_SOLO)
            except Exception as e:
                log('Falha no sensor %s: %r' % (chave, e))
                continue
            if bruto <= 0 or bruto >= 4095:
                self._avisar('limite-' + chave, 'O %s está no limite (%d): fio solto ou sensor sem energia?' % (chave, bruto))
            v[chave] = bruto
        return v

    def _avisar(self, chave, mensagem):
        if chave not in self._avisados:
            self._avisados.add(chave)
            log(mensagem)
