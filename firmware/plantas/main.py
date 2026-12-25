# Placa das plantas: começa sozinha quando recebe energia.
# Para mexer nos arquivos pelo Thonny, aperte Stop logo depois de ligar.

import time

from registro import log

log('Placa das plantas ligando (Stop no Thonny em até 3 s para não iniciar).')
time.sleep(3)

import config

try:
    import secrets
except ImportError:
    secrets = None

if secrets is None or not getattr(secrets, 'TOKEN', ''):
    log('Falta o secrets.py com o Wi-Fi e o token. Preencha o secrets_exemplo.py e salve na placa como secrets.py.')
else:
    from ciclo import Ciclo
    from led import Led
    from sensores import Sensores

    Ciclo(config, secrets, Sensores(config), led=Led(config.PINO_LED)).rodar()
