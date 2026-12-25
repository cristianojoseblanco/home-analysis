# Sensores da placa do ar do quarto: o SCD41 mede CO₂, temperatura e umidade.
#
# O SCD41 fica medindo sozinho a cada 5 segundos; a placa lê a medida mais
# nova a cada intervalo. Se ele some (fio solto, solda ruim), a placa procura
# de novo a cada leitura e avisa uma vez.

from machine import I2C, Pin

from registro import log
from scd4x import ENDERECO, SCD4x, dormir_ms

try:
    from machine import SoftI2C
except ImportError:
    SoftI2C = None


class Sensores:
    def __init__(self, cfg):
        self.cfg = cfg
        self.i2c = self._abrir_i2c()
        self.scd = None
        self._avisados = set()
        self.procurar()

    def _abrir_i2c(self):
        scl, sda = Pin(self.cfg.PINO_SCL), Pin(self.cfg.PINO_SDA)
        try:
            return I2C(0, scl=scl, sda=sda, freq=100000)
        except Exception:
            if SoftI2C is None:
                raise
            return SoftI2C(scl=scl, sda=sda, freq=100000)

    def _avisar(self, chave, msg):
        if chave not in self._avisados:
            self._avisados.add(chave)
            log(msg)

    def procurar(self):
        try:
            achados = self.i2c.scan()
        except Exception as e:
            self._avisar('i2c', 'O I2C não respondeu: %r' % (e,))
            return
        if ENDERECO not in achados:
            self._avisar('scd', 'SCD41 não encontrado no I2C (endereço 0x62). Confira SDA no GPIO21, '
                                'SCL no GPIO22, 3V3 e GND.')
            return
        try:
            s = SCD4x(self.i2c)
            s.parar()                                  # se já media (a placa reiniciou sem desligar)
            serie = s.serial()
            s.definir_altitude(getattr(self.cfg, 'ALTITUDE_M', 760))
            offset = getattr(self.cfg, 'OFFSET_TEMPERATURA_C', None)
            if offset is not None:
                s.definir_offset_temperatura(offset)
            s.iniciar()
            self.scd = s
            self._avisados.discard('scd')
            log('SCD41 encontrado (série %012x): medindo a cada 5 s.' % serie)
        except Exception as e:
            self._avisar('scd_ini', 'O SCD41 respondeu, mas não começou a medir: %r' % (e,))

    def chaves(self):
        return ['co2', 'temp', 'umid']

    def ler(self):
        if self.scd is None:
            self.procurar()
            if self.scd is None:
                return {}
        try:
            for _ in range(28):                        # a primeira medida leva ~5 s depois de ligar
                if self.scd.pronto():
                    break
                dormir_ms(250)
            else:
                self._avisar('lento', 'O SCD41 não teve medida nova em 7 s; uso a última.')
            co2, t, u = self.scd.ler()
        except Exception as e:
            log('O SCD41 parou de responder: %r' % (e,))
            self.scd = None
            return {}
        v = {'temp': round(t, 2), 'umid': round(u, 2)}
        if co2 > 0:                                    # logo depois de ligar ele pode responder 0
            v['co2'] = co2
        return v
