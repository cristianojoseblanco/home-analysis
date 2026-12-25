# Luz azul da placa (pino 2 na maioria das ESP32 DevKit).
#   acesa direto: conectando no Wi-Fi
#   1 piscada: leituras entregues ao app
#   3 piscadas rápidas: deu erro (veja a mensagem no Thonny)

import time

try:
    from machine import Pin
except ImportError:
    Pin = None


class Led:
    def __init__(self, pino=2):
        self.pino = None
        if Pin is not None:
            try:
                self.pino = Pin(pino, Pin.OUT)
            except Exception:
                self.pino = None
        self.desligar()

    def _por(self, valor):
        if self.pino is not None:
            self.pino.value(valor)

    def ligar(self):
        self._por(1)

    def desligar(self):
        self._por(0)

    def piscar(self, vezes=1, ms=90):
        for i in range(vezes):
            self.ligar()
            time.sleep(ms / 1000)
            self.desligar()
            time.sleep(ms / 1000)
