# Firmware (ESP32 · MicroPython)

Uma pasta por placa, mais o código que todas usam em `comum/`. Na placa, os
arquivos ficam todos na raiz: copie os `.py` de `comum/` e da pasta da placa.

| Pasta | O que tem |
| --- | --- |
| `comum/` | Ciclo da placa (mede, guarda e entrega; modo ao vivo), Wi-Fi, relógio pela internet, envio ao app, fila no arquivo, luz azul e os drivers BME280, BH1750, solo capacitivo e SCD41 (CO₂) |
| `plantas/` | Placa das plantas: `config.py` (pinos e vasos), `sensores.py`, `main.py` (liga sozinho), `teste_sensores.py` (testa sem mandar nada) e o modelo `secrets_exemplo.py` |
| `ar/` | Placa do ar do quarto (SCD41: CO₂, temperatura e umidade): `config.py` (pinos e altitude), `sensores.py`, `main.py` e o modelo `secrets_exemplo.py` |

Passo a passo de montagem, solda, gravação e calibração:
[Guia de montagem e solda da placa das plantas](https://claude.ai/artifact/MJ7dXn2kveRNsZHbLXgMF5).

## Como a placa trabalha

A cada 10 minutos (ou o intervalo configurado no app), em marcas redondas
(10:00, 10:10, 10:20...):

1. confere o Wi-Fi e reconecta se caiu;
2. acerta o relógio pela internet (na primeira vez e a cada 6 horas);
3. confere a placa no app (na primeira vez e uma vez por dia): se é **real**,
   se está ativa, quais sensores tem e o intervalo;
4. mede: temperatura, umidade e pressão (BME280, em modo forçado), luz
   (BH1750, com troca automática de sensibilidade até ~120 mil lux) e a
   leitura bruta de cada sensor de solo (média aparada de 64 amostras);
5. entrega o que estiver pendente, do mais antigo para o mais novo, em lotes
   de 48.

Sem internet, as leituras vão para `fila.jsonl` na memória da placa (até 7
dias) e seguem quando a conexão volta. Leituras feitas antes de o relógio ser
acertado ganham a hora certa depois. Se um sensor some, os outros continuam
valendo e a placa procura de novo o que faltou.

Junto de cada leitura vai a **saúde da placa** (se o app tiver esses
sensores, o que vale para toda placa desde o SQL 013):

- `sinal_wifi`: força do sinal em dBm (só quando está no Wi-Fi);
- `latencia`: quanto durou o último envio que deu certo, em ms;
- `sem_rede`: há quantos segundos não consegue falar com o app (0 = falando).

Com isso o app sabe o que aconteceu numa parada: buraco nas medidas = faltou
energia; medidas guardadas com `sem_rede` > 0 = faltou internet (e, com o
sinal do Wi-Fi presente, foi a internet e não a rede da casa); `sem_rede` = 0
sem nada chegando = o app recusou (token trocado ou placa pausada).

Proteções:

- só manda para placa **real**: com token de placa simulada, recusa (e o banco
  também recusa, pelo `p_origem = 'real'`);
- placa pausada no app: as leituras param até ela ser retomada;
- token recusado: as leituras ficam guardadas e a placa avisa no Thonny;
- depois de 30 minutos ligada, o watchdog reinicia a placa se ela travar por
  3 minutos, e há um reinício preventivo por dia (os dois no `config.py`).

## Modo ao vivo (montagem, calibração e mapa do Wi-Fi)

Quando o dono liga o modo ao vivo no app (Perfil → Placas → "Montagem e
calibração ao vivo", ou o Mapa do Wi-Fi), a placa passa a medir e mandar a
cada 5 segundos até a sessão acabar. Ela fica sabendo ao ligar (aperte o
botão **EN** da placa para ser na hora) ou no próximo envio normal, e a
cada envio o app diz se a sessão continua. Essas leituras vão para uma
tabela à parte no app: não entram no histórico nem disparam avisos. Sem
conexão, a placa sai do modo ao vivo e volta ao ritmo normal.

## Placa do ar do quarto (SCD41)

O SCD41 vai no mesmo I2C: **VIN no 3V3, GND no GND, SDA no GPIO21, SCL no
GPIO22** (endereço 0x62). Ele mede CO₂ de verdade (absorção de
infravermelho), uma medida a cada 5 s; a placa manda a cada 5 minutos.

- A altitude (`ALTITUDE_M` no `config.py`, 760 m em São Bernardo) corrige a
  medida pela pressão do ar.
- A autocalibração fica ligada: o sensor supõe que vê ar de fora (~420 ppm)
  pelo menos uma vez por semana. Abrir a janela do quarto de vez em quando
  basta. Para calibrar na hora: 3 minutos ao ar livre e `recalibrar(420)`.
- A temperatura do SCD41 sai um pouco alta (ele se esquenta); ajuste
  `OFFSET_TEMPERATURA_C` comparando com um termômetro.

Para gravar: copie os `.py` de `comum/` e de `ar/` para a placa e salve o
`secrets.py` com o Wi-Fi e o token da placa **real** do ar.

## Segredos

O `secrets.py` (Wi-Fi e token) existe **só na placa**. Ele está no
`.gitignore`, e um teste automático falha se algum token aparecer no
repositório. A chave do Supabase no `config.py` é a pública: quem protege os
dados é o banco.

O MicroPython não confere o certificado HTTPS do servidor. Numa rede de casa
isso é aceitável; o token só deixa gravar leituras desta placa.

## Testes

```
python3 -m unittest discover -s testes/firmware -v
```

Rodam no computador com hardware falso (`testes/firmware/falsos/`): contas do
BME280 contra o datasheet, BH1750, solo, SCD41 (CRC, conversões, comandos que
ele recusa medindo), fila, envio, relógio, o ciclo inteiro (sem internet, sem
relógio, token recusado, placa pausada, placa simulada, sensor que some, fila
cheia, watchdog, modo ao vivo) e a placa do ar. O GitHub também compila cada
arquivo com o `mpy-cross`, para garantir que tudo é MicroPython válido.

`testes/firmware/e2e_placa.py` simula dias de leituras mandando para um banco
de verdade, no Python normal ou no MicroPython do computador.
