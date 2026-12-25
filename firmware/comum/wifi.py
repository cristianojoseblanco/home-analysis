# Wi-Fi do ESP32 (só redes de 2,4 GHz).
# No computador (testes) o módulo network não existe e a rede do sistema vale.

import time

try:
    import network
except ImportError:
    network = None

NOME_NA_REDE = 'home-analysis'
_wlan = None


def _iface():
    global _wlan
    if _wlan is None and network is not None:
        _wlan = network.WLAN(network.STA_IF)
    return _wlan


def conectado():
    w = _iface()
    if w is None:
        return True
    return w.isconnected()


def conectar(rede, senha, espera_s=20, alimentar=None):
    """Conecta e espera até espera_s segundos. Devolve True se conectou."""
    w = _iface()
    if w is None or w.isconnected():
        return True
    w.active(True)
    try:
        network.hostname(NOME_NA_REDE)
    except Exception:
        pass
    try:
        w.connect(rede, senha)
    except OSError:
        pass  # já estava tentando conectar
    passos = int(espera_s * 4)
    for i in range(passos):
        if w.isconnected():
            return True
        if alimentar is not None:
            alimentar()
        time.sleep(0.25)
    try:
        w.disconnect()
    except Exception:
        pass
    return False


def sinal():
    """Força do sinal em dBm (-50 é ótimo, -80 é fraco), ou None."""
    w = _iface()
    if w is None:
        return None
    try:
        return w.status('rssi')
    except Exception:
        return None


def endereco():
    w = _iface()
    if w is None:
        return None
    try:
        return w.ifconfig()[0]
    except Exception:
        return None
