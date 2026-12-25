# Mensagens no console. Aparecem na tela do Thonny quando a placa está no USB.
# Com o relógio acertado, cada linha começa com a hora de Brasília; antes
# disso, com o tempo desde que a placa ligou.

import relogio

FUSO_HORAS = -3


def log(*partes):
    hora = relogio.hora_local(FUSO_HORAS)
    if hora is None:
        hora = '+%ds' % int(relogio.mono())
    print('[%s]' % hora, ' '.join(str(p) for p in partes))
