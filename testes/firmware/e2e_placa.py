# Ponta a ponta: o firmware da placa das plantas, com sensores falsos, mandando
# para um banco de verdade (PostgREST local com o SQL 011). Roda igual no
# CPython e no MicroPython do computador, para pegar diferenças entre os dois.
#
#   python3 testes/firmware/e2e_placa.py <url_rest> <token> [dias] [lib_requests]
#   micropython testes/firmware/e2e_placa.py <url_rest> <token> [dias] [lib_requests]
#
# Simula `dias` de leituras a cada 10 minutos terminando agora, com uma queda
# de internet no meio, e imprime um resumo em JSON na última linha.

import sys

AQUI = __file__.rsplit('/', 1)[0] if '/' in __file__ else '.'
RAIZ = AQUI + '/../..'
URL, TOKEN = sys.argv[1], sys.argv[2]
DIAS = float(sys.argv[3]) if len(sys.argv) > 3 else 2
if len(sys.argv) > 4:
    sys.path.insert(0, sys.argv[4])
for pasta in (RAIZ + '/firmware/plantas', RAIZ + '/firmware/comum', AQUI + '/falsos'):
    sys.path.insert(0, pasta)

import machine  # o falso (falsos/machine.py vem antes do embutido, nos dois interpretadores)

import json
import time

import relogio
import ciclo as ciclo_mod
from ciclo import Ciclo
from fila import Fila

import config
from sensores import Sensores
import bh1750
import bme280
import solo


class _SemEspera:  # os sensores falsos respondem na hora
    @staticmethod
    def sleep(s):
        pass


for _m in (bh1750, bme280, solo):
    _m.time = _SemEspera

PASSO = 600
n_ciclos = int(DIAS * 86400 // PASSO)
agora = int(time.time())
inicio = (agora - n_ciclos * PASSO) // PASSO * PASSO + 5


class Relogio:
    t = float(inicio)
    ms = 0


def andar(s):
    Relogio.t += s
    Relogio.ms += int(s * 1000)


relogio._tempo = lambda: Relogio.t
relogio._ms = lambda: Relogio.ms
relogio._dif_ms = lambda a, b: a - b
relogio._ult_ms = 0
relogio._mono_ms = 0
relogio._esperar = lambda s: None


class Cfg:
    pass


cfg = Cfg()
for k in dir(config):
    if k.isupper():
        setattr(cfg, k, getattr(config, k))
cfg.URL_REST = URL
cfg.WATCHDOG_APOS_MIN = 0
cfg.REINICIAR_A_CADA_H = 0


class Segredos:
    WIFI_REDE = 'casa'
    WIFI_SENHA = 'x'


Segredos.TOKEN = TOKEN
arquivo_fila = '/tmp/e2e_fila_%s.jsonl' % sys.implementation.name
f = Fila(arquivo_fila)
f.limpar()
sens = Sensores(cfg)
c = Ciclo(cfg, Segredos, sens, fila=f, dormir=andar)
machine.AMBIENTE['ruido_solo'] = 25

queda = (n_ciclos // 2, n_ciclos // 2 + 30)  # 5 horas sem internet no meio
url_boa = c.cliente.url
maior_fila = 0
for i in range(n_ciclos):
    # o "tempo" muda devagar: temperatura, luz e solo variam ao longo dos dias
    machine.AMBIENTE['adc_t'] = 505000 + (i * 37) % 30000
    machine.AMBIENTE['lux'] = float((i * 997) % 52000)
    machine.AMBIENTE['solo'][34] = 2700 - (i % 144) * 3
    machine.AMBIENTE['solo'][35] = 2500 - (i % 100) * 4
    c.cliente.url = 'http://127.0.0.1:9/rpc/' if queda[0] <= i < queda[1] else url_boa
    c.rodar(1)
    if len(f) > maior_fila:
        maior_fila = len(f)

print(json.dumps({
    'interpretador': sys.implementation.name,
    'ciclos': n_ciclos,
    'entregues': c.entregues,
    'fila_no_fim': len(f),
    'maior_fila': maior_fila,
    'estado': c.estado,
    'inicio': inicio,
    'fim': int(Relogio.t),
}))
