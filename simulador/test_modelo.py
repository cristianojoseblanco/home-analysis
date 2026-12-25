"""Testes do modelo do simulador: python3 -m unittest discover simulador"""

import math
import statistics
import unittest
from datetime import datetime

import modelo as m

FIM = int(datetime(2026, 12, 24, 19, 0, tzinfo=m.FUSO).timestamp())
PLANTAS = ['cacto', 'babosa', 'erva_baleeira']


def passos_ate(fim=FIM, plantas=PLANTAS):
    sim = m.Simulador(plantas)
    return sim, list(sim.ate(fim))


class TestSol(unittest.TestCase):
    def test_elevacao_ao_meio_dia(self):
        # 21/06 ao meio-dia solar: 90 - 23,69 - 23,44 ≈ 42,9°
        jun = int(datetime(2026, 6, 21, 12, 10, tzinfo=m.FUSO).timestamp())
        self.assertAlmostEqual(m.posicao_sol(jun)[0], 42.9, delta=1.0)
        # perto do solstício de dezembro o Sol passa quase a pino em São Bernardo
        dez = int(datetime(2026, 12, 21, 12, 5, tzinfo=m.FUSO).timestamp())
        self.assertGreater(m.posicao_sol(dez)[0], 87.0)

    def test_nascer_e_por_do_sol_em_dezembro(self):
        dia = int(datetime(2026, 12, 21, 0, 0, tzinfo=m.FUSO).timestamp())
        minutos = [dia + 60 * k for k in range(24 * 60)]
        acima = [t for t in minutos if m.posicao_sol(t)[0] > 0]
        nascer = datetime.fromtimestamp(acima[0], m.FUSO)
        por = datetime.fromtimestamp(acima[-1], m.FUSO)
        self.assertTrue((5, 10) <= (nascer.hour, nascer.minute) <= (5, 35), nascer)
        self.assertTrue((18, 40) <= (por.hour, por.minute) <= (19, 5), por)
        # o Sol nasce no lado leste-sudeste no verão
        self.assertTrue(100 < m.posicao_sol(acima[0])[1] < 125)


class TestDeterminismo(unittest.TestCase):
    def test_mesma_janela_mesmos_quadros(self):
        a = m.quadros_entre(PLANTAS, FIM - 2 * 86400, FIM)
        b = m.quadros_entre(PLANTAS, FIM - 2 * 86400, FIM)
        self.assertEqual(a, b)

    def test_janelas_diferentes_concordam_no_trecho_comum(self):
        curta = m.quadros_entre(PLANTAS, FIM - 6 * 3600, FIM - 3 * 3600)
        longa = m.quadros_entre(PLANTAS, FIM - 86400, FIM)
        por_t = {q['t']: q for q in longa}
        self.assertTrue(curta)
        for q in curta:
            self.assertEqual(q, por_t[q['t']])

    def test_escolher_plantas_nao_muda_as_outras(self):
        so_cacto = m.quadros_entre(['cacto'], FIM - 86400, FIM)
        todas = {q['t']: q for q in m.quadros_entre(PLANTAS, FIM - 86400, FIM)}
        for q in so_cacto:
            self.assertEqual(q['v']['solo_cacto'], todas[q['t']]['v']['solo_cacto'])
            self.assertEqual(q['v']['temp'], todas[q['t']]['v']['temp'])


class TestFaixasFisicas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sim, passos = passos_ate()
        cls.passos = [p for p in passos if p['instante'] >= FIM - 30 * 86400]
        cls.quadros = [p['quadro'] for p in cls.passos if p['quadro']]

    def test_faixas(self):
        for q in self.quadros:
            v = q['v']
            self.assertTrue(10 < v['temp'] < 38, v)
            self.assertTrue(20 <= v['umid'] <= 100, v)
            self.assertTrue(900 < v['press'] < 950, v)
            self.assertTrue(0 <= v['luz'] <= m.BH1750_MAX_LX, v)
            for p in PLANTAS:
                self.assertTrue(1000 < v[f'solo_{p}'] < 3000, v)

    def test_noite_escura(self):
        for p in self.passos:
            if p['quadro'] and p['extra']['elevacao_sol'] < -2:
                self.assertLessEqual(p['quadro']['v']['luz'], 120)   # só a lâmpada da sala

    def test_luz_diaria_plausivel(self):
        dli = {}
        for q in self.quadros:
            d = datetime.fromtimestamp(q['t'], m.FUSO).date()
            dli[d] = dli.get(d, 0) + q['v']['luz'] * m.PASSO_S * 0.0185 / 1e6
        dias = sorted(dli)[1:-1]
        valores = [dli[d] for d in dias]
        self.assertTrue(4 < min(valores) and max(valores) < 22, valores)

    def test_so_a_falta_de_energia_perde_quadros(self):
        perdidos = 1 - len(self.quadros) / len(self.passos)
        self.assertTrue(0.0005 < perdidos < 0.03, perdidos)
        for p in self.passos:
            self.assertEqual(p['quadro'] is None, not p['extra']['energia'])

    def test_saude_da_placa_em_faixas_reais(self):
        for q in self.quadros:
            v = q['v']
            self.assertGreaterEqual(v['sem_rede'], 0)
            if 'sinal_wifi' in v:
                self.assertTrue(-95 <= v['sinal_wifi'] <= -45, v)
            if 'latencia' in v:
                self.assertTrue(300 <= v['latencia'] <= 8000, v)

    def test_umidade_cai_quando_esquenta(self):
        temps = [q['v']['temp'] for q in self.quadros]
        urs = [q['v']['umid'] for q in self.quadros]
        self.assertLess(statistics.correlation(temps, urs), -0.5)


class TestSolo(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sim, cls.passos = passos_ate()

    def test_ritmo_de_rega(self):
        esperado = {'cacto': (7, 25), 'babosa': (8, 28), 'erva_baleeira': (1.5, 8)}
        for solo in self.sim.solos:
            intervalos = [(b - a) / 86400 for a, b in zip(solo.regas, solo.regas[1:])]
            self.assertGreaterEqual(len(intervalos), 2, solo.nome)
            lo, hi = esperado[solo.nome]
            for i in intervalos:
                self.assertTrue(lo <= i <= hi, (solo.nome, intervalos))

    def test_regas_de_dia(self):
        for solo in self.sim.solos:
            for r in solo.regas:
                self.assertTrue(7 <= datetime.fromtimestamp(r, m.FUSO).hour < 22)

    def test_seca_entre_regas_e_mais_de_dia(self):
        """Entre regas o solo só seca, e seca mais de dia do que de noite."""
        solo = next(s for s in self.sim.solos if s.nome == 'cacto')
        a, b = solo.regas[-2], solo.regas[-1]
        serie = [(p['instante'], p['extra']['umidade_solo_real']['cacto']) for p in self.passos
                 if p['quadro'] and a + 8 * 3600 <= p['instante'] < b]
        for (_, y1), (_, y2) in zip(serie, serie[1:]):
            self.assertLessEqual(y2, y1 + 1e-9)
        dia = noite = 0.0
        for (t1, y1), (_, y2) in zip(serie, serie[1:]):
            h = datetime.fromtimestamp(t1, m.FUSO).hour
            if 9 <= h < 16:
                dia += y1 - y2
            elif h >= 22 or h < 5:
                noite += y1 - y2
        self.assertGreater(dia, 2 * noite)

    def test_bruto_bate_com_a_umidade(self):
        p = m.PLANTAS['cacto']
        erros = []
        for passo in self.passos[-2000:]:
            if not passo['quadro']:
                continue
            theta = passo['extra']['umidade_solo_real']['cacto']
            pct = (p.seco - passo['quadro']['v']['solo_cacto']) / (p.seco - p.molhado) * 100
            erros.append(abs(pct - theta))
        self.assertLess(statistics.median(erros), 1.0)


class TestRede(unittest.TestCase):
    """Igual ao firmware: sem internet guarda e conta o tempo; sem energia, nada."""

    @classmethod
    def setUpClass(cls):
        _, passos = passos_ate()
        cls.passos = [p for p in passos if p['instante'] >= FIM - 40 * 86400]

    def test_queda_de_internet_guarda_e_entrega_depois(self):
        quedas = [p for p in self.passos if p['quadro'] and not p['extra']['internet']]
        self.assertTrue(quedas, 'nenhuma queda longa em 40 dias: mude a semente do teste')
        for p in quedas:
            q = p['quadro']
            self.assertGreater(q['entrega'], q['t'] + 300, 'guardado: chega bem depois')
        # a partir da 2ª leitura da queda, a placa conta desde o último envio bom
        contando = [p['quadro']['v']['sem_rede'] for p in quedas]
        self.assertTrue(max(contando) > 1800, contando[:10])

    def test_sem_rede_cresce_dentro_da_queda(self):
        anterior = None
        for p in self.passos:
            q = p['quadro']
            if q is None:
                anterior = None
                continue
            if anterior is not None and anterior['v']['sem_rede'] > 0 and q['v']['sem_rede'] > 0:
                ok_a = anterior['t'] - anterior['v']['sem_rede']
                ok_b = q['t'] - q['v']['sem_rede']
                self.assertLessEqual(abs(ok_a - ok_b), 30, 'mesma queda: mesmo último contato')
            anterior = q

    def test_roteador_desligado_vai_sem_sinal(self):
        sem_wifi = [p['quadro'] for p in self.passos if p['quadro'] and not p['extra']['wifi']]
        com_wifi = [p['quadro'] for p in self.passos if p['quadro'] and p['extra']['wifi']]
        self.assertTrue(all('sinal_wifi' not in q['v'] for q in sem_wifi))
        self.assertTrue(all('sinal_wifi' in q['v'] for q in com_wifi))

    def test_simulador_so_manda_o_que_ja_foi_entregue(self):
        fim = max(p['instante'] for p in self.passos if p['quadro'] and not p['extra']['internet'])
        quadros = m.quadros_entre(PLANTAS, fim - 3 * 3600, fim)
        self.assertTrue(all(q['entrega'] <= fim for q in quadros))
        depois = m.quadros_entre(PLANTAS, fim - 3 * 3600, fim + 6 * 3600)
        self.assertGreater(len([q for q in depois if q['t'] <= fim + 14]), len(quadros), 'os guardados chegam depois')


class TestMare(unittest.TestCase):
    def test_mare_semidiurna(self):
        """Tira a média móvel de 24 h e ajusta senos de 24 h e 12 h."""
        _, passos = passos_ate()
        q = [p['quadro'] for p in passos if p['quadro'] and p['instante'] >= FIM - 21 * 86400]
        horas = {}
        for x in q:
            h = int(x['t'] // 3600)
            horas.setdefault(h, []).append(x['v']['press'])
        hs = sorted(horas)
        serie = [(h, statistics.mean(horas[h])) for h in hs]
        resid = []
        for i in range(12, len(serie) - 12):
            janela = [y for _, y in serie[i - 12:i + 12]]
            resid.append((serie[i][0], serie[i][1] - statistics.mean(janela)))
        # mínimos quadrados para a·cos(2ωt) + b·sen(2ωt), ω = 2π/24h, t em hora solar
        sc = ss = cc = cs = 0.0
        for h, r in resid:
            hs_solar = (h + m.LONGITUDE / 15.0) % 24
            ang = 4 * math.pi * hs_solar / 24
            sc += r * math.cos(ang)
            ss += r * math.sin(ang)
        n = len(resid)
        a, b = 2 * sc / n, 2 * ss / n
        amp = math.hypot(a, b)
        hora_max = (math.degrees(math.atan2(b, a)) / 360 * 12) % 12
        self.assertAlmostEqual(amp, 1.05, delta=0.25)
        self.assertAlmostEqual(hora_max, 10.0, delta=1.0)


if __name__ == '__main__':
    unittest.main()
