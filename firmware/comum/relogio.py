# Relógio da placa.
#
# O ESP32 liga sem saber que horas são: o relógio começa em 01/01/2000 e só
# fica certo depois de perguntar a hora para a internet (NTP). Este módulo:
#   - acerta o relógio pelo NTP e diz de quanto foi o salto;
#   - converte para segundos desde 1970 (o que o app espera);
#   - mede o tempo desde que a placa ligou (mono), que não pula quando o
#     relógio é acertado.

import time

try:
    import ntptime
except ImportError:  # no computador não existe; os testes colocam um falso
    ntptime = None

# Segundos entre 1970 e a "época" da placa. No ESP32 a época é 2000.
EPOCA = 946684800 if time.gmtime(0)[0] == 2000 else 0

_tempo = time.time            # trocados nos testes
_esperar = time.sleep
_sinc = False
_ultima_sinc = None           # mono() da última sincronização


def _ms():
    if hasattr(time, 'ticks_ms'):
        return time.ticks_ms()
    return int(time.monotonic() * 1000)


def _dif_ms(a, b):
    if hasattr(time, 'ticks_diff'):
        return time.ticks_diff(a, b)
    return a - b


_mono_ms = 0
_ult_ms = _ms()


def mono():
    """Segundos desde que a placa ligou. Basta ser chamado mais de uma vez
    por semana para não se perder na volta do contador interno."""
    global _mono_ms, _ult_ms
    agora = _ms()
    _mono_ms += _dif_ms(agora, _ult_ms)
    _ult_ms = agora
    return _mono_ms / 1000


def agora():
    """Segundos na época da placa. Antes do NTP, conta a partir de 2000."""
    return int(_tempo())


def sincronizado():
    return _sinc


def para_unix(t):
    return int(t) + EPOCA


def agora_unix():
    return para_unix(agora()) if _sinc else None


def sincronizar(servidor='pool.ntp.org', tentativas=3):
    """Acerta o relógio pela internet. Devolve o salto aplicado, em segundos
    (positivo = o relógio andou para a frente), ou None se não conseguiu."""
    global _sinc, _ultima_sinc
    if ntptime is None:
        return None
    ntptime.host = servidor
    ntptime.timeout = 2
    for i in range(tentativas):
        try:
            antes = _tempo()
            ntptime.settime()
            depois = _tempo()
            _sinc = True
            _ultima_sinc = mono()
            return int(depois - antes)
        except Exception:
            _esperar(1)
    return None


def segundos_desde_sinc():
    if _ultima_sinc is None:
        return None
    return mono() - _ultima_sinc


def hora_local(fuso_horas=-3):
    """'14:05:09' no fuso indicado, ou None antes do NTP."""
    u = agora_unix()
    if u is None:
        return None
    s = (u + fuso_horas * 3600) % 86400
    return '%02d:%02d:%02d' % (s // 3600, (s // 60) % 60, s % 60)
