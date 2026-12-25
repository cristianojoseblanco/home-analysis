# Ciclo de uma placa: mede, guarda e entrega ao app, para sempre.
#
# A cada intervalo (10 minutos, ou o que estiver configurado no app):
#   1. confere o Wi-Fi e reconecta se caiu;
#   2. acerta o relógio pela internet (na primeira vez e a cada 6 horas);
#   3. confere a placa no app (na primeira vez e uma vez por dia);
#   4. mede todos os sensores;
#   5. entrega o que estiver pendente, do mais antigo para o mais novo.
# Sem internet, as leituras vão para a fila no arquivo e seguem depois.
#
# Modo ao vivo (montagem, calibração e mapa do Wi-Fi): quando o dono liga no
# app, a placa passa a medir e mandar a cada 5 segundos até a sessão acabar.
# Ela fica sabendo ao ligar (ou apertar o botão EN) e a cada envio; essas
# leituras vão para uma tabela à parte no app, fora do histórico. Sem
# internet, sai do modo ao vivo e volta ao normal.
#
# Junto de cada leitura vai a saúde da placa (se o app tiver esses sensores):
#   sinal_wifi: força do sinal em dBm (só quando está no Wi-Fi);
#   latencia:   quanto durou o último envio que deu certo, em ms;
#   sem_rede:   há quantos segundos não consegue falar com o app (0 = falando).
# É assim que o app separa "faltou internet" (a placa seguiu medindo e
# guardou) de "faltou energia" (a placa não mediu nada).
#
# Serve para qualquer placa: quem sabe ler os sensores é o objeto `sensores`
# (com os métodos ler() e chaves()), que cada placa traz na sua pasta.

import gc
import time

import relogio
import wifi
from envio import Cliente, ErroEnvio
from fila import Fila
from registro import log

try:
    import machine
except ImportError:
    machine = None

HORA = 3600
ENTREGA = ('ok', 'sem_rede')  # estados em que vale tentar entregar
SAUDE = ('sinal_wifi', 'latencia', 'sem_rede')  # leituras que a própria placa faz de si


class Ciclo:
    def __init__(self, cfg, segredos, sensores, led=None, cliente=None, fila=None, dormir=None):
        self.cfg = cfg
        self.seg = segredos
        self.sensores = sensores
        self.led = led
        url_rest = getattr(cfg, 'URL_REST', None) or cfg.URL_SUPABASE.rstrip('/') + '/rest/v1'
        self.cliente = cliente or Cliente(url_rest, cfg.CHAVE_PUBLICA, segredos.TOKEN, cfg.NOME_FIRMWARE)
        self.fila = fila if fila is not None else Fila(maximo=cfg.MAX_FILA)
        self.dormir = dormir or time.sleep
        self.intervalo = cfg.INTERVALO_PADRAO_S
        self.chaves = None        # sensores que o app conhece nesta placa
        self.estado = 'iniciando'
        self.pendentes = []       # leituras com hora certa, ainda não entregues
        self.sem_relogio = []     # leituras feitas antes de o relógio ser acertado
        self.proxima_config = 0   # em relogio.mono()
        self.wdt = None
        self.sem_watchdog = False
        self.falhas_seguidas = 0
        self.ciclos = 0
        self.entregues = 0
        self._avisos = {}
        self.inicio = relogio.mono()
        self.falando = False      # o último contato com o app deu certo?
        self.ultimo_ok = None     # quando foi (relogio.mono())
        self.latencia_ms = None   # duração do último envio que deu certo
        self.vivo_ate = None      # modo ao vivo até (relogio.mono()), ou None
        self.vivo_intervalo = 5
        self.vivo_motivo = None

    # ------------------------------------------------------------------ partida
    def iniciar(self):
        log('Firmware %s, leitura a cada %d min.' % (self.cfg.NOME_FIRMWARE, self.intervalo // 60))
        if len(self.fila):
            log('%d leituras guardadas de antes; seguem assim que houver conexão.' % len(self.fila))
        token = getattr(self.seg, 'TOKEN', '') or ''
        if not (token.startswith('ha_') and len(token) == 67):
            log('Atenção: o TOKEN do secrets.py não parece um token de placa (começa com ha_ e tem 67 caracteres).')

    def rodar(self, ciclos=None):
        """Roda para sempre (ou `ciclos` vezes, nos testes), esperando depois de cada leitura."""
        self.iniciar()
        feitos = 0
        while ciclos is None or feitos < ciclos:
            try:
                self.passo()
                self.falhas_seguidas = 0
            except KeyboardInterrupt:
                self._guardar()
                raise
            except Exception as e:
                self.falhas_seguidas += 1
                log('Erro inesperado (%dª vez seguida): %r' % (self.falhas_seguidas, e))
                if self.falhas_seguidas >= 3 and machine is not None and hasattr(machine, 'reset'):
                    self._guardar()
                    log('Reiniciando a placa.')
                    machine.reset()
            feitos += 1
            self.ciclos += 1
            self.esperar()

    # ------------------------------------------------------------------ um ciclo
    def passo(self):
        self._alimentar()
        rede = self._garantir_rede()
        if rede:
            self._talvez_acertar_relogio()
            self._talvez_config()
        quadro = self._medir()
        if quadro is not None and self.estado != 'pausada':
            if 't' in quadro:
                self.pendentes.append(quadro)
            else:
                self.sem_relogio.append(quadro)
                if len(self.sem_relogio) > 144:  # 1 dia sem hora certa: fica só o último dia
                    self.sem_relogio.pop(0)
        if rede and self.chaves is not None and self.estado in ENTREGA:
            self._entregar()
        self._guardar()
        self._talvez_watchdog()
        self._talvez_reiniciar()
        gc.collect()

    def esperar(self):
        """Dorme até a próxima marca do intervalo (10:00, 10:10, 10:20...).
        No modo ao vivo, só os poucos segundos até a próxima leitura."""
        u = relogio.agora_unix()
        if self.em_ao_vivo():
            espera = self.vivo_intervalo
        elif u is not None:
            espera = (u // self.intervalo + 1) * self.intervalo + 2 - u
        else:
            espera = self.intervalo
        fim = relogio.mono() + espera
        while True:
            self._alimentar()
            falta = fim - relogio.mono()
            if falta <= 0:
                break
            self.dormir(falta if falta < 20 else 20)

    # ------------------------------------------------------------------ partes
    def _garantir_rede(self):
        if wifi.conectado():
            return True
        if self.led:
            self.led.ligar()
        ok = wifi.conectar(self.seg.WIFI_REDE, self.seg.WIFI_SENHA, espera_s=20, alimentar=self._alimentar)
        if self.led:
            self.led.desligar()
        if ok:
            s = wifi.sinal()
            log('Wi-Fi conectado' + (' (sinal %d dBm)' % s if s is not None else '') + '.')
            self._avisos.pop('wifi', None)
        else:
            self.falando = False
            self._aviso('wifi', 'Não conectou no Wi-Fi "%s". Confira nome e senha no secrets.py; '
                                'a rede tem que ser de 2,4 GHz.' % self.seg.WIFI_REDE)
        return ok

    def _talvez_acertar_relogio(self):
        desde = relogio.segundos_desde_sinc()
        if relogio.sincronizado() and desde is not None and desde < 6 * HORA:
            return
        primeira = not relogio.sincronizado()
        salto = relogio.sincronizar(getattr(self.cfg, 'NTP', 'pool.ntp.org'))
        if salto is None:
            if primeira:
                self._aviso('ntp', 'Ainda sem hora certa (NTP); as leituras esperam na memória.')
            return
        if primeira:
            log('Relógio acertado pela internet.')
        if self.sem_relogio:
            for q in self.sem_relogio:
                self.pendentes.append({'t': relogio.para_unix(q['r'] + salto), 'v': q['v']})
            log('%d leituras de antes ganharam a hora certa.' % len(self.sem_relogio))
            self.sem_relogio = []

    def _talvez_config(self):
        if relogio.mono() < self.proxima_config:
            return
        try:
            c = self.cliente.config()
        except ErroEnvio as e:
            self._erro(e)
            return
        if not isinstance(c, dict):
            log('Resposta estranha do app ao conferir a placa:', c)
            return
        self._contato_ok()
        if c.get('origem') != 'real':
            self.estado = 'origem'
            self._aviso('origem', 'Este token é de uma placa SIMULADA no app. O firmware só manda para placa '
                                  'real: cadastre uma placa Real e use o token dela.')
            self.proxima_config = relogio.mono() + HORA - 60
            return
        sensores = c.get('sensores') or []
        self.chaves = set(s.get('chave') for s in sensores)
        self._novo_intervalo(c.get('intervalo_s'))
        if 'ao_vivo' in c:
            self._ao_vivo(c.get('ao_vivo') if c.get('ativo', True) else None)
        if not c.get('ativo', True):
            if self.estado != 'pausada':
                log('Placa pausada no app: as leituras param até ela ser retomada.')
            self.estado = 'pausada'
            self.proxima_config = 0  # confere de novo na próxima leitura
            return
        if self.estado != 'ok':
            log('Placa "%s" confirmada no app: %d sensores, leitura a cada %d min.'
                % (c.get('nome'), len(sensores), self.intervalo // 60))
            self._conferir_chaves()
        self.estado = 'ok'
        self._avisos.pop('origem', None)
        self.proxima_config = relogio.mono() + 24 * HORA

    def _conferir_chaves(self):
        temos = set(self.sensores.chaves()) | set(SAUDE)
        for k in sorted(self.chaves):
            if k not in temos:
                log('O app tem o sensor %s, mas esta placa não o mede (confira o SOLO no config.py).' % k)
        for k in sorted(temos):
            if k not in self.chaves:
                log('Esta placa mede %s, mas o app não tem esse sensor; essa leitura não vai.' % k)

    def _medir(self):
        try:
            v = self.sensores.ler()
        except Exception as e:
            log('Falha ao ler os sensores: %r' % (e,))
            return None
        if not v:
            self._aviso('nada', 'Nenhum sensor respondeu nesta leitura.')
            return None
        self._avisos.pop('nada', None)
        self._saude(v)
        if relogio.sincronizado():
            return {'t': relogio.agora_unix(), 'v': v}
        return {'r': relogio.agora(), 'v': v}

    def _saude(self, v):
        if self.falando:
            v['sem_rede'] = 0
        else:
            desde = self.ultimo_ok if self.ultimo_ok is not None else self.inicio
            v['sem_rede'] = int(relogio.mono() - desde)
        s = wifi.sinal() if wifi.conectado() else None
        if s is not None:
            v['sinal_wifi'] = s
        if self.latencia_ms is not None:
            v['latencia'] = self.latencia_ms

    def _contato_ok(self):
        self.falando = True
        self.ultimo_ok = relogio.mono()

    def _entregar(self):
        ok = True
        while ok and len(self.fila):
            quadros, linhas = self.fila.lote(self.cfg.LOTE)
            if quadros:
                ok = self._mandar(quadros)
            if ok:
                self.fila.remover(linhas)
            self._alimentar()
        if ok and self.pendentes:
            if self._mandar(self.pendentes):
                self.pendentes = []

    def _filtrar(self, quadros):
        saida = []
        for q in quadros:
            v = {}
            for k in q['v']:
                if k in self.chaves:
                    v[k] = q['v'][k]
            if v:
                saida.append({'t': q['t'], 'v': v})
        return saida

    def _mandar(self, quadros):
        """True quando o lote saiu da placa (entregue, ou recusado de vez)."""
        lote = self._filtrar(quadros)
        if not lote:
            return True
        antes = relogio._ms()
        try:
            r = self.cliente.enviar(lote)
        except ErroEnvio as e:
            self._erro(e)
            if e.tipo == 'pedido':  # recusa por formato: mandar de novo não adianta
                log('Lote recusado pelo app e descartado:', e.mensagem)
                return True
            return False
        self.latencia_ms = max(0, relogio._dif_ms(relogio._ms(), antes))
        self._contato_ok()
        if not isinstance(r, dict):
            r = {}
        if self.estado != 'ok':
            log('Conexão com o app de volta.')
        self.estado = 'ok'
        self._novo_intervalo(r.get('intervalo_s'))
        if 'ao_vivo' in r:
            self._ao_vivo(r.get('ao_vivo'))
        aceitas = r.get('aceitas', 0)
        duplicadas = r.get('duplicadas', 0)
        rejeitadas = r.get('rejeitadas', 0)
        self.entregues += aceitas
        texto = 'Entregue: %d leituras novas' % aceitas
        if duplicadas:
            texto += ', %d repetidas' % duplicadas
        if rejeitadas:
            texto += ', %d recusadas' % rejeitadas
        if self.vivo_ate is None or rejeitadas:
            log(texto + '.')  # no modo ao vivo, só o que foi recusado (senão é uma linha a cada 5 s)
        for erro in (r.get('erros') or [])[:3]:
            log('  recusada:', erro)
        if self.led:
            self.led.piscar(1)
        return True

    def _erro(self, e):
        if e.tipo in ('rede', 'servidor'):
            self.falando = False
            self._sair_ao_vivo('sem conexão com o app')
        else:
            self._contato_ok()  # o app respondeu (recusou): a internet está funcionando
            if e.tipo in ('token', 'pausada', 'origem'):
                self._sair_ao_vivo('o app recusou')
        if e.tipo in ('rede', 'servidor'):
            if self.estado != 'sem_rede':
                log('Sem conexão com o app (%s). As leituras ficam guardadas.' % e.mensagem)
            if self.estado in ('ok', 'iniciando'):
                self.estado = 'sem_rede'
        elif e.tipo == 'token':
            if self.estado != 'token':
                log('Token recusado pelo app. Gere um token novo em Perfil → Placas e sensores '
                    'e cole no secrets.py. As leituras ficam guardadas.')
            self.estado = 'token'
            self.proxima_config = relogio.mono() + 1800 - 60
        elif e.tipo == 'pausada':
            if self.estado != 'pausada':
                log('Placa pausada no app: as leituras param até ela ser retomada.')
            self.estado = 'pausada'
            self.proxima_config = 0
        elif e.tipo == 'origem':
            self.estado = 'origem'
            self._aviso('origem', 'O app recusou: este token é de uma placa simulada.')
            self.proxima_config = relogio.mono() + HORA - 60
        else:
            log('O app recusou o pedido:', e.mensagem)
        if self.led:
            self.led.piscar(3, 60)

    # ------------------------------------------------------------------ modo ao vivo
    def _ao_vivo(self, info):
        """O app disse se há sessão ao vivo: {'motivo', 'restante_s', 'intervalo_s'} ou nada."""
        if not isinstance(info, dict) or int(info.get('restante_s') or 0) <= 0:
            self._sair_ao_vivo('encerrado no app')
            return
        restante = int(info.get('restante_s'))
        passo = int(info.get('intervalo_s') or 5)
        passo = 3 if passo < 3 else (60 if passo > 60 else passo)
        entrando = self.vivo_ate is None
        self.vivo_ate = relogio.mono() + restante
        self.vivo_intervalo = passo
        self.vivo_motivo = info.get('motivo') or 'montagem'
        if entrando:
            log('Modo ao vivo (%s): uma leitura a cada %d s por até %d min. As leituras não entram no histórico.'
                % (self.vivo_motivo, passo, (restante + 59) // 60))

    def _sair_ao_vivo(self, motivo):
        if self.vivo_ate is None:
            return
        self.vivo_ate = None
        log('Modo ao vivo encerrado (%s). Volta a ler a cada %d min.' % (motivo, self.intervalo // 60))

    def em_ao_vivo(self):
        if self.vivo_ate is None:
            return False
        if relogio.mono() >= self.vivo_ate:
            self._sair_ao_vivo('o tempo da sessão acabou')
            return False
        return True

    def _novo_intervalo(self, s):
        if not s:
            return
        s = int(s)
        s = 60 if s < 60 else (3600 if s > 3600 else s)
        if s != self.intervalo:
            self.intervalo = s
            log('Intervalo de leitura: %d min (configurado no app).' % (s // 60))

    def _guardar(self):
        if self.pendentes:
            perdidas = self.fila.adicionar(self.pendentes)
            if perdidas:
                log('Fila cheia: %d leituras mais antigas descartadas.' % perdidas)
            self.pendentes = []

    def _alimentar(self):
        if self.wdt is not None:
            self.wdt.feed()

    def _talvez_watchdog(self):
        minutos = getattr(self.cfg, 'WATCHDOG_APOS_MIN', 30)
        if self.wdt is not None or self.sem_watchdog or not minutos or machine is None:
            return
        if relogio.mono() < minutos * 60:
            return
        try:
            self.wdt = machine.WDT(timeout=180000)
            log('Watchdog ligado: se travar por 3 minutos, a placa reinicia sozinha.')
        except Exception as e:
            self.sem_watchdog = True
            log('Watchdog indisponível nesta placa: %r' % (e,))

    def _talvez_reiniciar(self):
        horas = getattr(self.cfg, 'REINICIAR_A_CADA_H', 24)
        if not horas or machine is None or not hasattr(machine, 'reset'):
            return
        if relogio.mono() < horas * HORA:
            return
        self._guardar()
        log('Reinício programado (a cada %d horas), para manter a memória limpa.' % horas)
        machine.reset()

    def _aviso(self, chave, mensagem):
        if chave not in self._avisos:
            self._avisos[chave] = True
            log(mensagem)
