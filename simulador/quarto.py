"""Modelo do ar do quarto para o simulador de dados FICTÍCIOS (placa do ar, SCD41).

Um quarto de 30 m³ onde duas pessoas dormem. O CO₂ segue o balanço de massa
de um cômodo bem misturado:

    dC/dt = G·10⁶/V + λ·(C_fora − C)

  C       CO₂ no quarto (ppm)          G   CO₂ que as pessoas soltam (m³/h)
  V       volume do quarto (m³)        λ   trocas de ar por hora (1/h)
  C_fora  CO₂ lá fora (~425 ppm)

Com G e λ constantes num passo de 5 minutos, a solução é exata:

    C(t+Δ) = C_eq + (C(t) − C_eq)·e^(−λΔ),   C_eq = C_fora + G·10⁶/(λ·V)

Uma pessoa dormindo solta ~13 L/h de CO₂; acordada e parada, ~19 L/h. Com
duas pessoas e tudo fechado (λ ≈ 0,5/h), o quarto passa de 2.000 ppm de
madrugada; com a porta aberta (λ ≈ 2/h) fica perto de 850 ppm. Toda noite
sorteia se a porta e a janela ficam abertas (no verão, a janela mais vezes).
A umidade sobe com a respiração (~40 g/h de vapor por pessoa), amortecida
pelas paredes e pela roupa de cama, e a temperatura do quarto acompanha a de
fora devagar.

A casa é uma só: as faltas de energia e de internet são as mesmas da placa
das plantas (vêm do mesmo modelo.Simulador), e a placa do ar guarda e manda
depois o que mediu sem internet, como o firmware.

Determinístico: a mesma semente dá sempre os mesmos valores para os mesmos
instantes. Só usa a biblioteca padrão do Python.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass
from datetime import datetime

import modelo

PASSO_S = 300                # a placa do ar lê a cada 5 minutos
VOLUME_M3 = 30.0             # quarto de ~12 m² com pé-direito de 2,5 m
C_FORA = 425.0               # ar de fora numa cidade grande (ppm)
CO2_DORMINDO = 0.013         # m³/h por pessoa dormindo (~13 L/h)
CO2_ACORDADO = 0.019         # m³/h por pessoa acordada e parada
VAPOR_G_H = 40.0             # g/h de vapor de água por pessoa
AMORTECIMENTO = 0.35         # parede, colchão e roupa de cama seguram parte do vapor
ESCALA_VAPOR = 1.0


@dataclass(frozen=True)
class Noite:
    """O que acontece no quarto entre um dia e o seguinte (sorteado por dia)."""
    entra: float          # hora em que as pessoas vão para o quarto (ex.: 22,4)
    dorme: float          # hora em que dormem (≥ entra)
    acorda: float         # hora em que acordam, no dia seguinte (ex.: 6,9)
    sai: float            # hora em que saem do quarto, no dia seguinte
    regime: str           # 'fechado' | 'porta' | 'janela'
    trocas: float         # λ da noite (1/h)
    arejar: bool          # abre a janela de manhã para arejar
    tarde: tuple | None   # (início, fim) de alguém à tarde no quarto, ou None


def sortear_noite(rng: random.Random, inicio_dia: float) -> Noite:
    local = datetime.fromtimestamp(inicio_dia, modelo.FUSO)
    amanha_fim_de_semana = (local.weekday() + 1) % 7 >= 5
    verao = local.month in (12, 1, 2, 3)
    entra = rng.uniform(21.5, 23.2)
    dorme = entra + rng.uniform(0.3, 1.4)
    acorda = rng.uniform(7.8, 9.4) if amanha_fim_de_semana else rng.uniform(6.5, 7.3)
    sai = acorda + rng.uniform(0.1, 0.6)
    p_janela = 0.40 if verao else 0.20
    x = rng.random()
    if x < p_janela:
        regime, trocas = 'janela', rng.uniform(3.0, 6.0)
    elif x < p_janela + 0.25:
        regime, trocas = 'porta', rng.uniform(1.5, 2.5)
    else:
        regime, trocas = 'fechado', rng.uniform(0.35, 0.70)
    arejar = rng.random() < 0.5
    tarde = None
    if rng.random() < 0.30:
        ini = rng.uniform(13.0, 17.5)
        tarde = (ini, ini + rng.uniform(1.0, 3.0))
    return Noite(entra, dorme, acorda, sai, regime, trocas, arejar, tarde)


def umidade_absoluta(t_c: float, ur: float) -> float:
    """g/m³ de vapor no ar."""
    return 216.7 * (ur / 100.0 * modelo.pressao_vapor_sat(t_c)) / (273.15 + t_c)


def ur_de(t_c: float, ua: float) -> float:
    return 100.0 * ua * (273.15 + t_c) / (216.7 * modelo.pressao_vapor_sat(t_c))


class SimuladorQuarto:
    """Anda de 5 em 5 minutos desde modelo.INICIO e devolve os quadros da placa do ar."""

    def __init__(self, semente: int = modelo.SEMENTE):
        self.casa = modelo.Simulador([], semente)        # tempo lá fora, energia e internet
        self.rng_noite = random.Random(f'{semente}-quarto-noite')
        self.rng_sensor = random.Random(f'{semente}-quarto-sensor')
        self.rng_saude = random.Random(f'{semente}-quarto-saude')
        self.noites: list = []
        self.co2 = 520.0
        self.temp = 24.0
        self.ua = 13.0
        self.t_fora = 22.0
        self._casa_passo = None
        self._guardados: list = []
        self._ultimo_ok = float(modelo.INICIO)
        self._latencia = None
        self.t = modelo.INICIO - PASSO_S

    def _noite(self, i: int) -> Noite:
        while len(self.noites) <= i:
            k = len(self.noites)
            self.noites.append(sortear_noite(self.rng_noite, modelo.INICIO + k * 86400))
        return self.noites[i]

    def situacao(self, t: float) -> tuple:
        """(pessoas, dormindo, trocas de ar por hora, regime) no instante t."""
        local = datetime.fromtimestamp(t, modelo.FUSO)
        h = local.hour + local.minute / 60.0
        i = int((t - modelo.INICIO) // 86400)
        hoje, ontem = self._noite(i), self._noite(max(i - 1, 0))
        # madrugada e manhã: ainda é a noite de ontem
        if h < ontem.sai and i > 0:
            if h < ontem.acorda:
                return 2, True, ontem.trocas, ontem.regime
            return 2, False, ontem.trocas, ontem.regime
        if ontem.arejar and i > 0 and ontem.sai <= h < ontem.sai + 0.5:
            return 0, False, 7.0, 'arejando'
        if hoje.tarde and hoje.tarde[0] <= h < hoje.tarde[1]:
            return 1, False, 1.8, 'porta'
        if h >= hoje.entra:
            if h >= hoje.dorme:
                return 2, True, hoje.trocas, hoje.regime
            return 2, False, max(hoje.trocas, 1.2) if hoje.regime != 'fechado' else hoje.trocas, hoje.regime
        return 0, False, 3.0, 'dia'                       # durante o dia a porta fica aberta

    def _passo(self, t: float) -> dict:
        # o tempo lá fora e a rede vêm do modelo da casa (passo de 10 min)
        while self._casa_passo is None or self._casa_passo['instante'] + modelo.PASSO_S <= t:
            self._casa_passo = next(self.casa.ate(self.casa.t + modelo.PASSO_S))
        ex = self._casa_passo['extra']
        self.t_fora += (ex['temp'] - self.t_fora) * (1 - math.exp(-PASSO_S / 7200.0))
        pessoas, dormindo, lam, regime = self.situacao(t)
        dt_h = PASSO_S / 3600.0

        g = pessoas * (CO2_DORMINDO if dormindo else CO2_ACORDADO)
        c_eq = C_FORA + g * 1e6 / (lam * VOLUME_M3)
        self.co2 = c_eq + (self.co2 - c_eq) * math.exp(-lam * dt_h)

        # temperatura: a casa segura uns 2,5 °C acima da média lá fora; gente esquenta
        t_alvo = self.t_fora + 2.5 + (0.9 if pessoas and regime == 'fechado' else 0.4 * pessoas / 2)
        tau_h = 1.0 if regime in ('janela', 'arejando') else 4.0
        self.temp += (t_alvo - self.temp) * (1 - math.exp(-dt_h / tau_h))

        ua_fora = umidade_absoluta(ex['temp'], ex['ur'])
        ua_eq = ua_fora + AMORTECIMENTO * pessoas * VAPOR_G_H / (lam * VOLUME_M3)
        self.ua = ua_eq + (self.ua - ua_eq) * math.exp(-lam * dt_h)
        ur = max(5.0, min(99.0, ur_de(self.temp, self.ua)))

        rs = self.rng_sensor
        v = {
            'co2': int(round(max(380.0, self.co2 + 12.0 + rs.gauss(0, 8.0)))),   # SCD41: ±(50 ppm + 5%)
            'temp': round(self.temp + 0.3 + rs.gauss(0, 0.05), 2),
            'umid': round(max(0.0, min(100.0, ur + rs.gauss(0, 0.3))), 2),
        }
        rh = self.rng_saude
        rssi = -67.0 + rh.gauss(0, 2.0)
        latencia = 1150.0 * math.exp(rh.gauss(0, 0.22))
        extra = {'pessoas': pessoas, 'dormindo': dormindo, 'trocas': lam, 'regime': regime,
                 'co2_real': self.co2, 'energia': ex['energia'], 'internet': ex['internet'], 'wifi': ex['wifi']}
        if not ex['energia']:
            return {'instante': t, 'quadro': None, 'extra': extra}
        t_quadro = int(t) + rh.randint(1, 9)
        v['sem_rede'] = 0 if not self._guardados else int(t_quadro - self._ultimo_ok)
        if ex['wifi']:
            v['sinal_wifi'] = int(round(rssi))
        if self._latencia is not None:
            v['latencia'] = self._latencia
        quadro = {'t': t_quadro, 'v': v, 'entrega': None}
        self._guardados.append(quadro)
        if ex['internet']:
            for q in self._guardados:
                q['entrega'] = t_quadro + 2
            self._guardados = []
            self._ultimo_ok = t_quadro + 2.0
            self._latencia = int(round(latencia))
        return {'instante': t, 'quadro': quadro, 'extra': extra}

    def ate(self, fim: float):
        while self.t + PASSO_S <= fim:
            self.t += PASSO_S
            yield self._passo(self.t)


def quadros_entre(desde: float, ate: float, semente: int = modelo.SEMENTE) -> list:
    """Quadros medidos entre `desde` e `ate` já entregues até `ate` (como modelo.quadros_entre)."""
    sim = SimuladorQuarto(semente)
    medidos = []
    for passo in sim.ate(ate):
        if passo['instante'] >= desde and passo['quadro'] is not None:
            medidos.append(passo['quadro'])
    return [q for q in medidos if q['entrega'] is not None and q['entrega'] <= ate]
