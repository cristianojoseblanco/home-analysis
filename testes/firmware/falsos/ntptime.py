# NTP falso. Por padrão não mexe no relógio (o do computador já está certo).
# Os testes podem trocar `acao` por uma função que "acerta" um relógio falso,
# e ligar `falhar` para imitar a internet sem NTP.

host = 'pool.ntp.org'
timeout = 1
acao = None
falhar = False
chamadas = 0


def settime():
    global chamadas
    chamadas += 1
    if falhar:
        raise OSError(110)  # ETIMEDOUT
    if acao is not None:
        acao()
