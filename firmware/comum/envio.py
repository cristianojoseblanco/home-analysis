# Conversa com o app (Supabase), só pelas duas funções que uma placa pode usar:
#   config_dispositivo  -> quais sensores a placa tem, se está ativa, intervalo
#   registrar_leituras  -> grava as leituras da própria placa
# A placa usa a chave pública do app mais o próprio token. Não existe chave
# secreta aqui: quem protege os dados é o banco.

import gc
import json

try:
    import requests
except ImportError:
    try:
        import urequests as requests
    except ImportError:
        requests = None


class ErroEnvio(Exception):
    """tipo: 'rede', 'servidor', 'token', 'pausada', 'origem' ou 'pedido'."""

    def __init__(self, tipo, mensagem, status=None):
        super().__init__(mensagem)
        self.tipo = tipo
        self.mensagem = mensagem
        self.status = status


def classificar(status, corpo):
    msg = ''
    if isinstance(corpo, dict):
        msg = corpo.get('message') or ''
    elif corpo:
        msg = str(corpo)[:200]
    if status in (401, 403):
        if 'pausada' in msg:
            return ErroEnvio('pausada', msg, status)
        if 'rigem' in msg:
            return ErroEnvio('origem', msg, status)
        return ErroEnvio('token', msg or 'Token recusado.', status)
    if 400 <= status < 500:
        return ErroEnvio('pedido', msg or 'Pedido recusado (%d).' % status, status)
    return ErroEnvio('servidor', msg or 'Erro no servidor (%d).' % status, status)


class Cliente:
    def __init__(self, url_rest, chave_publica, token, firmware, timeout=20):
        self.url = url_rest.rstrip('/') + '/rpc/'
        self.cabecalhos = {'apikey': chave_publica, 'Content-Type': 'application/json'}
        if chave_publica.startswith('eyJ'):  # chave antiga (JWT): vai também no Authorization
            self.cabecalhos['Authorization'] = 'Bearer ' + chave_publica
        self.token = token
        self.firmware = firmware
        self.timeout = timeout

    def _rpc(self, funcao, corpo):
        if requests is None:
            raise ErroEnvio('rede', 'Falta o módulo requests no MicroPython.')
        gc.collect()
        dados = json.dumps(corpo).encode()
        r = None
        try:
            try:
                r = requests.post(self.url + funcao, data=dados, headers=self.cabecalhos, timeout=self.timeout)
            except TypeError:  # urequests antigo, sem timeout
                r = requests.post(self.url + funcao, data=dados, headers=self.cabecalhos)
            status = r.status_code
            texto = r.text
        except Exception as e:
            raise ErroEnvio('rede', 'Sem conexão com o app (%s).' % e)
        finally:
            if r is not None:
                try:
                    r.close()
                except Exception:
                    pass
        try:
            resposta = json.loads(texto) if texto else None
        except ValueError:
            resposta = texto
        if 200 <= status < 300:
            return resposta
        raise classificar(status, resposta)

    def config(self):
        return self._rpc('config_dispositivo', {'p_token': self.token})

    def enviar(self, quadros):
        return self._rpc('registrar_leituras', {
            'p_token': self.token,
            'p_leituras': quadros,
            'p_firmware': self.firmware,
            'p_origem': 'real',  # o banco recusa se o token for de uma placa simulada
        })
