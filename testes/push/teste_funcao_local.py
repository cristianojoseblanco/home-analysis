"""Teste de ponta a ponta da função de avisos, sem celular e sem Supabase:

  banco Postgres local (com o 013 e o 014) → função "notificar" rodando no
  Deno → serviço de push falso (confere VAPID e decifra) + Open-Meteo e INMET
  falsos.

Uso (com o banco de teste no ar):
  python3 testes/push/teste_funcao_local.py
Variáveis: BANCO_URL (padrão postgres://postgres@127.0.0.1:5499/postgres).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from servico_falso import ServicoFalso  # noqa: E402

BANCO = os.environ.get('BANCO_URL', 'postgres://postgres@127.0.0.1:5499/postgres')
PORTA_PUSH = 8443
PORTA_FUNCAO = 8000
CRIS = '11111111-1111-1111-1111-111111111111'
EVELYN = '22222222-2222-2222-2222-222222222222'
RAIMUNDO = '33333333-3333-3333-3333-333333333333'


def sql(comando: str) -> str:
    r = subprocess.run(['psql', BANCO, '-v', 'ON_ERROR_STOP=1', '-Atq', '-c', comando],
                       capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def literal(t: str) -> str:
    return "'" + t.replace("'", "''") + "'"


def previsao_falsa() -> dict:
    """3 dias de horas (em UTC); chance de 70% e 1,2 mm das 15h às 18h de Brasília."""
    ini = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1)
    horas = [ini + timedelta(hours=i) for i in range(96)]
    prob, mm = [], []
    for h in horas:
        local = (h - timedelta(hours=1)) - timedelta(hours=3)   # o valor das 16h vale para 15h–16h
        chove = 15 <= local.hour < 18
        prob.append(70 if chove else 5)
        mm.append(1.2 if chove else 0.0)
    return {'hourly': {'time': [int(h.timestamp()) for h in horas],
                       'precipitation_probability': prob, 'precipitation': mm}}


def previsao_chuva_proxima_hora() -> dict:
    """Seco até agora; chuva forte (80%, 2 mm, trovoada) na hora que começa daqui a pouco."""
    agora = datetime.now(timezone.utc)
    ini = agora.replace(minute=0, second=0, microsecond=0) - timedelta(hours=3)
    horas = [ini + timedelta(hours=i) for i in range(30)]
    proxima = agora.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    prob, mm, cod = [], [], []
    for h in horas:
        inicio_da_hora = h - timedelta(hours=1)            # o valor marcado às 16h vale para 15h–16h
        chove = proxima <= inicio_da_hora < proxima + timedelta(hours=2)
        prob.append(80 if chove else 5)
        mm.append(2.0 if chove else 0.0)
        cod.append(95 if chove else 2)
    return {'hourly': {'time': [int(h.timestamp()) for h in horas], 'precipitation_probability': prob,
                       'precipitation': mm, 'weather_code': cod}}


def linhas_inmet_falsas() -> list:
    """Três horas recentes da estação A771, no formato da API (texto, hora UTC)."""
    base = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) - timedelta(hours=4)
    linhas = []
    for k in range(3):
        h = base + timedelta(hours=k)
        linhas.append({'CD_ESTACAO': 'A771', 'DT_MEDICAO': h.strftime('%Y-%m-%d'), 'HR_MEDICAO': h.strftime('%H00'),
                       'TEM_INS': f'{21.5 + k:.1f}', 'UMD_INS': str(80 - 3 * k), 'PRE_INS': '923.4', 'PTO_INS': '17.9',
                       'CHUVA': '0', 'RAD_GLO': None, 'VEN_VEL': '1.8'})
    return linhas


def post(segredo: str | None, motivo: str = 'teste') -> tuple:
    corpo = json.dumps({'motivo': motivo}).encode()
    pedido = urllib.request.Request(f'http://127.0.0.1:{PORTA_FUNCAO}/', data=corpo, method='POST',
                                    headers={'Content-Type': 'application/json', **({'x-segredo': segredo} if segredo else {})})
    try:
        with urllib.request.urlopen(pedido, timeout=60) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def principal() -> int:
    falhas = []

    def conferir(cond: bool, msg: str) -> None:
        print(('  ok   ' if cond else '  FALHA ') + msg)
        if not cond:
            falhas.append(msg)

    estado_antes = {
        'fuso': sql("select valor from privado.config where chave = 'fuso'"),
        'open_meteo': sql("select valor from privado.config where chave = 'url_open_meteo'"),
        'guarda': sql("select estado || ',' || liberado_membros from projetos where chave = 'guarda_chuva'"),
    }
    sql('delete from notificacoes; delete from inscricoes_push; delete from guarda_chuva_avisos; '
        "delete from preferencias_aviso; delete from privado.config where chave = 'vapid';")

    with ServicoFalso(PORTA_PUSH, previsao_falsa()) as servico:
        ok1, ok2, sumiu, erro = (servico.novo_aparelho(n) for n in ('ok1', 'ok2', 'sumiu1', 'erro1'))
        for dono, ap in ((CRIS, ok1), (CRIS, ok2), (CRIS, sumiu), (EVELYN, erro)):
            sql(f"insert into inscricoes_push (user_id, endpoint, p256dh, auth, aparelho) values "
                f"('{dono}', {literal(servico.endpoint(ap.nome))}, '{ap.p256dh}', '{ap.auth_b64}', 'teste {ap.nome}')")

        # guarda-chuva: um fuso em que agora é de manhã, Cristiano no horário
        sql(f"update privado.config set valor = {literal(f'https://127.0.0.1:{PORTA_PUSH}/forecast')} where chave = 'url_open_meteo'")
        sql("update privado.config set valor = (select z.name from pg_timezone_names z "
            "where (now() at time zone z.name)::time between '05:00' and '11:00' and z.name like '%/%' "
            "order by z.name limit 1) where chave = 'fuso'")
        sql("update casas set latitude = -23.69, longitude = -46.56")
        sql("update projetos set estado = 'ativo', liberado_membros = true where chave = 'guarda_chuva'")
        sql(f"insert into preferencias_aviso (user_id, guarda_chuva, hora_guarda_chuva) values ('{CRIS}', true, "
            "date_trunc('minute', (now() at time zone privado.config_texto('fuso'))::time - interval '5 minutes'))")

        sql(f"select privado.avisar('{CRIS}', null, 'teste', 'Olá, Cristiano', 'Acentuação: ação, ônibus, 25 °C 🌧️', '#/perfil')")
        sql(f"select privado.avisar('{EVELYN}', null, 'rega', 'Hora de regar o cacto', 'O solo está em 12%.', '#/planta/cacto')")
        sql(f"select privado.avisar('{RAIMUNDO}', null, 'teste', 'Sem aparelho', 'x')")

        env = {**os.environ, 'SUPABASE_DB_URL': BANCO, 'NO_PROXY': '127.0.0.1,localhost', 'no_proxy': '127.0.0.1,localhost',
               'DENO_NO_UPDATE_CHECK': '1'}
        deno = subprocess.Popen(['deno', 'run', '--allow-net', '--allow-env', '--allow-read',
                                 '--unsafely-ignore-certificate-errors=127.0.0.1',
                                 str(RAIZ / 'supabase/functions/notificar/index.ts')],
                                env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            for _ in range(120):
                try:
                    urllib.request.urlopen(f'http://127.0.0.1:{PORTA_FUNCAO}/', timeout=1)
                except urllib.error.HTTPError:
                    break           # respondeu (405): está no ar
                except OSError:
                    time.sleep(0.5)
            print('Função no ar. Conferindo:')

            status, _ = post(None)
            conferir(status == 403, 'sem o segredo: 403')
            status, _ = post('segredo-errado')
            conferir(status == 403, 'segredo errado: 403')

            segredo = sql("select valor from privado.config where chave = 'segredo_notificador'")
            status, resp = post(segredo)
            conferir(status == 200 and resp.get('ok'), f'com o segredo: 200 ({resp})')
            conferir(resp['guarda_chuva'] == {'pendentes': 1, 'avisados': 1, 'falhas': 0}, 'guarda-chuva: 1 pendente, 1 avisado')

            chave = sql('select public.chave_push()')
            conferir(len(chave) == 87, 'chaves VAPID criadas e públicas pelo chave_push()')

            por_nome = {}
            for r in servico.recebidos:
                por_nome.setdefault(r['nome'], []).append(r)
            conferir(all(r['ok'] for r in servico.recebidos), 'todas as entregas: VAPID válido e texto decifrado igual nos dois métodos')
            for r in servico.recebidos:
                if not r['ok']:
                    print('     ', r['nome'], r['erro'])
            conferir(all(r['vapid']['k'] == chave for r in servico.recebidos if r['ok']), 'k do VAPID = chave pública guardada')
            titulos = sorted(r['texto']['titulo'] for r in por_nome.get('ok1', []))
            conferir(titulos == ['Leve o guarda-chuva', 'Olá, Cristiano'], f'aparelho ok1 recebeu os 2 avisos ({titulos})')
            conferir(len(por_nome.get('ok2', [])) == 2, 'aparelho ok2 também')
            teste = next(r['texto'] for r in por_nome['ok1'] if r['texto']['titulo'] == 'Olá, Cristiano')
            conferir(teste['corpo'] == 'Acentuação: ação, ônibus, 25 °C 🌧️' and teste['url'] == '#/perfil', 'texto com acentos e emoji intacto')
            gc = next(r['texto'] for r in por_nome['ok1'] if r['texto']['titulo'] == 'Leve o guarda-chuva')
            conferir(gc['corpo'] == 'Chance de chuva de até 70% hoje, mais entre 15h e 18h (cerca de 3,6 mm no dia).', f"corpo do guarda-chuva: {gc['corpo']}")
            cab = {k.lower(): v for k, v in por_nome['ok1'][0]['cabecalhos'].items()}
            conferir(cab.get('content-encoding') == 'aes128gcm' and cab.get('ttl') in ('600', '10800')
                     and cab.get('urgency') == 'normal', f"cabeçalhos: TTL {cab.get('ttl')}, Urgency {cab.get('urgency')}")
            conferir(sql(f"select aparelhos from notificacoes where user_id = '{CRIS}' and tipo = 'teste'") == '2', 'Cristiano: entregue em 2 aparelhos')
            conferir(sql("select count(*) from inscricoes_push where endpoint like '%sumiu1'") == '0', 'aparelho que respondeu 410 foi apagado')
            linha = sql(f"select enviada_em is null, enviar_apos > now(), erro from notificacoes where user_id = '{EVELYN}'")
            conferir(linha.startswith('t|t|HTTP 503'), f'Evelyn (só aparelho fora do ar): fica para tentar de novo ({linha})')
            linha = sql(f"select enviada_em is not null, aparelhos, erro from notificacoes where user_id = '{RAIMUNDO}'")
            conferir(linha == 't|0|nenhum aparelho com avisos ligados', f'Raimundo sem aparelho: marcado ({linha})')
            conferir(sql(f"select nivel || ',' || avisado from guarda_chuva_avisos where user_id = '{CRIS}'") == 'leve,true', 'lembrete do dia registrado')
            conferir(len(servico.pedidos_previsao) == 1 and 'precipitation_probability' in servico.pedidos_previsao[0], 'uma consulta ao Open-Meteo')

            status, resp = post(segredo)
            conferir(status == 200 and resp['entrega']['avisos'] == 0 and resp['guarda_chuva']['pendentes'] == 0,
                     f'segunda chamada: nada a fazer ({resp})')

            # --- chuva chegando (motivo "chuva", a cada 15 min) ---
            servico.previsao = previsao_chuva_proxima_hora()
            servico.recebidos.clear()
            servico.pedidos_previsao.clear()
            hora_brasilia = (datetime.now(timezone.utc) + timedelta(hours=1) - timedelta(hours=3)).hour
            status, resp = post(segredo, 'chuva')
            conferir(status == 200 and resp['chuva']['casas'] == 0, f'chuva: ninguém quer o aviso, nem consulta ({resp.get("chuva")})')
            sql(f"update preferencias_aviso set chuva = true where user_id = '{CRIS}'")
            status, resp = post(segredo, 'chuva')
            if 6 <= hora_brasilia < 23:
                conferir(resp['chuva'] == {'casas': 1, 'avisados': 1, 'falhas': 0}, f"chuva: 1 casa, 1 aviso ({resp['chuva']})")
                tit = sorted(r['texto']['titulo'] for r in servico.recebidos if r['nome'] == 'ok1')
                conferir(tit == ['Trovoada chegando'], f'chuva: chegou no aparelho ({tit})')
                corpo = next((r['texto']['corpo'] for r in servico.recebidos if r['nome'] == 'ok1'), '')
                conferir('Previsão de modelo, hora a hora.' in corpo and 'roupa no varal' in corpo, f'chuva: texto honesto ({corpo})')
                cab = {k.lower(): v for r in servico.recebidos if r['nome'] == 'ok1' for k, v in r['cabecalhos'].items()}
                conferir(cab.get('ttl') == '3600', f"chuva: vale 1 hora no serviço de push (TTL {cab.get('ttl')})")
                status, resp = post(segredo, 'chuva')
                conferir(resp['chuva']['avisados'] == 0, 'chuva: a mesma chuva não avisa duas vezes')
            else:
                print(f'  (pulado: agora é madrugada em Brasília ({hora_brasilia}h) e a chuva chegando não avisa de noite)')
            conferir('weather_code' in (servico.pedidos_previsao[-1] if servico.pedidos_previsao else ''), 'chuva: pede o código do tempo (trovoada)')

            # --- INMET (motivo "hora", com o token) ---
            servico.inmet = linhas_inmet_falsas()
            status, resp = post(segredo, 'hora')
            conferir(resp['inmet'] == {'estacoes': 0}, f"INMET: sem token, nada ({resp['inmet']})")
            sql(f"insert into privado.config (chave, valor) values ('url_inmet', {literal(f'https://127.0.0.1:{PORTA_PUSH}/inmet')}), "
                "('inmet_token', 'tokenteste123') on conflict (chave) do update set valor = excluded.valor")
            sql("""update projetos set config = config || '{"inmet_estacao": "A771"}' where chave = 'estacao'""")
            status, resp = post(segredo, 'hora')
            conferir(resp['inmet'] == {'estacoes': 1, 'gravadas': 3}, f"INMET: 3 horas gravadas ({resp['inmet']})")
            conferir(sql("select count(*) || '|' || max(temperatura) from oficiais_leituras where estacao = 'A771'") == '3|23.5', 'INMET: no banco')
            conferir(servico.pedidos_inmet and servico.pedidos_inmet[-1].endswith('/A771/tokenteste123'), 'INMET: pediu com o token')
            sql("update privado.config set valor = 'recusar123' where chave = 'inmet_token'")
            status, resp = post(segredo, 'hora')
            erro = sql("select valor from privado.config where chave = 'inmet_erro'")
            conferir(erro == 'A771: o INMET recusou o token (HTTP 403)', f'INMET: erro guardado ({erro})')
            conferir('recusar123' not in erro, 'INMET: o token não vai para a mensagem de erro')
        finally:
            deno.terminate()
            try:
                saida = deno.communicate(timeout=10)[0]
            except subprocess.TimeoutExpired:
                deno.kill()
                saida = deno.communicate()[0]
            if falhas:
                print('--- saída da função ---\n' + saida)

    sql("delete from privado.config where chave in ('url_inmet', 'inmet_token', 'inmet_erro', 'inmet_coletado_em'); "
        "delete from oficiais_leituras; delete from privado.alertas where tipo = 'chuva'; "
        "update projetos set config = config - 'inmet_estacao' where chave = 'estacao'")
    estado, liberado = estado_antes['guarda'].split(',')
    sql(f"update privado.config set valor = {literal(estado_antes['fuso'])} where chave = 'fuso'")
    sql(f"update privado.config set valor = {literal(estado_antes['open_meteo'])} where chave = 'url_open_meteo'")
    sql(f"update projetos set estado = '{estado}', liberado_membros = {liberado} where chave = 'guarda_chuva'")
    sql("update casas set latitude = null, longitude = null")
    sql('delete from notificacoes; delete from inscricoes_push; delete from guarda_chuva_avisos; delete from preferencias_aviso;')

    print('\nTUDO CERTO.' if not falhas else f'\n{len(falhas)} FALHA(S).')
    return 1 if falhas else 0


if __name__ == '__main__':
    sys.exit(principal())
