# Teste dos sensores, sem Wi-Fi e sem mandar nada para o app.
# Rode no Thonny (F5) e pare com o botão Stop.

import time

import config
from sensores import Sensores

NOMES = {
    0x23: 'BH1750 (luz)',
    0x5C: 'BH1750 (luz)',
    0x76: 'BME280 ou BMP280 (ar)',
    0x77: 'BME280 ou BMP280 (ar)',
}

print('Procurando sensores no I2C (SDA no pino %d, SCL no %d)...' % (config.PINO_SDA, config.PINO_SCL))
s = Sensores(config)
if s.achados:
    for e in s.achados:
        print('  0x%02x  %s' % (e, NOMES.get(e, 'desconhecido')))
else:
    print('  Nada encontrado. Confira os fios SDA e SCL, o 3V3 e o GND (guia, Parte 3).')
print('Solo: ' + ', '.join('%s no pino %d' % (k, config.SOLO[k]) for k in config.SOLO))
print('Testes rápidos: sopre no BME280, cubra o BH1750, ponha o sensor de solo na água.')
print()

while True:
    v = s.ler()
    partes = []
    if 'temp' in v:
        partes.append('%.1f °C' % v['temp'])
    if 'umid' in v:
        partes.append('umidade %.0f%%' % v['umid'])
    if 'press' in v:
        partes.append('%.1f hPa' % v['press'])
    if 'luz' in v:
        partes.append('luz %.0f lx' % v['luz'])
    for k in config.SOLO:
        if k in v:
            partes.append('%s %d' % (k, v[k]))
    print(' · '.join(partes) if partes else 'nenhum sensor respondeu')
    time.sleep(2)
