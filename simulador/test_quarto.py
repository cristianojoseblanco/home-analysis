"""Testes do modelo do ar do quarto: python3 -m unittest discover simulador"""

import math
import statistics
import unittest
from datetime import datetime

import modelo as m
import quarto as q

FIM = int(datetime(2026, 12, 24, 19, 0, tzinfo=m.FUSO).timestamp())


def passos(fim=FIM):
    sim = q.SimuladorQuarto()
    return list(sim.ate(fim))


class TestQuarto(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = passos()
        cls.com = [x for x in cls.p if x['quadro']]

    def test_deterministico(self):
        outro = passos(FIM - 86400 * 20)
        self.assertEqual([x['quadro'] for x in outro[-50:]], [x['quadro'] for x in self.p[len(outro) - 50:len(outro)]])

    def test_quadro_tem_o_que_a_placa_manda(self):
        v = self.com[-1]['quadro']['v']
        self.assertTrue({'co2', 'temp', 'umid', 'sem_rede'} <= set(v))
        self.assertIsInstance(v['co2'], int)
        passos_s = {b['instante'] - a['instante'] for a, b in zip(self.p, self.p[1:])}
        self.assertEqual(passos_s, {q.PASSO_S})

    def test_faixas_realistas(self):
        co2 = [x['quadro']['v']['co2'] for x in self.com]
        self.assertGreaterEqual(min(co2), 380)
        self.assertLess(max(co2), 4000)
        temps = [x['quadro']['v']['temp'] for x in self.com]
        self.assertTrue(15 < min(temps) and max(temps) < 33, (min(temps), max(temps)))
        urs = [x['quadro']['v']['umid'] for x in self.com]
        self.assertTrue(30 < statistics.mean(urs) < 85)

    def test_noite_fechada_passa_de_1500_e_janela_fica_baixa(self):
        por_regime = {}
        for x in self.com:
            e = x['extra']
            if e['dormindo']:
                por_regime.setdefault(e['regime'], []).append(x['quadro']['v']['co2'])
        self.assertGreater(statistics.quantiles(por_regime['fechado'], n=10)[8], 1500)
        self.assertLess(statistics.median(por_regime['janela']), 900)
        self.assertLess(statistics.median(por_regime['porta']), statistics.median(por_regime['fechado']))

    def test_equilibrio_do_balanco_de_massa(self):
        # duas pessoas dormindo, λ = 0,5/h, 30 m³: 425 + 0,026·10⁶/(0,5·30) ≈ 2.158 ppm
        g = 2 * q.CO2_DORMINDO
        self.assertAlmostEqual(q.C_FORA + g * 1e6 / (0.5 * q.VOLUME_M3), 2158.3, delta=0.5)

    def test_decaimento_devolve_as_trocas_de_ar(self):
        # trecho sem ninguém e com o mesmo λ: ln(C − C_fora) cai em linha reta com inclinação −λ
        trecho = []
        for x in self.p:
            e = x['extra']
            if e['pessoas'] == 0 and e['regime'] == 'dia' and e['co2_real'] > q.C_FORA + 150:
                trecho.append(x)
            elif trecho and len(trecho) >= 4:
                break
            else:
                trecho = []
        self.assertGreaterEqual(len(trecho), 4)
        ts = [(x['instante'] - trecho[0]['instante']) / 3600 for x in trecho]
        ys = [math.log(x['extra']['co2_real'] - q.C_FORA) for x in trecho]
        mt, my = statistics.mean(ts), statistics.mean(ys)
        incl = sum((a - mt) * (b - my) for a, b in zip(ts, ys)) / sum((a - mt) ** 2 for a in ts)
        self.assertAlmostEqual(-incl, trecho[0]['extra']['trocas'], delta=0.05)

    def test_mesma_falta_de_energia_que_a_casa(self):
        casa = m.Simulador([])
        sem = {int(p['instante']) for p in casa.ate(FIM) if not p['extra']['energia']}
        quarto_sem = {int(x['instante']) for x in self.p if x['quadro'] is None}
        self.assertTrue(sem, 'o período tem falta de energia')
        self.assertTrue({t - t % 600 for t in quarto_sem} <= sem)

    def test_entrega_depois_da_internet(self):
        entregues = q.quadros_entre(FIM - 3 * 86400, FIM)
        self.assertTrue(all(x['entrega'] <= FIM for x in entregues))
        self.assertEqual(entregues, sorted(entregues, key=lambda x: x['t']))
        # sem internet a placa guarda: o que chegou atrasado conta há quanto tempo estava sem falar com o app
        todos = q.quadros_entre(m.INICIO, FIM)
        atrasados = [x for x in todos if x['entrega'] - x['t'] > 900]
        self.assertTrue(atrasados, 'o período tem queda de internet')
        self.assertTrue(any(x['v']['sem_rede'] > 600 for x in atrasados))

    def test_noites_sorteadas_fazem_sentido(self):
        import random
        rng = random.Random(1)
        for k in range(200):
            n = q.sortear_noite(rng, m.INICIO + k * 86400)
            self.assertLess(n.entra, n.dorme)
            self.assertLess(n.acorda, n.sai)
            self.assertIn(n.regime, ('fechado', 'porta', 'janela'))
            self.assertTrue(0.3 <= n.trocas <= 6.0)


if __name__ == '__main__':
    unittest.main()
