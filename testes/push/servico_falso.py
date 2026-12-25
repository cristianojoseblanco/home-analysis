"""Serviço de push FALSO (e um Open-Meteo e um INMET falsos), para testar a função de
avisos sem celular. Faz o papel do servidor da Apple/Google/Mozilla:

  • confere a assinatura VAPID (o JWT ES256 do cabeçalho Authorization);
  • decifra o corpo aes128gcm com a chave do "aparelho", de dois jeitos
    independentes (biblioteca http_ece, usada pelo pywebpush, e uma
    implementação própria da RFC 8291) — os dois têm que dar o mesmo texto;
  • responde como o serviço de verdade: 201 (ok), 410 (aparelho sumiu) ou
    503 (fora do ar), conforme o nome no endereço (/push/ok…, /push/sumiu…,
    /push/erro…).

Precisa de: cryptography e http_ece (pip install cryptography http-ece).
"""

from __future__ import annotations

import base64
import datetime
import json
import re
import ssl
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import http_ece
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.x509.oid import NameOID


def b64d(t: str) -> bytes:
    return base64.urlsafe_b64decode(t + '=' * (-len(t) % 4))


def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip('=')


class Aparelho:
    """Um navegador inscrito: par de chaves P-256 e segredo auth de 16 bytes."""

    def __init__(self, nome: str):
        self.nome = nome
        self.privada = ec.generate_private_key(ec.SECP256R1())
        self.publica = self.privada.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        self.auth = bytes(range(16)) if nome.endswith('fixo') else __import__('os').urandom(16)

    @property
    def p256dh(self) -> str:
        return b64e(self.publica)

    @property
    def auth_b64(self) -> str:
        return b64e(self.auth)


def verificar_vapid(cabecalho: str, endpoint: str) -> dict:
    m = re.fullmatch(r'vapid t=([A-Za-z0-9_\-.]+), k=([A-Za-z0-9_\-]+)', cabecalho or '')
    if not m:
        raise ValueError(f'cabeçalho Authorization fora do formato: {cabecalho!r}')
    jwt, k = m.groups()
    h, p, s = jwt.split('.')
    chave = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), b64d(k))
    assinatura = b64d(s)
    if len(assinatura) != 64:
        raise ValueError('assinatura ES256 tem que ter 64 bytes (r||s)')
    der = encode_dss_signature(int.from_bytes(assinatura[:32], 'big'), int.from_bytes(assinatura[32:], 'big'))
    chave.verify(der, f'{h}.{p}'.encode(), ec.ECDSA(hashes.SHA256()))   # erro se não bater
    cab = json.loads(b64d(h))
    dados = json.loads(b64d(p))
    origem = f'{urlparse(endpoint).scheme}://{urlparse(endpoint).netloc}'
    if cab != {'typ': 'JWT', 'alg': 'ES256'}:
        raise ValueError(f'cabeçalho JWT inesperado: {cab}')
    if dados.get('aud') != origem:
        raise ValueError(f"aud {dados.get('aud')} ≠ {origem}")
    if not 0 < dados['exp'] - time.time() <= 24 * 3600:
        raise ValueError('exp tem que estar nas próximas 24 horas')
    if not str(dados.get('sub', '')).startswith(('https://', 'mailto:')):
        raise ValueError('sub tem que ser https: ou mailto:')
    return {'k': k, **dados}


def decifrar_proprio(corpo: bytes, ap: Aparelho) -> bytes:
    """RFC 8291 + RFC 8188, escrita aqui sem olhar a função (conferência independente)."""
    sal, rs, n = corpo[:16], int.from_bytes(corpo[16:20], 'big'), corpo[20]
    chave_servidor = corpo[21:21 + n]
    cifrado = corpo[21 + n:]
    if n != 65 or rs < 18 or len(cifrado) > rs:
        raise ValueError('cabeçalho aes128gcm inválido')
    pub_servidor = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), chave_servidor)
    ecdh = ap.privada.exchange(ec.ECDH(), pub_servidor)
    ikm = HKDF(hashes.SHA256(), 32, salt=ap.auth, info=b'WebPush: info\x00' + ap.publica + chave_servidor).derive(ecdh)
    cek = HKDF(hashes.SHA256(), 16, salt=sal, info=b'Content-Encoding: aes128gcm\x00').derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt=sal, info=b'Content-Encoding: nonce\x00').derive(ikm)
    claro = AESGCM(cek).decrypt(nonce, cifrado, None).rstrip(b'\x00')
    if not claro.endswith(b'\x02'):
        raise ValueError('falta o delimitador 0x02 de último registro')
    return claro[:-1]


def decifrar_http_ece(corpo: bytes, ap: Aparelho) -> bytes:
    return http_ece.decrypt(corpo, private_key=ap.privada, auth_secret=ap.auth, version='aes128gcm')


def certificado_local(pasta: Path) -> tuple:
    chave = ec.generate_private_key(ec.SECP256R1())
    nome = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, '127.0.0.1')])
    agora = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(nome).issuer_name(nome).public_key(chave.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(agora - datetime.timedelta(minutes=5))
            .not_valid_after(agora + datetime.timedelta(days=1))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(__import__('ipaddress').ip_address('127.0.0.1'))]), False)
            .sign(chave, hashes.SHA256()))
    pc, pk = pasta / 'cert.pem', pasta / 'chave.pem'
    pc.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    pk.write_bytes(chave.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    return str(pc), str(pk)


class ServicoFalso:
    def __init__(self, porta: int, previsao: dict):
        self.porta = porta
        self.aparelhos: dict = {}
        self.recebidos: list = []
        self.previsao = previsao
        self.pedidos_previsao: list = []
        self.inmet: list = []              # linhas que o "INMET" devolve
        self.pedidos_inmet: list = []
        self._pasta = tempfile.TemporaryDirectory()
        servico = self

        class Tratador(BaseHTTPRequestHandler):
            def log_message(self, *a):  # silencioso
                pass

            def do_GET(self):
                if self.path.startswith('/forecast'):
                    servico.pedidos_previsao.append(self.path)
                    corpo = json.dumps(servico.previsao).encode()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(corpo)))
                    self.end_headers()
                    self.wfile.write(corpo)
                    return
                if self.path.startswith('/inmet/'):
                    servico.pedidos_inmet.append(self.path)
                    recusa = 'recusar' in self.path
                    corpo = json.dumps({'message': 'Token inválido'} if recusa else servico.inmet).encode()
                    self.send_response(403 if recusa else 200)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(corpo)))
                    self.end_headers()
                    self.wfile.write(corpo)
                    return
                self.send_response(404)
                self.end_headers()

            def do_POST(self):
                corpo = self.rfile.read(int(self.headers.get('Content-Length', 0)))
                nome = self.path.rsplit('/', 1)[-1]
                endpoint = f'https://127.0.0.1:{servico.porta}{self.path}'
                registro = {'nome': nome, 'cabecalhos': dict(self.headers), 'tamanho': len(corpo)}
                try:
                    registro['vapid'] = verificar_vapid(self.headers.get('Authorization'), endpoint)
                    if self.headers.get('Content-Encoding') != 'aes128gcm':
                        raise ValueError('Content-Encoding tem que ser aes128gcm')
                    ap = servico.aparelhos[nome]
                    a, b = decifrar_proprio(corpo, ap), decifrar_http_ece(corpo, ap)
                    if a != b:
                        raise ValueError('as duas decifragens deram textos diferentes')
                    registro['texto'] = json.loads(a)
                    registro['ok'] = True
                except Exception as e:  # noqa: BLE001
                    registro['ok'] = False
                    registro['erro'] = f'{type(e).__name__}: {e}'
                servico.recebidos.append(registro)
                status = 201 if nome.startswith('ok') else 410 if nome.startswith('sumiu') else 503
                if not registro['ok']:
                    status = 400
                self.send_response(status)
                self.send_header('Content-Length', '0')
                self.end_headers()

        self.httpd = ThreadingHTTPServer(('127.0.0.1', porta), Tratador)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(*certificado_local(Path(self._pasta.name)))
        self.httpd.socket = ctx.wrap_socket(self.httpd.socket, server_side=True)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def novo_aparelho(self, nome: str) -> Aparelho:
        ap = Aparelho(nome)
        self.aparelhos[nome] = ap
        return ap

    def endpoint(self, nome: str) -> str:
        return f'https://127.0.0.1:{self.porta}/push/{nome}'

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *a):
        self.httpd.shutdown()
        self._pasta.cleanup()
