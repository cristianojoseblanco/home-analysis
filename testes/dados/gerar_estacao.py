# Gera testes/dados/simulado_estacao.json: dados FICTÍCIOS do simulador para
# validar as contas da Estação do tempo (frentes frias e maré atmosférica).
#
#   python3 testes/dados/gerar_estacao.py
#
# Guarda pressão, temperatura e umidade em médias de 1 hora (como o app pede
# ao banco) e os instantes das frentes frias que o simulador colocou, que os
# testes usam como gabarito.

import json
import os
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(RAIZ, 'simulador'))
import modelo  # noqa: E402

FIM = 1798149600            # 24/12/2026 09:00 em São Paulo
DIAS = 60


def main():
    inicio = FIM - DIAS * 86400
    sim = modelo.Simulador(['cacto'])
    somas = {}
    for passo in sim.ate(FIM):
        q = passo['quadro']
        if passo['instante'] < inicio or q is None:
            continue
        h = int(q['t'] // 3600 * 3600)
        s = somas.setdefault(h, {'press': [], 'temp': [], 'umid': []})
        for k in s:
            s[k].append(q['v'][k])
    horas = sorted(somas)
    media = lambda v: round(sum(v) / len(v), 3)  # noqa: E731
    saida = {
        'descricao': 'Dados fictícios do simulador: médias horárias de pressão (hPa), temperatura (°C) e umidade (%).',
        'inicio': inicio, 'fim': FIM,
        't': horas,
        'press': [media(somas[h]['press']) for h in horas],
        'temp': [media(somas[h]['temp']) for h in horas],
        'umid': [media(somas[h]['umid']) for h in horas],
        'frentes': [round(f) for f in sim.frentes if inicio <= f <= FIM],
        'mare': {'s2_amplitude': 1.05, 's2_hora_solar_max': 10.0, 's1_amplitude': 0.45, 's1_hora_solar_max': 6.0},
        'longitude': modelo.LONGITUDE, 'altitude_m': modelo.ALTITUDE_M,
    }
    caminho = os.path.join(RAIZ, 'testes', 'dados', 'simulado_estacao.json')
    with open(caminho, 'w', encoding='utf-8') as f:
        json.dump(saida, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{caminho}: {len(horas)} horas, {len(saida["frentes"])} frentes')


if __name__ == '__main__':
    main()
