# Testes do firmware das placas, rodando no computador (CPython) com hardware falso.
#   python3 -m unittest discover -s testes/firmware -v

import io
import json
import os
import random
import re
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(os.path.dirname(AQUI))
for pasta in (os.path.join(AQUI, 'falsos'), os.path.join(RAIZ, 'firmware', 'comum'), os.path.join(RAIZ, 'firmware', 'plantas')):
    if pasta not in sys.path:
        sys.path.insert(0, pasta)

import machine  # o falso
import ntptime  # o falso

import bh1750
import ciclo as ciclo_mod
import envio
import fila as fila_mod
import relogio
import solo
from bme280 import BME280
from ciclo import Ciclo
from envio import Cliente, ErroEnvio, classificar
from fila import Fila

import config as config_plantas
from sensores import Sensores
import importlib.util
import scd4x


def _carregar(nome, *partes):
    """Carrega um arquivo da pasta de outra placa com outro nome (todas têm config.py e sensores.py)."""
    spec = importlib.util.spec_from_file_location(nome, os.path.join(RAIZ, 'firmware', *partes))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


config_ar = _carregar('config_ar', 'ar', 'config.py')
sensores_ar = _carregar('sensores_ar', 'ar', 'sensores.py')
scd4x.dormir_ms = lambda ms: None
sensores_ar.dormir_ms = lambda ms: None

_sem_espera = types.SimpleNamespace(sleep=lambda s: None)
import bme280 as _bme280_mod
for _m in (_bme280_mod, bh1750, solo):
    _m.time = _sem_espera

ESTADO_INICIAL = json.loads(json.dumps({k: v for k, v in machine.AMBIENTE.items() if k != 'solo'}))
SOLO_INICIAL = dict(machine.AMBIENTE['solo'])


def ambiente_padrao():
    machine.AMBIENTE.update(json.loads(json.dumps(ESTADO_INICIAL)))
    machine.AMBIENTE['solo'] = dict(SOLO_INICIAL)
    machine.reiniciar_dispositivos()
    ntptime.acao = None
    ntptime.falhar = False


# ---------------------------------------------------------------- referências
def t_float(adc, c):
    v1 = (adc / 16384.0 - c['T1'] / 1024.0) * c['T2']
    v2 = ((adc / 131072.0 - c['T1'] / 8192.0) * (adc / 131072.0 - c['T1'] / 8192.0)) * c['T3']
    return v1 + v2, (v1 + v2) / 5120.0


def p_float(adc, t_fine, c):
    v1 = t_fine / 2.0 - 64000.0
    v2 = v1 * v1 * c['P6'] / 32768.0
    v2 = v2 + v1 * c['P5'] * 2.0
    v2 = v2 / 4.0 + c['P4'] * 65536.0
    v1 = (c['P3'] * v1 * v1 / 524288.0 + c['P2'] * v1) / 524288.0
    v1 = (1.0 + v1 / 32768.0) * c['P1']
    p = 1048576.0 - adc
    p = (p - v2 / 4096.0) * 6250.0 / v1
    v1 = c['P9'] * p * p / 2147483648.0
    v2 = p * c['P8'] / 32768.0
    return p + (v1 + v2 + c['P7']) / 16.0


def h_float(adc, t_fine, c):
    h = t_fine - 76800.0
    h = (adc - (c['H4'] * 64.0 + c['H5'] / 16384.0 * h)) * (
        c['H2'] / 65536.0 * (1.0 + c['H6'] / 67108864.0 * h * (1.0 + c['H3'] / 67108864.0 * h)))
    h = h * (1.0 - c['H1'] * h / 524288.0)
    return max(0.0, min(100.0, h))


def silencioso(f, *a, **k):
    with redirect_stdout(io.StringIO()) as saida:
        r = f(*a, **k)
    return r, saida.getvalue()


# ---------------------------------------------------------------- relógio falso
class RelogioFalso:
    """Relógio da placa sob controle do teste. `epoca` = 946684800 imita o ESP32."""

    def __init__(self, unix_real=1798000000, epoca=0, ja_certo=True):
        self.unix_real = float(unix_real)
        self.epoca = epoca
        self.ms = 0
        # antes do NTP, o relógio da placa conta a partir da época dela
        self.t = (self.unix_real - epoca) if ja_certo else 0.0
        relogio.EPOCA = epoca
        relogio._esperar = lambda s: None
        relogio._tempo = lambda: self.t
        relogio._ms = lambda: self.ms
        relogio._dif_ms = lambda a, b: a - b
        relogio._ult_ms = 0
        relogio._mono_ms = 0
        relogio._sinc = False
        relogio._ultima_sinc = None
        ntptime.acao = self.acertar

    def andar(self, s):
        self.t += s
        self.unix_real += s
        self.ms += int(round(s * 1000))

    def acertar(self):  # o que o NTP faz: põe o relógio da placa na hora certa
        self.t = self.unix_real - self.epoca


class ClienteFalso:
    def __init__(self, chaves=('temp', 'umid', 'press', 'luz', 'solo_cacto', 'solo_babosa'), intervalo=600):
        self.resp_config = {'nome': 'Placa teste', 'origem': 'real', 'ativo': True, 'intervalo_s': intervalo,
                            'sensores': [{'chave': k} for k in chaves]}
        self.recebidos = []
        self.vistos = set()
        self.erro_envio = None
        self.erro_config = None
        self.n_config = 0
        self.n_envios = 0
        self.com_ao_vivo = False   # o app já tem o SQL 014 (responde 'ao_vivo')
        self.ao_vivo_ate = None    # sessão ao vivo até (unix), ou None
        self.relogio = None

    def _vivo(self):
        if not self.com_ao_vivo:
            return {}
        if self.ao_vivo_ate is None:
            return {'ao_vivo': None}
        restante = int(self.ao_vivo_ate - self.relogio.unix_real)
        return {'ao_vivo': {'motivo': 'montagem', 'restante_s': restante, 'intervalo_s': 5} if restante > 0 else None}

    def config(self):
        self.n_config += 1
        if self.erro_config:
            raise self.erro_config
        return dict(json.loads(json.dumps(self.resp_config)), **self._vivo())

    def enviar(self, quadros):
        self.n_envios += 1
        if self.erro_envio:
            raise self.erro_envio
        novos = dup = 0
        for q in quadros:
            if q['t'] in self.vistos:
                dup += 1
            else:
                self.vistos.add(q['t'])
                self.recebidos.append(q)
                novos += 1
        return dict({'aceitas': novos, 'duplicadas': dup, 'rejeitadas': 0, 'erros': [],
                     'intervalo_s': self.resp_config['intervalo_s']}, **self._vivo())


def cfg_teste(**mudar):
    c = types.SimpleNamespace(**{k: getattr(config_plantas, k) for k in dir(config_plantas) if k.isupper()})
    c.WATCHDOG_APOS_MIN = 0
    c.REINICIAR_A_CADA_H = 0
    for k, v in mudar.items():
        setattr(c, k, v)
    return c


SEGREDOS = types.SimpleNamespace(WIFI_REDE='casa', WIFI_SENHA='x', TOKEN='ha_' + 'a' * 64)


# ====================================================================== testes
class TestBME280(unittest.TestCase):
    def setUp(self):
        ambiente_padrao()

    def sensor(self):
        return BME280(machine.I2C(0), 0x76)

    def test_exemplo_do_datasheet(self):
        s = self.sensor()
        t_fine, t = s._temperatura(519888)
        self.assertEqual(t_fine, 128422)
        self.assertEqual(t, 2508)                      # 25,08 °C
        p = s._pressao(415148, t_fine) / 256                    # Pa
        self.assertAlmostEqual(p, 100653.25390625)
        self.assertLess(abs(p - p_float(415148, t_float(519888, machine.CALIB)[0], machine.CALIB)), 0.05)

    def test_inteiro_bate_com_ponto_flutuante(self):
        s = self.sensor()
        c = machine.CALIB
        rnd = random.Random(7)
        for _ in range(600):
            adc_t = rnd.randint(430000, 610000)     # cerca de -5 °C a 50 °C
            adc_p = rnd.randint(330000, 470000)
            adc_h = rnd.randint(20000, 42000)
            t, p, h = s.compensar(adc_t, adc_p, adc_h)
            tf, tref = t_float(adc_t, c)
            self.assertLess(abs(t - tref), 0.011)
            self.assertLess(abs(p * 100 - p_float(adc_p, tf, c)), 1.5)    # menos de 0,015 hPa
            self.assertLess(abs(h - h_float(adc_h, tf, c)), 0.06)

    def test_leitura_completa_em_modo_forcado(self):
        s = self.sensor()
        t, p, h = s.ler()
        self.assertAlmostEqual(t, 25.08, places=2)
        self.assertAlmostEqual(p, 1006.5327, places=3)
        self.assertTrue(0 < h < 100)
        escritas = machine.dispositivos()[0].escritas
        self.assertIn((0xE0, 0xB6), escritas)
        # a umidade é configurada antes do registro que dispara a medida
        i_hum = max(i for i, e in enumerate(escritas) if e[0] == 0xF2)
        i_meas = max(i for i, e in enumerate(escritas) if e[0] == 0xF4)
        self.assertLess(i_hum, i_meas)
        self.assertEqual(escritas[i_meas][1] & 0x03, 0x01)

    def test_bmp280_sem_umidade(self):
        machine.AMBIENTE['chip_ar'] = 0x58
        s = self.sensor()
        self.assertEqual(s.modelo, 'BMP280')
        t, p, h = s.ler()
        self.assertIsNone(h)
        self.assertAlmostEqual(t, 25.08, places=2)

    def test_chip_desconhecido(self):
        machine.AMBIENTE['chip_ar'] = 0x33
        with self.assertRaises(OSError):
            self.sensor()


class TestBH1750(unittest.TestCase):
    def setUp(self):
        ambiente_padrao()

    def test_luz_normal(self):
        machine.AMBIENTE['lux'] = 500.0
        b = bh1750.BH1750(machine.I2C(0), 0x23)
        self.assertAlmostEqual(b.ler(), 500.0, delta=0.5)

    def test_sol_direto_troca_a_sensibilidade(self):
        machine.AMBIENTE['lux'] = 100000.0
        b = bh1750.BH1750(machine.I2C(0), 0x23)
        lux = b.ler()
        self.assertAlmostEqual(lux, 100000.0, delta=100000 * 0.002)
        self.assertEqual(machine.dispositivos()[1].mt, 31)
        self.assertGreater(bh1750.lux(65535, 31), 120000)  # faixa até ~121 mil lux

    def test_volta_para_a_sensibilidade_normal(self):
        b = bh1750.BH1750(machine.I2C(0), 0x23)
        machine.AMBIENTE['lux'] = 90000.0
        b.ler()
        machine.AMBIENTE['lux'] = 30.0
        self.assertAlmostEqual(b.ler(), 30.0, delta=0.5)
        self.assertEqual(machine.dispositivos()[1].mt, 69)


class TestSolo(unittest.TestCase):
    def setUp(self):
        ambiente_padrao()

    def test_media_aparada_ignora_picos(self):
        self.assertEqual(solo.media_aparada([100] * 30 + [4000, 0]), 100)

    def test_leitura_com_ruido(self):
        machine.AMBIENTE['ruido_solo'] = 40
        adc = solo.abrir(34)
        self.assertEqual(adc.atenuacao, machine.ADC.ATTN_11DB)
        self.assertLess(abs(solo.ler(adc) - 2780), 15)


class TestFila(unittest.TestCase):
    def setUp(self):
        self.pasta = tempfile.mkdtemp()
        self.caminho = os.path.join(self.pasta, 'fila.jsonl')

    def q(self, t):
        return {'t': t, 'v': {'temp': 20.0 + t % 10}}

    def test_guarda_e_entrega_em_ordem(self):
        f = Fila(self.caminho)
        f.adicionar([self.q(i) for i in range(5)])
        f2 = Fila(self.caminho)  # sobrevive a um reinício
        self.assertEqual(len(f2), 5)
        quadros, linhas = f2.lote(3)
        self.assertEqual([x['t'] for x in quadros], [0, 1, 2])
        f2.remover(linhas)
        self.assertEqual([x['t'] for x in f2.lote(10)[0]], [3, 4])
        f2.remover(2)
        self.assertEqual(len(f2), 0)
        self.assertFalse(os.path.exists(self.caminho))

    def test_maximo_descarta_os_mais_antigos(self):
        f = Fila(self.caminho, maximo=10)
        self.assertEqual(f.adicionar([self.q(i) for i in range(14)]), 4)
        self.assertEqual(len(f), 10)
        self.assertEqual(f.lote(1)[0][0]['t'], 4)

    def test_linha_estragada_some(self):
        f = Fila(self.caminho)
        f.adicionar([self.q(1)])
        with open(self.caminho, 'a') as arq:
            arq.write('{"t": 2, "v": {"te\n')  # energia caiu no meio da escrita
        f.adicionar([self.q(3)])
        f = Fila(self.caminho)
        quadros, linhas = f.lote(10)
        self.assertEqual([x['t'] for x in quadros], [1, 3])
        self.assertEqual(linhas, 3)
        f.remover(linhas)
        self.assertEqual(len(f), 0)

    def test_recupera_regravacao_interrompida(self):
        with open(self.caminho + '.tmp', 'w') as arq:
            arq.write(json.dumps(self.q(9)) + '\n')
        f = Fila(self.caminho)
        self.assertEqual(len(f), 1)
        self.assertEqual(f.lote(1)[0][0]['t'], 9)


class RespostaFalsa:
    def __init__(self, status, corpo):
        self.status_code = status
        self.text = corpo if isinstance(corpo, str) else json.dumps(corpo)
        self.fechada = False

    def close(self):
        self.fechada = True


class TestEnvio(unittest.TestCase):
    def setUp(self):
        self.pedidos = []
        self.resposta = RespostaFalsa(200, {'aceitas': 1})
        self.excecao = None
        teste = self

        class RequestsFalso:
            @staticmethod
            def post(url, data=None, headers=None, timeout=None):
                teste.pedidos.append((url, json.loads(data), dict(headers), timeout))
                if teste.excecao:
                    raise teste.excecao
                return teste.resposta

        self.original = envio.requests
        envio.requests = RequestsFalso
        self.cliente = Cliente('https://x.supabase.co/rest/v1/', 'sb_publishable_abc', 'ha_' + 'b' * 64, 'plantas-1.0')

    def tearDown(self):
        envio.requests = self.original

    def test_pedido_de_envio(self):
        r = self.cliente.enviar([{'t': 1, 'v': {'temp': 20}}])
        self.assertEqual(r, {'aceitas': 1})
        url, corpo, cab, timeout = self.pedidos[0]
        self.assertEqual(url, 'https://x.supabase.co/rest/v1/rpc/registrar_leituras')
        self.assertEqual(corpo['p_origem'], 'real')
        self.assertEqual(corpo['p_firmware'], 'plantas-1.0')
        self.assertEqual(cab['apikey'], 'sb_publishable_abc')
        self.assertNotIn('Authorization', cab)  # chave publicável: só o apikey
        self.assertEqual(timeout, 20)
        self.assertTrue(self.resposta.fechada)

    def test_tipos_de_erro(self):
        casos = [
            (403, {'message': 'Token inválido.'}, 'token'),
            (403, {'message': 'Esta placa está pausada no app.'}, 'pausada'),
            (403, {'message': 'Origem declarada (real) não bate com a placa (simulado). Nada foi gravado.'}, 'origem'),
            (400, {'message': 'No máximo 300 quadros por envio.'}, 'pedido'),
            (500, 'erro', 'servidor'),
            (503, '', 'servidor'),
        ]
        for status, corpo, tipo in casos:
            self.resposta = RespostaFalsa(status, corpo)
            with self.assertRaises(ErroEnvio) as ctx:
                self.cliente.config()
            self.assertEqual(ctx.exception.tipo, tipo, (status, corpo))

    def test_sem_rede(self):
        self.excecao = OSError(-202)
        with self.assertRaises(ErroEnvio) as ctx:
            self.cliente.enviar([])
        self.assertEqual(ctx.exception.tipo, 'rede')


class TestRelogio(unittest.TestCase):
    def test_epoca_2000_do_esp32(self):
        r = RelogioFalso(unix_real=1798000000, epoca=946684800, ja_certo=False)
        self.assertIsNone(relogio.agora_unix())
        r.andar(100)
        self.assertEqual(relogio.agora(), 100)       # conta desde o boot, a partir de 2000
        salto = relogio.sincronizar()
        self.assertEqual(relogio.agora_unix(), 1798000100)
        self.assertEqual(relogio.para_unix(100 + salto), 1798000100)
        self.assertEqual(relogio.hora_local(-3), '01:28:20')   # 04:28:20 UTC

    def test_mono_nao_pula_com_o_ntp(self):
        r = RelogioFalso(ja_certo=False, epoca=946684800)
        r.andar(30)
        relogio.sincronizar()
        self.assertAlmostEqual(relogio.mono(), 30, places=3)


class TestCiclo(unittest.TestCase):
    def setUp(self):
        ambiente_padrao()
        self.pasta = tempfile.mkdtemp()
        self.fila = Fila(os.path.join(self.pasta, 'fila.jsonl'))
        self.cliente = ClienteFalso()
        self.wifi_ok = True
        ciclo_mod.wifi.conectado = lambda: self.wifi_ok
        ciclo_mod.wifi.conectar = lambda *a, **k: self.wifi_ok
        ciclo_mod.wifi.sinal = lambda: -61

    def novo(self, relogio_falso, **cfg):
        sens, _ = silencioso(Sensores, cfg_teste())
        return Ciclo(cfg_teste(**cfg), SEGREDOS, sens, cliente=self.cliente, fila=self.fila, dormir=relogio_falso.andar)

    def rodar(self, c, n):
        return silencioso(c.rodar, n)[1]

    def test_normal_entrega_cada_leitura_na_marca_do_intervalo(self):
        r = RelogioFalso(unix_real=1798000000 + 7)
        c = self.novo(r)
        saida = self.rodar(c, 4)
        ts = [q['t'] for q in self.cliente.recebidos]
        self.assertEqual(len(ts), 4)
        self.assertEqual(ts[0], 1798000007)
        self.assertEqual([b - a for a, b in zip(ts, ts[1:])][1:], [600, 600])
        self.assertTrue(all(t % 600 == 2 for t in ts[1:]))       # 2 s depois de cada marca
        q = self.cliente.recebidos[0]['v']
        self.assertEqual(set(q), {'temp', 'umid', 'press', 'luz', 'solo_cacto', 'solo_babosa'})
        self.assertAlmostEqual(q['temp'], 25.08, places=2)
        self.assertEqual(q['solo_cacto'], 2780)
        self.assertEqual(self.cliente.n_config, 1)
        self.assertIn('confirmada no app', saida)
        self.assertEqual(len(self.fila), 0)

    def test_sem_internet_guarda_e_entrega_tudo_em_ordem_depois(self):
        r = RelogioFalso()
        c = self.novo(r, LOTE=4)
        self.rodar(c, 2)
        self.cliente.erro_envio = ErroEnvio('rede', 'caiu')
        self.rodar(c, 9)
        self.assertEqual(len(self.fila), 9)
        self.cliente.erro_envio = None
        self.rodar(c, 1)
        ts = [q['t'] for q in self.cliente.recebidos]
        self.assertEqual(len(ts), 12)
        self.assertEqual(ts, sorted(ts))
        self.assertEqual(len(set(ts)), 12)
        self.assertEqual(len(self.fila), 0)

    def test_wifi_caido_tambem_guarda(self):
        r = RelogioFalso()
        c = self.novo(r)
        self.rodar(c, 1)
        self.wifi_ok = False
        saida = self.rodar(c, 3)
        self.assertEqual(len(self.fila), 3)
        self.assertIn('Não conectou no Wi-Fi', saida)
        self.wifi_ok = True
        self.rodar(c, 1)
        self.assertEqual(len(self.cliente.recebidos), 5)

    # ---- saúde da placa: sinal do Wi-Fi, tempo do envio e tempo sem falar com o app
    def test_saude_da_placa_vai_junto(self):
        r = RelogioFalso()
        self.cliente = ClienteFalso(chaves=('temp', 'sinal_wifi', 'latencia', 'sem_rede'))
        enviar = self.cliente.enviar

        def demorado(quadros):
            r.andar(0.85)            # o envio leva 850 ms
            return enviar(quadros)
        self.cliente.enviar = demorado
        c = self.novo(r)
        self.rodar(c, 3)
        v = [q['v'] for q in self.cliente.recebidos]
        self.assertEqual(v[0]['sem_rede'], 0)
        self.assertEqual(v[0]['sinal_wifi'], -61)
        self.assertNotIn('latencia', v[0])            # antes do primeiro envio não há medida
        self.assertEqual(v[1]['latencia'], 850)
        self.assertEqual(set(v[2]), {'temp', 'sinal_wifi', 'latencia', 'sem_rede'})

    def test_sem_internet_conta_os_segundos_desde_o_ultimo_envio(self):
        r = RelogioFalso()
        self.cliente = ClienteFalso(chaves=('temp', 'sinal_wifi', 'sem_rede'))
        c = self.novo(r)
        self.rodar(c, 1)                               # +0 s: entregue
        self.cliente.erro_envio = ErroEnvio('rede', 'caiu')
        self.rodar(c, 3)                               # +202, +802, +1402: não sai
        self.cliente.erro_envio = None
        self.rodar(c, 2)                               # +2002 (entrega tudo), +2602
        v = [q['v'] for q in self.cliente.recebidos]
        self.assertEqual(len(v), 6)
        sem = [x['sem_rede'] for x in v]
        self.assertEqual(sem[:2], [0, 0])              # na 1ª leitura da queda ainda não sabia
        for medido, esperado in zip(sem[2:5], (802, 1402, 2002)):
            self.assertAlmostEqual(medido, esperado, delta=3)
        self.assertEqual(sem[5], 0)
        self.assertTrue(all('sinal_wifi' in x for x in v))   # o Wi-Fi seguiu ligado: foi a internet

    def test_wifi_caido_vai_sem_sinal(self):
        r = RelogioFalso()
        self.cliente = ClienteFalso(chaves=('temp', 'sinal_wifi', 'sem_rede'))
        c = self.novo(r)
        self.rodar(c, 1)
        self.wifi_ok = False
        self.rodar(c, 2)
        self.wifi_ok = True
        self.rodar(c, 1)
        v = [q['v'] for q in self.cliente.recebidos]
        self.assertEqual(len(v), 4)
        self.assertNotIn('sinal_wifi', v[1])
        self.assertNotIn('sinal_wifi', v[2])
        self.assertGreater(v[1]['sem_rede'], 0)
        self.assertIn('sinal_wifi', v[3])

    def test_token_recusado_nao_conta_como_falta_de_internet(self):
        r = RelogioFalso()
        self.cliente = ClienteFalso(chaves=('temp', 'sem_rede'))
        c = self.novo(r)
        self.rodar(c, 1)
        self.cliente.erro_envio = ErroEnvio('token', 'token inválido', 403)
        self.rodar(c, 3)
        self.cliente.erro_envio = None
        self.rodar(c, 4)                               # confere de novo em ~29 min e entrega
        v = [q['v'] for q in self.cliente.recebidos]
        self.assertEqual(len(v), 8)
        self.assertTrue(all(x['sem_rede'] == 0 for x in v))   # o app respondia: a internet estava ok

    def test_leituras_antes_do_relogio_ganham_a_hora_certa(self):
        r = RelogioFalso(unix_real=1798000000, epoca=946684800, ja_certo=False)
        ntptime.falhar = True
        c = self.novo(r)
        reais = []
        for _ in range(3):
            reais.append(int(r.unix_real))
            self.rodar(c, 1)
        self.assertEqual(self.cliente.recebidos, [])
        self.assertEqual(len(c.sem_relogio), 3)
        ntptime.falhar = False
        reais.append(int(r.unix_real))
        saida = self.rodar(c, 1)
        self.assertEqual([q['t'] for q in self.cliente.recebidos], reais)
        self.assertIn('ganharam a hora certa', saida)

    def test_token_recusado_guarda_e_nao_insiste(self):
        r = RelogioFalso()
        self.cliente.erro_config = ErroEnvio('token', 'Token inválido.', 403)
        c = self.novo(r)
        saida = self.rodar(c, 3)   # 30 min
        self.assertEqual(c.estado, 'token')
        self.assertEqual(saida.count('Token recusado'), 1)
        self.assertEqual(self.cliente.n_config, 1)
        self.assertEqual(len(self.fila), 3)
        self.cliente.erro_config = None
        self.rodar(c, 2)            # passados 30 min, confere de novo e entrega a fila
        self.assertEqual(c.estado, 'ok')
        self.assertEqual(self.cliente.n_config, 2)
        self.assertEqual(len(self.cliente.recebidos), 5)

    def test_token_de_placa_simulada_nunca_envia(self):
        r = RelogioFalso()
        self.cliente.resp_config['origem'] = 'simulado'
        c = self.novo(r)
        saida = self.rodar(c, 3)
        self.assertEqual(c.estado, 'origem')
        self.assertEqual(self.cliente.n_envios, 0)
        self.assertIn('placa SIMULADA', saida)

    def test_pausada_descarta_e_volta_quando_retomada(self):
        r = RelogioFalso()
        self.cliente.resp_config['ativo'] = False
        c = self.novo(r)
        self.rodar(c, 3)
        self.assertEqual(c.estado, 'pausada')
        self.assertEqual(self.cliente.recebidos, [])
        self.assertEqual(len(self.fila), 0)
        self.cliente.resp_config['ativo'] = True
        self.rodar(c, 2)
        self.assertEqual(c.estado, 'ok')
        self.assertEqual(len(self.cliente.recebidos), 2)

    def test_pausada_no_meio_do_caminho(self):
        r = RelogioFalso()
        c = self.novo(r)
        self.rodar(c, 1)
        self.cliente.erro_envio = ErroEnvio('pausada', 'Esta placa está pausada no app.', 403)
        self.rodar(c, 1)
        self.assertEqual(c.estado, 'pausada')

    def test_lote_recusado_por_formato_e_descartado(self):
        r = RelogioFalso()
        c = self.novo(r)
        self.cliente.erro_envio = ErroEnvio('pedido', 'formato', 400)
        self.rodar(c, 2)
        self.assertEqual(len(self.fila), 0)

    def test_intervalo_vem_do_app(self):
        r = RelogioFalso(unix_real=1798000000)
        self.cliente.resp_config['intervalo_s'] = 300
        c = self.novo(r)
        self.rodar(c, 3)
        ts = [q['t'] for q in self.cliente.recebidos]
        self.assertEqual(ts[2] - ts[1], 300)
        self.cliente.resp_config['intervalo_s'] = 5  # abaixo do mínimo
        c._novo_intervalo(5)
        self.assertEqual(c.intervalo, 60)

    # ---- modo ao vivo (montagem, calibração e mapa do Wi-Fi)
    def ao_vivo(self, r, segundos):
        self.cliente.relogio = r
        self.cliente.com_ao_vivo = True
        self.cliente.ao_vivo_ate = r.unix_real + segundos

    def test_modo_ao_vivo_le_a_cada_5_segundos_e_volta_ao_normal(self):
        r = RelogioFalso(unix_real=1798000000)
        self.ao_vivo(r, 30)                       # ligado no app antes de a placa ligar
        c = self.novo(r)
        saida = self.rodar(c, 9)
        ts = [q['t'] for q in self.cliente.recebidos]
        self.assertEqual([b - a for a, b in zip(ts, ts[1:])][:6], [5] * 6)
        self.assertEqual(ts[7] % 600, 2, 'de volta às marcas de 10 minutos')
        self.assertIn('Modo ao vivo (montagem): uma leitura a cada 5 s', saida)
        self.assertIn('Modo ao vivo encerrado', saida)
        self.assertEqual(saida.count('Entregue:'), 3, 'no ao vivo não escreve uma linha a cada 5 s')
        self.assertEqual(self.cliente.n_config, 1, 'fica sabendo pelos próprios envios, sem conferir o app de novo')

    def test_ao_vivo_encerrado_no_app(self):
        r = RelogioFalso(unix_real=1798000000)
        self.ao_vivo(r, 1800)
        c = self.novo(r)
        self.rodar(c, 3)
        self.cliente.ao_vivo_ate = None           # o dono tocou em "Encerrar"
        saida = self.rodar(c, 3)
        ts = [q['t'] for q in self.cliente.recebidos]
        self.assertEqual(ts[3] - ts[2], 5, 'o envio em que fica sabendo')
        self.assertEqual(ts[4] % 600, 2)
        self.assertIn('Modo ao vivo encerrado (encerrado no app)', saida)

    def test_ao_vivo_sem_internet_sai_e_guarda(self):
        r = RelogioFalso(unix_real=1798000000)
        self.ao_vivo(r, 1800)
        c = self.novo(r)
        self.rodar(c, 2)
        self.cliente.erro_envio = ErroEnvio('rede', 'caiu')
        saida = self.rodar(c, 3)
        self.assertIn('Modo ao vivo encerrado (sem conexão com o app)', saida)
        self.assertFalse(c.em_ao_vivo())
        self.assertEqual(len(self.fila), 3, 'guardou, no ritmo normal')

    def test_ao_vivo_acaba_sozinho_sem_resposta_do_app(self):
        r = RelogioFalso(unix_real=1798000000)
        self.ao_vivo(r, 12)
        c = self.novo(r)
        self.rodar(c, 1)
        self.cliente.com_ao_vivo = False          # o app parou de dizer (sem o SQL 014, por exemplo)
        saida = self.rodar(c, 4)
        self.assertIn('o tempo da sessão acabou', saida)
        self.assertEqual(self.cliente.recebidos[-1]['t'] % 600, 2)

    def test_app_sem_o_sql_014_nao_muda_nada(self):
        r = RelogioFalso(unix_real=1798000000)
        c = self.novo(r)
        self.rodar(c, 3)
        self.assertIsNone(c.vivo_ate)
        ts = [q['t'] for q in self.cliente.recebidos]
        self.assertEqual(ts[2] - ts[1], 600)

    def test_so_manda_os_sensores_que_o_app_conhece(self):
        r = RelogioFalso()
        self.cliente = ClienteFalso(chaves=('temp', 'solo_cacto', 'solo_erva_baleeira'))
        c = self.novo(r)
        saida = self.rodar(c, 1)
        self.assertEqual(set(self.cliente.recebidos[0]['v']), {'temp', 'solo_cacto'})
        self.assertIn('O app tem o sensor solo_erva_baleeira', saida)
        self.assertIn('mede solo_babosa, mas o app não tem', saida)

    def test_sensor_que_some_nao_derruba_os_outros(self):
        r = RelogioFalso()
        c = self.novo(r)
        self.rodar(c, 1)
        machine.AMBIENTE['falha_ar'] = True
        saida = self.rodar(c, 1)
        self.assertIn('BME280 parou de responder', saida)
        self.assertEqual(set(self.cliente.recebidos[-1]['v']), {'luz', 'solo_cacto', 'solo_babosa'})
        machine.AMBIENTE['falha_ar'] = False
        machine.reiniciar_dispositivos()
        self.rodar(c, 1)
        self.assertIn('temp', self.cliente.recebidos[-1]['v'])

    def test_fila_cheia_avisa(self):
        r = RelogioFalso()
        c = self.novo(r)
        self.fila.maximo = 5
        self.rodar(c, 1)
        self.cliente.erro_envio = ErroEnvio('rede', 'caiu')
        saida = self.rodar(c, 8)
        self.assertEqual(len(self.fila), 5)
        self.assertIn('Fila cheia', saida)

    def test_watchdog_liga_depois_de_30_minutos(self):
        r = RelogioFalso()
        c = self.novo(r, WATCHDOG_APOS_MIN=30)
        self.rodar(c, 3)
        self.assertIsNone(c.wdt)
        saida = self.rodar(c, 2)
        self.assertIsNotNone(c.wdt)
        self.assertGreater(c.wdt.alimentado, 0)
        self.assertIn('Watchdog ligado', saida)

    def test_reinicio_diario_guarda_a_fila_antes(self):
        r = RelogioFalso()
        c = self.novo(r, REINICIAR_A_CADA_H=1)
        self.cliente.erro_envio = ErroEnvio('rede', 'caiu')
        with self.assertRaises(machine.Reinicio):
            self.rodar(c, 10)
        self.assertGreater(len(self.fila), 0)


class TestSCD4x(unittest.TestCase):
    def setUp(self):
        ambiente_padrao()
        machine.AMBIENTE['tem_co2'] = True
        self.s = scd4x.SCD4x(machine.I2C(0))

    def test_crc_do_datasheet(self):
        self.assertEqual(scd4x.crc8(b'\xbe\xef'), 0x92)

    def test_conversoes(self):
        self.assertEqual(scd4x.para_temperatura(0), -45)
        self.assertAlmostEqual(scd4x.para_temperatura(65535), 130)
        self.assertAlmostEqual(scd4x.para_umidade(65535), 100)

    def test_leitura(self):
        self.s.iniciar()
        self.assertTrue(self.s.pronto())
        co2, t, u = self.s.ler()
        self.assertEqual(co2, 812)
        self.assertAlmostEqual(t, 24.5, delta=0.01)
        self.assertAlmostEqual(u, 61.0, delta=0.01)

    def test_comando_com_valor_leva_crc(self):
        self.s.definir_altitude(760)           # o falso confere o CRC e recusa se estiver errado
        self.assertEqual(machine.co2_falso().altitude, 760)
        self.s.definir_offset_temperatura(4.0)
        self.assertEqual(machine.co2_falso().offset, round(4 * 65535 / 175))

    def test_crc_errado_vira_erro(self):
        self.s.iniciar()
        machine.AMBIENTE['co2_estragar_crc'] = True
        with self.assertRaises(scd4x.ErroCRC):
            self.s.ler()

    def test_sem_medida_nova(self):
        machine.AMBIENTE['co2_pronto'] = False
        self.s.iniciar()
        self.assertFalse(self.s.pronto())

    def test_nao_aceita_ajuste_medindo(self):
        self.s.iniciar()
        with self.assertRaises(OSError):
            self.s.definir_altitude(760)

    def test_recalibrar(self):
        self.assertEqual(self.s.recalibrar(420), 420 - 812)


class TestPlacaDoAr(unittest.TestCase):
    def setUp(self):
        ambiente_padrao()
        machine.AMBIENTE.update({'tem_co2': True, 'tem_ar': False, 'tem_luz': False})
        self.pasta = tempfile.mkdtemp()
        self.fila = Fila(os.path.join(self.pasta, 'fila.jsonl'))
        ciclo_mod.wifi.conectado = lambda: True
        ciclo_mod.wifi.conectar = lambda *a, **k: True
        ciclo_mod.wifi.sinal = lambda: -58

    def cfg(self, **mudar):
        c = types.SimpleNamespace(**{k: getattr(config_ar, k) for k in dir(config_ar) if k.isupper()})
        c.WATCHDOG_APOS_MIN = 0
        c.REINICIAR_A_CADA_H = 0
        for k, v in mudar.items():
            setattr(c, k, v)
        return c

    def test_liga_o_scd41_na_ordem_certa(self):
        sens, saida = silencioso(sensores_ar.Sensores, self.cfg())
        self.assertIn('SCD41 encontrado (série 0123456789ab)', saida)
        cmds = [c for c, _ in machine.co2_falso().escritas]
        self.assertEqual(cmds[:4], [0x3F86, 0x3682, 0x2427, 0x21B1], 'para, série, altitude e só então mede')
        self.assertEqual(machine.co2_falso().altitude, 760)
        self.assertEqual(sens.ler(), {'co2': 812, 'temp': 24.5, 'umid': 61.0})

    def test_zero_logo_depois_de_ligar_nao_vai(self):
        sens, _ = silencioso(sensores_ar.Sensores, self.cfg())
        machine.AMBIENTE['co2'] = 0
        self.assertNotIn('co2', sens.ler())

    def test_sem_scd41_avisa_uma_vez_e_procura_de_novo(self):
        machine.AMBIENTE['tem_co2'] = False
        sens, saida = silencioso(sensores_ar.Sensores, self.cfg())
        self.assertIn('SCD41 não encontrado', saida)
        v, saida = silencioso(sens.ler)
        self.assertEqual(v, {})
        self.assertNotIn('não encontrado', saida, 'avisa uma vez só')
        machine.AMBIENTE['tem_co2'] = True
        v, saida = silencioso(sens.ler)
        self.assertEqual(v['co2'], 812)

    def test_scd41_que_some_no_meio(self):
        sens, _ = silencioso(sensores_ar.Sensores, self.cfg())
        machine.AMBIENTE['co2_estragar_crc'] = True
        v, saida = silencioso(sens.ler)
        self.assertEqual(v, {})
        self.assertIn('parou de responder', saida)

    def test_ciclo_da_placa_do_ar(self):
        r = RelogioFalso(unix_real=1798000000)
        cliente = ClienteFalso(chaves=('co2', 'temp', 'umid', 'sinal_wifi', 'latencia', 'sem_rede'), intervalo=300)
        sens, _ = silencioso(sensores_ar.Sensores, self.cfg())
        c = Ciclo(self.cfg(), SEGREDOS, sens, cliente=cliente, fila=self.fila, dormir=r.andar)
        silencioso(c.rodar, 3)
        ts = [q['t'] for q in cliente.recebidos]
        self.assertEqual(ts[2] - ts[1], 300)
        self.assertEqual(set(cliente.recebidos[-1]['v']), {'co2', 'temp', 'umid', 'sinal_wifi', 'latencia', 'sem_rede'})


class TestConfig(unittest.TestCase):
    def test_config_da_placa_do_ar(self):
        c = config_ar
        self.assertLessEqual(len(c.NOME_FIRMWARE), 40)
        self.assertEqual((c.URL_SUPABASE, c.CHAVE_PUBLICA), (config_plantas.URL_SUPABASE, config_plantas.CHAVE_PUBLICA))
        self.assertEqual(c.INTERVALO_PADRAO_S, 300)
        self.assertEqual((c.PINO_SDA, c.PINO_SCL), (21, 22))

    def test_config_da_placa_das_plantas(self):
        c = config_plantas
        self.assertLessEqual(len(c.NOME_FIRMWARE), 40)
        self.assertTrue(c.CHAVE_PUBLICA.startswith('sb_publishable_'))
        for chave, pino in c.SOLO.items():
            self.assertRegex(chave, r'^solo_[a-z0-9_]+$')
            self.assertIn(pino, (32, 33, 34, 35, 36, 39))  # só ADC1: o ADC2 não funciona com Wi-Fi ligado
        with open(os.path.join(RAIZ, 'app', 'config.js')) as arq:
            app = arq.read()
        self.assertIn(c.URL_SUPABASE, app)
        self.assertIn(c.CHAVE_PUBLICA, app)

    def test_nenhum_segredo_no_firmware(self):
        for pasta, _, arquivos in os.walk(os.path.join(RAIZ, 'firmware')):
            if '__pycache__' in pasta:
                continue
            for nome in arquivos:
                self.assertNotEqual(nome, 'secrets.py', 'secrets.py não pode ir para o repositório')
                with open(os.path.join(pasta, nome), encoding='utf-8') as arq:
                    texto = arq.read()
                self.assertIsNone(re.search(r'ha_[0-9a-f]{64}', texto), nome)
                self.assertNotIn('service_role', texto)
                self.assertNotIn('sb_secret_', texto)


if __name__ == '__main__':
    unittest.main()
