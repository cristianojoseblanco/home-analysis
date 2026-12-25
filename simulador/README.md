# Simulador de dados FICTÍCIOS

Finge ser a placa ESP32 das plantas enquanto as peças não chegam. As leituras
são inventadas, mas seguem a física de verdade, então dá para construir e
testar o app, os gráficos e as contas da página de Ciência antes do hardware.

**Tudo o que ele grava fica marcado como `simulado` no banco**, e o app mostra
isso em todo lugar: faixa "Dados fictícios" no topo da página, selo nos
números, linha tracejada e marca d'água nos gráficos, e selo no card do Início.

## O que ele imita

Um vaso numa varanda virada para o nordeste, em São Bernardo do Campo
(latitude −23,69°, 760 m de altitude), com leitura a cada 10 minutos:

| Sensor | Chave | Como é calculado |
| --- | --- | --- |
| Luz (BH1750) | `luz` | Posição real do Sol (fórmulas do Almanaque Astronômico), céu limpo pelos modelos de Kasten-Young e Meinel, nuvens que mudam dia a dia e minuto a minuto. Sol direto só de manhã (a varanda dá para o nordeste e o telhado tapa o Sol alto). Lâmpada da sala à noite. Satura em 65 535 lx, como o sensor de verdade. |
| Temperatura (BME280) | `temp` | Clima de São Bernardo por época do ano, ciclo diário (mínima às 6 h, máxima às 15 h), dias quentes e frios em sequência, chuva de fim de tarde que esfria, e a caixinha que esquenta alguns graus no sol. |
| Umidade do ar (BME280) | `umid` | Calculada pelo ponto de orvalho (fórmula de Magnus), então cai quando esquenta, como no ar de verdade. |
| Pressão (BME280) | `press` | 925 hPa (altitude de 760 m), com a maré atmosférica (máximos às 10 h e 22 h), frentes frias de vez em quando (cai, depois sobe forte) e variações de vários dias. |
| Solo (capacitivo) | `solo_<planta>` | Leitura bruta do ADC (0–4095). Depois da rega, a água em excesso escorre em ~2,5 h; depois o solo seca pela evapotranspiração, mais rápido com sol, calor e ar seco (por isso seca "em degraus": rápido de dia, quase parado à noite). Quando fica seco, alguém rega depois de alguns dias, sempre de dia. O sensor sente um pouco a temperatura, como os de verdade. |

Cada planta tem o seu ritmo: o cacto é regado a cada ~2 semanas, a babosa
também, a erva-baleeira a cada 3–4 dias.

Também imita os defeitos de uma placa real: ruído nos sensores, picos
isolados de interferência no solo e alguns segundos de atraso na leitura. E a
rede, como o firmware:

| Leitura | Chave | Como é gerada |
|---|---|---|
| Sinal do Wi-Fi | `sinal_wifi` | Perto de −63 dBm, um pouco pior à noite (interferência), com quedas raras de ~9 dB. Some quando o roteador está desligado. |
| Tempo de envio | `latencia` | Perto de 1,1 s (a conexão segura do ESP32), às vezes 3 vezes mais. |
| Sem conexão há | `sem_rede` | 0 quando a placa está falando com o app; numa queda, os segundos desde o último envio que deu certo. |

- **Queda de internet** (uma a cada ~25 dias, de 40 min a 5 h, e falhas
  soltas de um envio): a placa segue medindo e guarda; as leituras chegam
  quando a internet volta (o simulador só manda o que a placa "já teria
  entregue"). Em 3 de cada 10 quedas, o roteador também desligou (sem Wi-Fi).
- **Falta de energia** (uma a cada ~10 dias, de 10 min a 3 h): nenhuma leitura
  nesse tempo, como a placa desligada.

Assim o app aprende a lidar com dados imperfeitos, e o Vigia e o Monitor da
internet têm o que mostrar antes da placa de verdade chegar.

## A placa do ar do quarto

Se a placa do app tem o sensor `co2`, o simulador imita a placa do ar
(`quarto.py`): um quarto de 30 m³ onde duas pessoas dormem, com leitura a cada
5 minutos. O CO₂ segue o balanço de massa de um cômodo bem misturado,

    dC/dt = G·10⁶/V + λ·(C_fora − C)

com ~13 L/h de CO₂ por pessoa dormindo (19 L/h acordada), ar de fora a
425 ppm e λ (trocas de ar por hora) sorteado a cada noite: porta e janela
fechadas (0,35 a 0,7/h, o quarto passa de 2.000 ppm de madrugada), porta
aberta (1,5 a 2,5/h, perto de 900 ppm) ou janela aberta (3 a 6/h; no verão,
mais vezes). De dia a porta fica aberta, e metade das manhãs a janela abre
para arejar. A umidade sobe com a respiração (~40 g/h de vapor por pessoa,
amortecida pelas paredes) e a temperatura acompanha a de fora devagar. As
faltas de energia e de internet são as mesmas da placa das plantas (a casa é
uma só). Os testes conferem que a queda do CO₂ devolve o λ verdadeiro, que é
o que a página do CO₂ mede.

O token dela fica no segredo `SIMULADOR_TOKEN_AR` (opcional).

## Determinístico

A mesma semente gera sempre o mesmo valor para o mesmo instante. A simulação
começa em 01/10/2026 e anda de 10 em 10 minutos até agora. Por isso dá para
rodar a cada 15 minutos reenviando as últimas 6 horas: o banco ignora as
leituras que já tem (chave sensor + instante).

## Proteções

- Só envia para placa **simulada**: lê a configuração da placa antes e, se o
  token for de uma placa real, para sem gravar nada.
- Declara `p_origem = 'simulado'` em todo envio; o banco recusa se a placa não
  for simulada.
- O token fica só no segredo `SIMULADOR_TOKEN` do GitHub, nunca no código.

## Como ligar (uma vez)

1. No app: **Perfil → Placas e sensores → Nova placa**, tipo **Simulada**,
   marque as plantas. Copie o token que aparece (ele só aparece uma vez).
2. No GitHub: **Settings → Secrets and variables → Actions → New repository
   secret**. Nome `SIMULADOR_TOKEN`, valor: o token.
3. **Actions → Simulador (dados fictícios) → Run workflow**, com `30` em
   "dias", para preencher um mês de histórico.

Depois disso ele roda sozinho a cada 15 minutos (o GitHub às vezes atrasa
alguns minutos). Para parar: pause a placa no app, ou apague o segredo.

O GitHub desliga agendamentos de repositórios sem nenhum commit por 60 dias.
Se o simulador parar por isso, abra **Actions → Simulador (dados fictícios)**,
toque em **Enable workflow** e rode uma vez com o número de dias parados em
"dias" (até 60) para preencher o buraco. Depois ele volta a rodar sozinho.

Quando o ESP32 de verdade chegar: cadastre uma placa **real**, pause ou
exclua a simulada, e (se quiser) apague os dados fictícios na tela de Placas.

## Rodar no computador

```bash
python3 simulador/simulador.py --resumo --dias 30            # números do período, sem enviar
python3 simulador/simulador.py --csv ficticios.csv --dias 7  # salva em CSV, sem enviar
SIMULADOR_TOKEN=ha_... python3 simulador/simulador.py --enviar           # últimas 3 horas
SIMULADOR_TOKEN=ha_... python3 simulador/simulador.py --enviar --dias 30 # preenche 30 dias
python3 -m unittest discover -s simulador                    # testes do modelo
```

Só usa a biblioteca padrão do Python 3.9+.

## O que o simulador manda (o mesmo que o ESP32 vai mandar)

```
POST {SUPABASE_URL}/rest/v1/rpc/registrar_leituras
apikey: <chave pública>
{
  "p_token": "ha_…",
  "p_origem": "simulado",          // o ESP32 manda "real"
  "p_firmware": "simulador-1.0",
  "p_leituras": [
    {"t": 1766580000, "v": {"temp": 24.13, "umid": 61.5, "press": 925.31,
                             "luz": 1830.5, "solo_cacto": 2105}}
  ]
}
```

`t` em segundos desde 1970 (UTC). O sensor de solo manda a leitura bruta; o
banco converte para % com a calibração (padrão: 2800 no ar, 1250 na água).
Até 300 quadros por envio. A resposta diz quantas leituras foram gravadas,
quantas já existiam e quantas foram recusadas (com o motivo).
