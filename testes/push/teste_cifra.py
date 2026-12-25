"""Confere a criptografia da função de avisos sem banco e sem rede:
a função (Deno) cifra e assina; aqui, a biblioteca http_ece (a mesma do
pywebpush) e uma implementação independente da RFC 8291 decifram, e a
assinatura VAPID é verificada. Roda no GitHub Actions.

  python3 testes/push/teste_cifra.py
"""

import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from servico_falso import Aparelho, b64d, decifrar_http_ece, decifrar_proprio, verificar_vapid  # noqa: E402

RAIZ = Path(__file__).resolve().parents[2]
ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123'


def principal() -> int:
    ap = Aparelho('teste')
    textos = ['{"titulo":"Oi"}', 'ação ônibus 25 °C 🌧️ ' * 10, 'x' * 3900, '']
    r = subprocess.run(['deno', 'run', '--allow-read', str(RAIZ / 'testes/push/cifrar.ts')],
                       input=json.dumps({'endpoint': ENDPOINT, 'p256dh': ap.p256dh, 'auth': ap.auth_b64, 'textos': textos}),
                       capture_output=True, text=True, env={**os.environ, 'DENO_NO_UPDATE_CHECK': '1'})
    if r.returncode:
        print(r.stderr)
        return 1
    falhas = 0
    for t, s in zip(textos, json.loads(r.stdout)):
        corpo = b64d(s['corpo'])
        try:
            a, b = decifrar_proprio(corpo, ap), decifrar_http_ece(corpo, ap)
            vapid = verificar_vapid(s['vapid'], ENDPOINT)
            assert a == b == t.encode(), 'texto decifrado diferente'
            assert vapid['aud'] == 'https://fcm.googleapis.com'
            assert len(corpo) == 86 + len(t.encode()) + 1 + 16, 'tamanho: cabeçalho 86 + texto + 0x02 + 16 da tag'
            print(f'  ok   {len(t.encode())} bytes')
        except Exception as e:  # noqa: BLE001
            falhas += 1
            print(f'  FALHA {len(t.encode())} bytes: {e}')
    print('TUDO CERTO.' if not falhas else f'{falhas} FALHA(S).')
    return 1 if falhas else 0


if __name__ == '__main__':
    sys.exit(principal())
