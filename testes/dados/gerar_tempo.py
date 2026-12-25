# Gera testes/dados/simulado_tempo.json: dados FICTÍCIOS do simulador para
# validar a previsão de rega que considera o tempo.
#
#   python3 testes/dados/gerar_tempo.py
#
# Guarda o que a placa simulada mandaria (solo em médias de 30 min; luz,
# temperatura e umidade em médias de 1 hora, como o app pede ao banco) e o
# "tempo verdadeiro" do simulador hora a hora (radiação global, temperatura e
# umidade), que nos testes faz o papel de uma previsão do tempo perfeita.

import json
import os
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(RAIZ, 'simulador'))
import modelo  # noqa: E402

FIM = 1798149600            # 24/12/2026 09:00 em São Paulo
DIAS = 60
PLANTAS = ['cacto', 'erva_baleeira']
SECO, MOLHADO = 2800, 1250  # calibração padrão das placas simuladas (SQL 011)


def balde(t, passo):
    return int(t // passo * passo)


def main():
    inicio = FIM - DIAS * 86400
    sim = modelo.Simulador(PLANTAS)
    solo = {p: {} for p in PLANTAS}
    hora = {k: {} for k in ('luz', 'temp', 'umid', 'ghi', 'temp_real', 'ur_real')}
    regas = {p: [] for p in PLANTAS}
    anterior = {}
    for passo in sim.ate(FIM):
        t = passo['instante']
        extra = passo['extra']
        for p in PLANTAS:
            theta = extra['umidade_solo_real'][p]
            if p in anterior and theta - anterior[p] > 15 and t >= inicio:
                regas[p].append(int(t))
            anterior[p] = theta
        if t < inicio:
            continue
        h = balde(t, 3600)
        for k, v in (('ghi', extra['ghi']), ('temp_real', extra['temp']), ('ur_real', extra['ur'])):
            hora[k].setdefault(h, []).append(v)
        q = passo['quadro']
        if q is None:
            continue
        v = q['v']
        for k in ('luz', 'temp', 'umid'):
            hora[k].setdefault(balde(q['t'], 3600), []).append(v[k])
        for p in PLANTAS:
            pct = (SECO - v['solo_' + p]) / (SECO - MOLHADO) * 100
            solo[p].setdefault(balde(q['t'], 1800), []).append(pct)

    def medias(d, casas):
        return [[t, round(sum(xs) / len(xs), casas)] for t, xs in sorted(d.items())]

    saida = {
        'descricao': 'Dados FICTÍCIOS de simulador/modelo.py (varanda em São Bernardo). Só para testes.',
        'fim': FIM,
        'calibracao': [SECO, MOLHADO],
        'solo_passo30': {p: medias(solo[p], 2) for p in PLANTAS},
        'regas_reais': regas,
        'luz_passo60': medias(hora['luz'], 1),
        'temp_passo60': medias(hora['temp'], 2),
        'umid_passo60': medias(hora['umid'], 1),
        'tempo_real_passo60': {
            'ghi': medias(hora['ghi'], 1),
            'temp': medias(hora['temp_real'], 2),
            'ur': medias(hora['ur_real'], 1),
        },
    }
    caminho = os.path.join(RAIZ, 'testes', 'dados', 'simulado_tempo.json')
    with open(caminho, 'w') as f:
        json.dump(saida, f, separators=(',', ':'))
    print(caminho, os.path.getsize(caminho) // 1024, 'KB', {p: len(regas[p]) for p in PLANTAS})


if __name__ == '__main__':
    main()
