# Sensor de solo capacitivo no conversor analógico do ESP32.
#
# Devolve a leitura bruta de 12 bits (0 a 4095): o app converte para % com a
# calibração de cada sensor. Quanto mais molhado, menor o número.
# Cada leitura é a média aparada de 64 amostras: jogando fora o quarto mais
# baixo e o mais alto, o ruído do conversor do ESP32 quase some.

import time

try:
    from machine import ADC, Pin
except ImportError:
    ADC = Pin = None


def abrir(pino):
    adc = ADC(Pin(pino))
    atenuacao = getattr(ADC, 'ATTN_11DB', None)
    if atenuacao is not None:
        adc.atten(atenuacao)  # faixa de 0 a ~3,1 V
    return adc


def media_aparada(valores):
    xs = sorted(valores)
    q = len(xs) // 4
    meio = xs[q:len(xs) - q] or xs
    return int(sum(meio) / len(meio) + 0.5)


def ler(adc, amostras=64):
    xs = []
    for i in range(amostras):
        xs.append(adc.read_u16() >> 4)
        time.sleep(0.0005)
    return media_aparada(xs)
