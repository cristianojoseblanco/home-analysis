"""Modelo físico do simulador de dados FICTÍCIOS do Home Analysis.

Finge ser a placa ESP32 das plantas num vaso de varanda em São Bernardo do
Campo: luz pela posição do Sol e pelas nuvens, temperatura, umidade do ar pelo
ponto de orvalho, pressão com maré atmosférica e frentes frias, e o solo de
cada planta secando entre as regas. A rede também é imitada: sem internet a
placa segue medindo, guarda e entrega depois (contando há quanto tempo está
sem falar com o app); sem energia, não mede nada. Junto vão o sinal do Wi-Fi
e o tempo de cada envio, como no firmware.

Tudo é determinístico: a mesma semente gera sempre o mesmo valor para o mesmo
instante. Por isso o simulador pode rodar a cada 15 minutos reenviando as
últimas horas, e o banco simplesmente ignora o que já tem.

Só usa a biblioteca padrão do Python.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

# ---------------------------------------------------------------------------
# Lugar e relógio
# ---------------------------------------------------------------------------
LATITUDE = -23.69          # São Bernardo do Campo
LONGITUDE = -46.56
ALTITUDE_M = 760
FUSO = timezone(timedelta(hours=-3))
PASSO_S = 600              # a placa lê a cada 10 minutos
SEMENTE = 20261224

# A simulação sempre começa aqui e anda passo a passo até o instante pedido.
INICIO = int(datetime(2026, 10, 1, tzinfo=FUSO).timestamp())

# Varanda virada para o nordeste: sol direto de manhã, sombra à tarde.
AZIMUTE_ABERTURA = 45.0
EFICACIA_LM_W = 112.0      # lúmens por watt da luz do dia
P0_HPA = 925.3             # pressão média a 760 m de altitude
BH1750_MAX_LX = 65535.0    # o BH1750 satura aqui no modo padrão


@dataclass(frozen=True)
class ParametrosPlanta:
    """Como o solo de cada vaso se comporta e como as pessoas regam."""
    tau_dias: float              # tempo de secagem com evapotranspiração "normal" (fator 1)
    residual: float              # % que o solo nunca perde (água presa)
    capacidade: float            # % logo depois que a água em excesso escorre
    rega_abaixo: float           # quando o solo passa disso, alguém vai regar...
    espera_dias: tuple           # ...depois de alguns dias (mín, máx)
    rega_ate: tuple              # a rega leva o solo a esta faixa (%)
    inicial: float               # % no começo da simulação
    seco: float                  # leitura bruta do ADC no ar (0%)
    molhado: float               # leitura bruta do ADC na água (100%)


PLANTAS = {
    'cacto': ParametrosPlanta(tau_dias=3.2, residual=6.0, capacidade=68.0, rega_abaixo=18.0,
                              espera_dias=(0.8, 3.5), rega_ate=(86.0, 94.0), inicial=45.0,
                              seco=2780.0, molhado=1290.0),
    'babosa': ParametrosPlanta(tau_dias=4.5, residual=8.0, capacidade=66.0, rega_abaixo=22.0,
                               espera_dias=(0.5, 3.0), rega_ate=(84.0, 92.0), inicial=52.0,
                               seco=2815.0, molhado=1262.0),
    'erva_baleeira': ParametrosPlanta(tau_dias=1.6, residual=10.0, capacidade=72.0, rega_abaixo=40.0,
                                      espera_dias=(0.2, 1.5), rega_ate=(82.0, 90.0), inicial=60.0,
                                      seco=2752.0, molhado=1305.0),
}
PLANTA_GENERICA = ParametrosPlanta(tau_dias=2.5, residual=8.0, capacidade=70.0, rega_abaixo=30.0,
                                   espera_dias=(0.3, 2.0), rega_ate=(84.0, 92.0), inicial=55.0,
                                   seco=2790.0, molhado=1280.0)


def limitar(x: float, a: float, b: float) -> float:
    return a if x < a else b if x > b else x


# ---------------------------------------------------------------------------
# Sol
# ---------------------------------------------------------------------------
def posicao_sol(t: float) -> tuple:
    """Elevação e azimute do Sol (graus) no instante t (segundos desde 1970, UTC).

    Fórmulas de baixa precisão do Almanaque Astronômico (erro < 0,5°),
    suficientes para luz de planta. Azimute medido a partir do norte, no
    sentido horário.
    """
    n = t / 86400.0 - 10957.5                       # dias desde J2000,0
    L = math.radians((280.460 + 0.9856474 * n) % 360)
    g = math.radians((357.528 + 0.9856003 * n) % 360)
    lam = L + math.radians(1.915) * math.sin(g) + math.radians(0.020) * math.sin(2 * g)
    eps = math.radians(23.439 - 0.0000004 * n)
    dec = math.asin(math.sin(eps) * math.sin(lam))
    ra = math.atan2(math.cos(eps) * math.sin(lam), math.cos(lam))
    gmst_h = (18.697374558 + 24.06570982441908 * n) % 24
    H = math.radians(gmst_h * 15 + LONGITUDE) - ra
    phi = math.radians(LATITUDE)
    sen_el = math.sin(phi) * math.sin(dec) + math.cos(phi) * math.cos(dec) * math.cos(H)
    el = math.asin(limitar(sen_el, -1.0, 1.0))
    az = math.atan2(-math.sin(H), math.tan(dec) * math.cos(phi) - math.sin(phi) * math.cos(H))
    return math.degrees(el), math.degrees(az) % 360


def irradiancia(elevacao: float, nebulosidade: float) -> tuple:
    """Irradiância direta normal, difusa e global (W/m²) para a elevação e as nuvens."""
    if elevacao <= 0:
        return 0.0, 0.0, 0.0
    s = math.sin(math.radians(elevacao))
    massa_ar = 1.0 / (s + 0.50572 * (elevacao + 6.07995) ** -1.6364)   # Kasten e Young
    h_km = ALTITUDE_M / 1000
    dni_limpo = 1353 * ((1 - 0.14 * h_km) * 0.7 ** (massa_ar ** 0.678) + 0.14 * h_km)  # Meinel
    dhi_limpo = 0.10 * dni_limpo * s
    ghi_limpo = dni_limpo * s + dhi_limpo
    c = limitar(nebulosidade, 0.0, 1.0)
    ghi = ghi_limpo * (1 - 0.72 * c ** 2.2)                             # nuvens tiram parte da global...
    fracao_difusa = limitar(dhi_limpo / ghi_limpo + 0.85 * c ** 1.2, 0.0, 1.0)  # ...e espalham o resto
    dhi = ghi * fracao_difusa
    dni = (ghi - dhi) / s
    return dni, dhi, ghi


def luz_no_vaso(elevacao: float, azimute: float, dni: float, dhi: float, ghi: float) -> tuple:
    """Iluminância no sensor (lx) e a parte que vem do sol direto.

    Sol direto só entra pela abertura da varanda (lado nordeste) e quando não
    está alto demais (o telhado da varanda bloqueia). O resto é céu visível.
    """
    if elevacao <= 0:
        return 0.0, 0.0
    s = math.sin(math.radians(elevacao))
    abertura = limitar((math.cos(math.radians(azimute - AZIMUTE_ABERTURA)) - 0.05) / 0.45, 0.0, 1.0)
    telhado = limitar((72.0 - elevacao) / 12.0, 0.0, 1.0)
    direta = dni * s * abertura * telhado * 0.55     # parte do sol direto passa entre grade e folhas
    difusa = dhi * 0.28 + ghi * 0.03                  # um quarto do céu visível + reflexo do chão
    return EFICACIA_LM_W * (direta + difusa), EFICACIA_LM_W * direta


# ---------------------------------------------------------------------------
# Ar
# ---------------------------------------------------------------------------
def pressao_vapor_sat(t_c: float) -> float:
    """Pressão de vapor de saturação (hPa), Magnus (Alduchov e Eskridge)."""
    return 6.1094 * math.exp(17.625 * t_c / (t_c + 243.04))


def umidade_relativa(t_c: float, orvalho_c: float) -> float:
    return 100.0 * pressao_vapor_sat(orvalho_c) / pressao_vapor_sat(t_c)


def vpd_kpa(t_c: float, ur: float) -> float:
    """Déficit de pressão de vapor (kPa): quanto o ar "puxa" água da planta."""
    return pressao_vapor_sat(t_c) * (1 - ur / 100.0) / 10.0


def forma_diaria(h_local: float) -> float:
    """Ciclo diário de temperatura entre -1 (6h) e +1 (15h), assimétrico."""
    if 6.0 <= h_local < 15.0:
        return -math.cos(math.pi * (h_local - 6.0) / 9.0)
    x = (h_local - 15.0) % 24.0
    return math.cos(math.pi * x / 15.0)


def efeito_frente(t: float, t_frente: float) -> tuple:
    """Uma frente fria: pressão cai e depois sobe forte; esfria e seca o ar."""
    dh = (t - t_frente) / 3600.0
    if dh < -48 or dh > 240:
        return 0.0, 0.0, 0.0, 0.0
    depois = math.exp(-max(0.0, dh) / 70.0)
    dp = -2.0 * math.exp(-((dh + 10.0) / 9.0) ** 2) + 5.5 / (1 + math.exp(-dh / 7.0)) * depois
    queda = 1 / (1 + math.exp(-dh / 4.0)) * math.exp(-max(0.0, dh) / 45.0)
    dneb = 0.35 * math.exp(-(dh / 6.0) ** 2) - 0.25 * queda
    return dp, -3.2 * queda, -4.5 * queda, dneb


@dataclass
class Dia:
    nebulosidade: float
    chuva: bool
    chuva_inicio_h: float
    chuva_fim_h: float
    anom_temp: float
    anom_orvalho: float
    anom_pressao: float
    lampada: tuple | None        # (liga_h, desliga_h, lx) ou None


# ---------------------------------------------------------------------------
# Solo
# ---------------------------------------------------------------------------
@dataclass
class Solo:
    nome: str
    p: ParametrosPlanta
    theta: float
    rng: random.Random           # regas
    ruido: random.Random         # ruído do sensor deste vaso
    rega_marcada: float | None = None
    regas: list = field(default_factory=list)

    def passo(self, t: float, fator_et: float) -> None:
        dt = PASSO_S
        if self.rega_marcada is not None and t >= self.rega_marcada:
            self.theta = self.rng.uniform(*self.p.rega_ate)
            self.regas.append(t)
            self.rega_marcada = None
            return
        if self.theta > self.p.capacidade:                      # drenagem (gravidade), ~2,5 h
            self.theta -= (self.theta - self.p.capacidade) * (1 - math.exp(-dt / 9000.0))
        self.theta -= (self.theta - self.p.residual) * fator_et * dt / (self.p.tau_dias * 86400.0)
        if self.theta < self.p.rega_abaixo and self.rega_marcada is None:
            self.rega_marcada = self._quando_regar(t)

    def _quando_regar(self, t: float) -> float:
        alvo = t + self.rng.uniform(*self.p.espera_dias) * 86400.0
        dia = datetime.fromtimestamp(alvo, FUSO).replace(hour=0, minute=0, second=0, microsecond=0)
        hora = self.rng.uniform(7.0, 21.0)                       # gente rega de dia
        marcada = dia.timestamp() + hora * 3600.0
        if marcada <= t:
            marcada += 86400.0
        return marcada


# ---------------------------------------------------------------------------
# O simulador
# ---------------------------------------------------------------------------
class Simulador:
    """Anda de 10 em 10 minutos desde INICIO e devolve os quadros da placa.

    Cada parte tem o próprio gerador aleatório (tempo, nuvens, sensores, rede e
    um por planta), então escolher outras plantas não muda o resto.
    """

    def __init__(self, plantas: list, semente: int = SEMENTE):
        self.semente = semente
        self.rng_tempo = random.Random(f'{semente}-tempo')
        self.rng_nuvem = random.Random(f'{semente}-nuvem')
        self.rng_sensor = random.Random(f'{semente}-sensor')
        self.rng_rede = random.Random(f'{semente}-rede')
        self.rng_saude = random.Random(f'{semente}-saude')
        self.solos = [Solo(nome, PLANTAS.get(nome, PLANTA_GENERICA), PLANTAS.get(nome, PLANTA_GENERICA).inicial,
                           random.Random(f'{semente}-solo-{nome}'), random.Random(f'{semente}-ruido-{nome}'))
                      for nome in sorted(set(plantas))]
        self.dias: list = []
        self.frentes: list = []
        self._z_neb = 0.0
        self._a_temp = 0.0
        self._a_orv = 0.0
        self._a_press = 0.0
        self._ou_nuvem = 0.0
        self._calor_caixa = 0.0
        self._frio_chuva = 0.0
        self._fora_ate = 0.0          # sem internet até aqui
        self._wifi_caiu = False       # nessa queda, o roteador também caiu (sem Wi-Fi)?
        self._sem_energia_ate = 0.0   # placa desligada até aqui
        self._religou = False
        self._falando = True          # o último envio deu certo?
        self._ultimo_ok = float(INICIO)
        self._latencia = None         # duração do último envio que deu certo (ms)
        self._guardados: list = []    # quadros esperando a internet voltar
        self.t = INICIO - PASSO_S

    # -- tempo dia a dia ----------------------------------------------------
    def _dia(self, i: int) -> Dia:
        while len(self.dias) <= i:
            k = len(self.dias)
            inicio_dia = INICIO + k * 86400
            doy = datetime.fromtimestamp(inicio_dia, FUSO).timetuple().tm_yday
            verao = math.cos(2 * math.pi * (doy - 15) / 365.25)        # +1 em janeiro, -1 em julho
            r = self.rng_tempo
            self._z_neb = 0.55 * self._z_neb + r.gauss(0, 0.9)
            neb = 1 / (1 + math.exp(-(self._z_neb + 0.80 + 0.35 * verao)))   # verão paulistano: mais nuvens
            p_chuva = limitar(0.15 + 0.70 * (neb - 0.35) / 0.65, 0.03, 0.80) * (0.75 + 0.25 * verao)
            chuva = r.random() < p_chuva
            ini = r.uniform(14.0, 19.0)
            fim = ini + r.uniform(0.5, 3.0)
            self._a_temp = 0.75 * self._a_temp + r.gauss(0, 0.9)
            self._a_orv = 0.70 * self._a_orv + r.gauss(0, 0.8)
            self._a_press = 0.80 * self._a_press + r.gauss(0, 1.4)
            lamp = (r.uniform(18.3, 19.6), r.uniform(22.0, 23.8), r.uniform(60, 110)) if r.random() < 0.85 else None
            if r.random() < 0.045:                                      # frente fria a cada ~3 semanas
                self.frentes.append(inicio_dia + r.uniform(0, 86400))
            self.dias.append(Dia(neb, chuva, ini, fim, self._a_temp, self._a_orv, self._a_press, lamp))
        return self.dias[i]

    def _suave(self, t: float, campo: str) -> float:
        """Interpola um valor diário (centrado ao meio-dia) de forma suave."""
        pos = (t - INICIO) / 86400.0 - 0.5
        i = math.floor(pos)
        f = pos - i
        w = (1 - math.cos(math.pi * f)) / 2
        a = getattr(self._dia(max(i, 0)), campo)
        b = getattr(self._dia(max(i + 1, 0)), campo)
        return a * (1 - w) + b * w

    # -- um passo -----------------------------------------------------------
    def _passo(self, t: float) -> dict:
        local = datetime.fromtimestamp(t, FUSO)
        h_local = local.hour + local.minute / 60.0
        h_solar = ((t / 3600.0) + LONGITUDE / 15.0) % 24.0
        doy = local.timetuple().tm_yday
        i_dia = int((t - INICIO) // 86400)
        dia = self._dia(i_dia)

        dp = dT = dTd = dneb = 0.0
        for tf in self.frentes:
            a, b, c, d = efeito_frente(t, tf)
            dp += a
            dT += b
            dTd += c
            dneb += d

        chovendo = dia.chuva and dia.chuva_inicio_h <= h_local < dia.chuva_fim_h
        perto_chuva = dia.chuva and dia.chuva_inicio_h - 1.5 <= h_local < dia.chuva_fim_h + 1.0

        # nuvens: média do dia + passagem de frente + oscilação de minutos (Ornstein-Uhlenbeck)
        a_ou = math.exp(-PASSO_S / 3600.0)
        self._ou_nuvem = self._ou_nuvem * a_ou + 0.20 * math.sqrt(1 - a_ou ** 2) * self.rng_nuvem.gauss(0, 1)
        neb = self._suave(t, 'nebulosidade') + dneb + self._ou_nuvem + (0.30 if perto_chuva else 0.0)
        neb = 0.97 if chovendo else limitar(neb, 0.0, 1.0)

        el, az = posicao_sol(t)
        dni, dhi, ghi = irradiancia(el, neb)
        lux, lux_direta = luz_no_vaso(el, az, dni, dhi, ghi)
        if dia.lampada and dia.lampada[0] <= h_local < dia.lampada[1]:
            lux += dia.lampada[2]

        # temperatura no sensor (dentro da caixinha, que esquenta no sol)
        clima_t = 20.4 + 2.6 * math.cos(2 * math.pi * (doy - 28) / 365.25)
        amp = 3.4 * (1 - 0.55 * self._suave(t, 'nebulosidade'))
        alvo_caixa = 0.00004 * lux_direta
        self._calor_caixa += (alvo_caixa - self._calor_caixa) * (1 - math.exp(-PASSO_S / 1200.0))
        # a chuva esfria rápido (~20 min) e o ar volta devagar (~1,5 h)
        alvo_chuva = -2.2 if chovendo else 0.0
        tau_chuva = 1200.0 if alvo_chuva < self._frio_chuva else 5400.0
        self._frio_chuva += (alvo_chuva - self._frio_chuva) * (1 - math.exp(-PASSO_S / tau_chuva))
        temp = clima_t + self._suave(t, 'anom_temp') + dT + amp * forma_diaria(h_local) + self._calor_caixa + self._frio_chuva

        orvalho = (15.2 + 2.3 * math.cos(2 * math.pi * (doy - 20) / 365.25) + self._suave(t, 'anom_orvalho')
                   + dTd + (1.0 if perto_chuva else 0.0) + 0.4 * math.sin(2 * math.pi * (h_local - 10) / 24))
        orvalho = min(orvalho, temp - 0.3)
        ur = umidade_relativa(temp, orvalho)

        s2 = 1.05 * math.cos(4 * math.pi * (h_solar - 10.0) / 24.0)      # maré semidiurna: máximos 10h e 22h
        s1 = 0.45 * math.cos(2 * math.pi * (h_solar - 6.0) / 24.0)       # componente diurna
        pressao = P0_HPA + self._suave(t, 'anom_pressao') + dp + s2 + s1

        # evapotranspiração relativa: sol, calor e ar seco puxam a água do vaso
        vpd = vpd_kpa(temp, ur)
        e = lux / EFICACIA_LM_W
        fator = 0.25 + 0.75 * min(1.6, (e / 150.0) ** 0.7) + 0.04 * (temp - 22.0) + 0.20 * (vpd - 1.0)
        fator = limitar(fator, 0.08, 2.2)
        for solo in self.solos:
            solo.passo(t, fator)

        # sensores: ruído sempre sorteado na mesma ordem (determinismo)
        rs = self.rng_sensor
        v = {
            'temp': round(temp + rs.gauss(0, 0.04), 2),
            'umid': round(limitar(ur + rs.gauss(0, 0.3), 0.0, 100.0), 2),
            'press': round(pressao + rs.gauss(0, 0.05), 2),
            'luz': round(min(BH1750_MAX_LX, max(0.0, lux * (1 + rs.gauss(0, 0.01)) + abs(rs.gauss(0, 0.3)))) * 2) / 2,
        }
        for solo in self.solos:
            p, rn = solo.p, solo.ruido
            bruto = p.seco - solo.theta / 100.0 * (p.seco - p.molhado) + 2.2 * (temp - 24.0) + rn.gauss(0, 5.0)
            pico = rn.random() < 0.0015                                  # pico isolado de interferência
            sinal, tamanho = rn.choice((-1, 1)), rn.uniform(35, 80)
            if pico:
                bruto += sinal * tamanho
            v[f'solo_{solo.nome}'] = int(limitar(round(bruto), 0, 4095))

        # rede: quedas de internet (longas e curtas) e atraso de alguns segundos na leitura
        rr = self.rng_rede
        cai_longo = rr.random() < 0.04 / 144
        duracao = rr.uniform(40 * 60, 5 * 3600)
        cai_curto = rr.random() < 0.007
        atraso = rr.randint(1, 14)
        # saúde: energia, Wi-Fi e tempo de envio (sorteados sempre na mesma ordem)
        rh = self.rng_saude
        falta_energia = rh.random() < 0.10 / 144                       # a elétrica da casa: ~1 vez a cada 10 dias
        dur_energia = rh.uniform(10 * 60, 3 * 3600)
        roteador = rh.random() < 0.3                                   # na queda, o roteador também desligou?
        rssi = (-63.0 - 2.0 * math.cos(2 * math.pi * (h_local - 3.0) / 24) + rh.gauss(0, 1.5)
                + (-9.0 if rh.random() < 0.01 else 0.0))               # à noite tem mais interferência
        latencia = 1100.0 * math.exp(rh.gauss(0, 0.22)) * (3.0 if rh.random() < 0.03 else 1.0)
        if cai_longo:
            if t >= self._fora_ate:
                self._wifi_caiu = roteador
            self._fora_ate = max(self._fora_ate, t + duracao)
        if falta_energia:
            self._sem_energia_ate = max(self._sem_energia_ate, t + dur_energia)

        sem_internet = t < self._fora_ate
        extra = {'nebulosidade': neb, 'elevacao_sol': el, 'fator_et': fator, 'ghi': ghi,
                 'temp': temp, 'ur': ur, 'umidade_solo_real': {s.nome: s.theta for s in self.solos},
                 'energia': t >= self._sem_energia_ate, 'internet': not sem_internet,
                 'wifi': not (sem_internet and self._wifi_caiu)}
        if t < self._sem_energia_ate:              # desligada: não mede; ao voltar, reinicia
            self._religou = True
            return {'instante': t, 'quadro': None, 'extra': extra}

        t_quadro = int(t) + atraso
        consegue = not sem_internet and not cai_curto
        if self._religou:                          # acabou de ligar: confere o app antes de medir
            self._religou = False
            self._falando = consegue
            self._ultimo_ok = float(t_quadro)
        v['sem_rede'] = 0 if self._falando else int(t_quadro - self._ultimo_ok)
        if extra['wifi']:
            v['sinal_wifi'] = int(round(rssi))
        if self._latencia is not None:
            v['latencia'] = self._latencia
        quadro = {'t': t_quadro, 'v': v, 'entrega': None}
        self._guardados.append(quadro)
        if consegue:                               # entrega este e tudo o que estava guardado
            lotes = (len(self._guardados) + 47) // 48  # o firmware manda de 48 em 48
            for q in self._guardados:
                q['entrega'] = t_quadro + 2 * lotes
            self._guardados = []
            self._falando = True
            self._ultimo_ok = t_quadro + 2.0 * lotes
            self._latencia = int(round(latencia))
        else:
            self._falando = False
        return {'instante': t, 'quadro': quadro, 'extra': extra}

    def ate(self, fim: float):
        """Gera todos os passos depois do último gerado até `fim` (inclusive)."""
        while self.t + PASSO_S <= fim:
            self.t += PASSO_S
            yield self._passo(self.t)


def quadros_entre(plantas: list, desde: float, ate: float, semente: int = SEMENTE) -> list:
    """Quadros medidos entre `desde` e `ate` (segundos desde 1970) que a placa já
    tinha conseguido entregar até `ate`. Medidos durante uma queda de internet
    ainda sem fim ficam de fora (chegam numa próxima rodada); os da falta de
    energia não existem."""
    sim = Simulador(plantas, semente)
    medidos = []
    for passo in sim.ate(ate):
        if passo['instante'] >= desde and passo['quadro'] is not None:
            medidos.append(passo['quadro'])
    return [q for q in medidos if q['entrega'] is not None and q['entrega'] <= ate]
