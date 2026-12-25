#!/usr/bin/env python3
"""Simulador de dados FICTÍCIOS: finge ser a placa ESP32 das plantas ou a do ar do quarto.

Manda leituras inventadas (mas fisicamente coerentes, ver modelo.py e
quarto.py) pela mesma
porta que o ESP32 de verdade vai usar: as funções config_dispositivo e
registrar_leituras do Supabase, com o token de uma placa cadastrada no app
como "simulada". Tudo o que ele grava fica marcado como origem "simulado".

Proteções:
  • só envia para placa simulada: se o token for de uma placa real, para sem
    gravar nada;
  • declara origem "simulado" em todo envio, e o banco recusa se não bater;
  • reenviar não duplica (o banco ignora leitura repetida).

Uso:
  SIMULADOR_TOKEN=ha_... python3 simulador/simulador.py --enviar            # últimas 3 horas
  SIMULADOR_TOKEN=ha_... python3 simulador/simulador.py --enviar --dias 30  # preenche 30 dias
  python3 simulador/simulador.py --csv saida.csv --dias 7                   # só gera, sem enviar
  python3 simulador/simulador.py --resumo --dias 30                         # números do período
  python3 simulador/simulador.py --resumo --dias 14 --placa ar              # a placa do ar do quarto

O tipo da placa vem do app: se ela tem o sensor "co2", é a placa do ar.

Só usa a biblioteca padrão do Python (3.9+).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import modelo  # noqa: E402
import quarto  # noqa: E402

VERSAO = 'simulador-1.1'
CHAVES_AR = {'co2', 'temp', 'umid', 'sinal_wifi', 'latencia', 'sem_rede'}
QUADROS_POR_ENVIO = 250
RAIZ = Path(__file__).resolve().parent.parent
NO_GITHUB = os.environ.get('GITHUB_ACTIONS') == 'true'


def aviso(msg: str) -> None:
    print(f'::notice::{msg}' if NO_GITHUB else f'Aviso: {msg}')


def erro(msg: str) -> None:
    print(f'::error::{msg}' if NO_GITHUB else f'Erro: {msg}', file=sys.stderr)


def config_do_app() -> tuple:
    """Lê a URL e a chave pública do Supabase de app/config.js (são públicas)."""
    texto = (RAIZ / 'app' / 'config.js').read_text(encoding='utf-8')
    url = re.search(r"SUPABASE_URL\s*=\s*'([^']+)'", texto)
    chave = re.search(r"SUPABASE_KEY\s*=\s*'([^']+)'", texto)
    return (url.group(1) if url else ''), (chave.group(1) if chave else '')


class Api:
    """Chamadas às funções do Supabase (PostgREST) com a chave pública."""

    def __init__(self, url_rest: str, chave: str):
        self.url_rest = url_rest.rstrip('/')
        self.cabecalhos = {'Content-Type': 'application/json', 'apikey': chave}
        if chave.startswith('ey'):          # chave anon antiga (JWT) também vai no Authorization
            self.cabecalhos['Authorization'] = f'Bearer {chave}'

    def rpc(self, funcao: str, corpo: dict, tentativas: int = 4):
        dados = json.dumps(corpo, separators=(',', ':')).encode('utf-8')
        espera = 2.0
        for tentativa in range(1, tentativas + 1):
            pedido = urllib.request.Request(f'{self.url_rest}/rpc/{funcao}', data=dados,
                                            headers=self.cabecalhos, method='POST')
            try:
                with urllib.request.urlopen(pedido, timeout=60) as resp:
                    return json.loads(resp.read().decode('utf-8'))
            except urllib.error.HTTPError as e:
                texto = e.read().decode('utf-8', 'replace')
                try:
                    msg = json.loads(texto).get('message', texto)
                except ValueError:
                    msg = texto
                if e.code in (401, 403):
                    raise RuntimeError(f'{msg} Confira o token (SIMULADOR_TOKEN): se você gerou um token novo '
                                       'no app, o antigo parou de funcionar.') from None
                if e.code < 500:                       # erro nosso: não adianta repetir
                    raise RuntimeError(f'{funcao}: HTTP {e.code}: {msg}') from None
                if tentativa == tentativas:
                    raise RuntimeError(f'{funcao}: HTTP {e.code}: {msg}') from None
            except (urllib.error.URLError, TimeoutError) as e:
                if tentativa == tentativas:
                    raise RuntimeError(f'{funcao}: sem conexão ({e})') from None
            time.sleep(espera)
            espera *= 2
        return None


def plantas_e_chaves(config: dict) -> tuple:
    """Das chaves da placa, quais plantas simular e quais leituras mandar."""
    chaves = [s['chave'] for s in config.get('sensores', [])]
    plantas = [c[len('solo_'):] for c in chaves if c.startswith('solo_')]
    conhecidas = {'temp', 'umid', 'press', 'luz', 'sinal_wifi', 'latencia', 'sem_rede'} | {f'solo_{p}' for p in plantas}
    desconhecidas = [c for c in chaves if c not in conhecidas]
    return plantas, set(chaves) & conhecidas, desconhecidas


def tipo_da_placa(config: dict) -> str:
    """'ar' se a placa tem o sensor de CO₂; senão, a das plantas."""
    return 'ar' if any(s.get('chave') == 'co2' for s in config.get('sensores', [])) else 'plantas'


def chaves_do_ar(config: dict) -> tuple:
    chaves = [s['chave'] for s in config.get('sensores', [])]
    return set(chaves) & CHAVES_AR, [c for c in chaves if c not in CHAVES_AR]


def gerar_ar(chaves: set | None, desde: float, ate: float) -> list:
    quadros = quarto.quadros_entre(desde, ate)
    if chaves is None:
        return [{'t': q['t'], 'v': q['v']} for q in quadros]
    saida = []
    for q in quadros:
        v = {k: x for k, x in q['v'].items() if k in chaves}
        if v:
            saida.append({'t': q['t'], 'v': v})
    return saida


def gerar(plantas: list, chaves: set | None, desde: float, ate: float) -> list:
    quadros = modelo.quadros_entre(plantas, desde, ate)
    if chaves is None:
        return quadros
    saida = []
    for q in quadros:
        v = {k: x for k, x in q['v'].items() if k in chaves}
        if v:
            saida.append({'t': q['t'], 'v': v})
    return saida


def enviar(args) -> int:
    token = os.environ.get('SIMULADOR_TOKEN', '').strip()
    if not token:
        aviso('SIMULADOR_TOKEN não configurado: nada enviado. Crie uma placa simulada no app '
              '(Perfil → Placas) e guarde o token em Settings → Secrets and variables → Actions.')
        return 0
    url, chave = config_do_app()
    url_rest = args.url_rest or os.environ.get('SUPABASE_REST_URL') or f'{url}/rest/v1'
    chave = os.environ.get('SUPABASE_CHAVE', chave)
    api = Api(url_rest, chave)

    config = api.rpc('config_dispositivo', {'p_token': token})
    if config.get('origem') != 'simulado':
        erro(f"A placa \"{config.get('nome')}\" é REAL. O simulador só envia para placas simuladas. Nada foi enviado.")
        return 2
    if not config.get('ativo', True):
        aviso(f"A placa \"{config.get('nome')}\" está pausada no app. Nada enviado.")
        return 0
    tipo = tipo_da_placa(config)
    if tipo == 'ar':
        plantas = []
        chaves, desconhecidas = chaves_do_ar(config)
    else:
        plantas, chaves, desconhecidas = plantas_e_chaves(config)
    if desconhecidas:
        aviso(f'Sensores que o simulador não sabe imitar (ficam sem dados): {", ".join(desconhecidas)}')
    if not chaves:
        aviso('A placa não tem nenhum sensor que o simulador saiba imitar.')
        return 0

    agora = time.time()
    janela = min(args.dias, 60) * 86400 if args.dias else args.horas * 3600
    if tipo == 'ar':
        quadros = gerar_ar(chaves, agora - janela, agora)
    else:
        quadros = gerar(plantas, chaves, agora - janela, agora)
    total = {'aceitas': 0, 'duplicadas': 0, 'rejeitadas': 0}
    erros = []
    for i in range(0, len(quadros), QUADROS_POR_ENVIO):
        lote = quadros[i:i + QUADROS_POR_ENVIO]
        r = api.rpc('registrar_leituras', {'p_token': token, 'p_leituras': lote,
                                           'p_firmware': VERSAO, 'p_origem': 'simulado'})
        for k in total:
            total[k] += int(r.get(k, 0))
        erros.extend(r.get('erros', []))
    leituras = sum(len(q['v']) for q in quadros)
    if tipo == 'ar':
        print(f"Placa \"{config.get('nome')}\" (simulada) · ar do quarto: CO₂, temperatura e umidade")
    else:
        print(f"Placa \"{config.get('nome')}\" (simulada) · plantas: {', '.join(plantas) or 'nenhuma'}")
    print(f'Período: {datetime.fromtimestamp(agora - janela, modelo.FUSO):%d/%m %H:%M} → '
          f'{datetime.fromtimestamp(agora, modelo.FUSO):%d/%m %H:%M} · {len(quadros)} quadros, {leituras} leituras')
    print(f"Gravadas: {total['aceitas']} · já existiam: {total['duplicadas']} · recusadas: {total['rejeitadas']}")
    for e in erros[:10]:
        print(f'  recusada: {e}')
    if total['rejeitadas']:
        erro(f"{total['rejeitadas']} leituras recusadas pelo banco (veja acima).")
        return 1
    return 0


def todas_as_chaves() -> tuple:
    plantas = list(modelo.PLANTAS)
    return plantas, None


def salvar_csv(args) -> int:
    if args.placa == 'ar':
        agora = args.ate or time.time()
        quadros = gerar_ar(None, agora - (args.dias or 1) * 86400, agora)
        colunas = ['instante_utc', 'instante_local', 'co2', 'temp', 'umid']
        with open(args.csv, 'w', newline='', encoding='utf-8') as f:
            w = csv.writer(f)
            w.writerow(colunas)
            for q in quadros:
                w.writerow([datetime.fromtimestamp(q['t'], timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                            datetime.fromtimestamp(q['t'], modelo.FUSO).strftime('%Y-%m-%d %H:%M:%S')]
                           + [q['v'].get(c, '') for c in colunas[2:]])
        print(f'{len(quadros)} quadros FICTÍCIOS da placa do ar salvos em {args.csv}')
        return 0
    plantas, _ = todas_as_chaves()
    agora = args.ate or time.time()
    quadros = gerar(plantas, None, agora - (args.dias or 1) * 86400, agora)
    colunas = ['instante_utc', 'instante_local', 'temp', 'umid', 'press', 'luz'] + [f'solo_{p}' for p in plantas]
    with open(args.csv, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(colunas)
        for q in quadros:
            linha = [datetime.fromtimestamp(q['t'], timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                     datetime.fromtimestamp(q['t'], modelo.FUSO).strftime('%Y-%m-%d %H:%M:%S')]
            w.writerow(linha + [q['v'].get(c, '') for c in colunas[2:]])
    print(f'{len(quadros)} quadros FICTÍCIOS salvos em {args.csv}')
    return 0


def resumo_ar(args) -> int:
    agora = args.ate or time.time()
    desde = agora - (args.dias or 7) * 86400
    sim = quarto.SimuladorQuarto()
    passos = [p for p in sim.ate(agora) if p['instante'] >= desde]
    q = [p for p in passos if p['quadro']]
    print(f'Dados FICTÍCIOS do ar do quarto · {len(q)} quadros de {len(passos)} (passo de {quarto.PASSO_S // 60} min)')
    noites = defaultdict(list)
    for p in q:
        noites[datetime.fromtimestamp(p['instante'] - 12 * 3600, quarto.modelo.FUSO).date()].append(p)
    for d in sorted(noites)[1:]:
        l = noites[d]
        co2 = [p['quadro']['v']['co2'] for p in l]
        regimes = [p['extra']['regime'] for p in l if p['extra']['regime'] in ('fechado', 'porta', 'janela')]
        acima = sum(1 for c in co2 if c > 1000) * quarto.PASSO_S / 3600
        print(f'  noite de {d:%d/%m}: máx {max(co2)} ppm · acima de 1.000 por {acima:.1f} h'
              f' · {max(set(regimes), key=regimes.count) if regimes else "-"}')
    return 0


def resumo(args) -> int:
    if args.placa == 'ar':
        return resumo_ar(args)
    plantas = list(modelo.PLANTAS)
    agora = args.ate or time.time()
    desde = agora - (args.dias or 7) * 86400
    sim = modelo.Simulador(plantas)
    passos = [p for p in sim.ate(agora) if p['instante'] >= desde]
    q = [p['quadro'] for p in passos if p['quadro']]
    print(f'Dados FICTÍCIOS · {len(q)} quadros de {len(passos)} ({100 * (1 - len(q) / max(1, len(passos))):.1f}% perdidos na "rede")')
    for k, u in (('temp', '°C'), ('umid', '%'), ('press', 'hPa'), ('luz', 'lx')):
        vals = [x['v'][k] for x in q]
        print(f'  {k:6s} mín {min(vals):9.1f}  máx {max(vals):9.1f}  média {sum(vals) / len(vals):9.1f} {u}')
    dli = defaultdict(float)
    for x in q:
        dli[datetime.fromtimestamp(x['t'], modelo.FUSO).date()] += x['v']['luz'] * modelo.PASSO_S * 0.0185 / 1e6
    dias = sorted(dli)[1:-1] or sorted(dli)
    print('  luz diária (mol/m²/dia): ' + ' '.join(f'{dli[d]:.1f}' for d in dias))
    for s in sim.solos:
        regas = [r for r in s.regas if r >= desde]
        print(f'  {s.nome}: {len(regas)} regas no período' +
              (' · ' + ', '.join(datetime.fromtimestamp(r, modelo.FUSO).strftime('%d/%m %Hh') for r in regas) if regas else ''))
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description='Simulador de dados FICTÍCIOS das placas (plantas e ar do quarto).')
    modo = p.add_mutually_exclusive_group(required=True)
    modo.add_argument('--enviar', action='store_true', help='envia para o Supabase (precisa de SIMULADOR_TOKEN)')
    modo.add_argument('--csv', metavar='ARQUIVO', help='só gera e salva em CSV')
    modo.add_argument('--resumo', action='store_true', help='mostra os números do período')
    p.add_argument('--horas', type=float, default=3, help='janela do envio normal (padrão: 3 horas)')
    p.add_argument('--dias', type=float, default=0, help='janela em dias (preencher histórico; máximo 60)')
    p.add_argument('--ate', type=float, default=None, help='fim do período (segundos desde 1970); padrão: agora')
    p.add_argument('--url-rest', default=None, help='URL REST (padrão: a do app/config.js + /rest/v1)')
    p.add_argument('--placa', choices=('plantas', 'ar'), default='plantas',
                   help='para --csv e --resumo: qual placa (no --enviar, vem do app)')
    args = p.parse_args(argv)
    try:
        if args.enviar:
            return enviar(args)
        if args.csv:
            return salvar_csv(args)
        return resumo(args)
    except RuntimeError as e:
        erro(str(e))
        return 1


if __name__ == '__main__':
    sys.exit(main())
