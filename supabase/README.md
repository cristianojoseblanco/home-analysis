# Supabase

Projeto `home-analysis` (região São Paulo, sa-east-1), organização "Home Analysis".

- Arquivos SQL numerados, aplicados em ordem pelo SQL Editor do Supabase.
- RLS ligado em toda tabela nova; acesso à API liberado tabela por tabela.
- A chave secreta (service_role) nunca entra neste repositório.

## Placas, sensores e leituras (011)

| Tabela | O que guarda |
| --- | --- |
| `grandezas` | O que se mede, com unidade e faixa válida (solo, temperatura, umidade do ar, pressão, luz) |
| `dispositivos` | Cada placa: nome, origem (`simulado` ou `real`), intervalo de envio e o **hash** do token |
| `sensores` | Os sensores de cada placa (`solo_cacto`, `temp`, `umid`, `press`, `luz`) e a calibração do solo |
| `leituras` | Uma linha por sensor e instante, com o valor, a leitura bruta (solo) e a origem |
| `calibracoes` | Histórico de cada calibração do sensor de solo (quem, quando, valor bruto) |

Nenhuma tabela é lida direto pelo app: tudo passa por funções que conferem
quem pode ver o quê.

- **A placa** (sem login) usa só `config_dispositivo` e `registrar_leituras`,
  com o próprio token. Ela grava apenas nos próprios sensores, nunca lê dados
  de ninguém e não tem chave secreta nenhuma.
- **O app** usa `painel_planta`, `serie_leituras` e `resumo_plantas`. Cada uma
  respeita as permissões dos projetos: o dono vê tudo, a Evelyn vê projetos
  ativos e implementando, e o resto da casa só os ativos liberados.
- **Só o dono** cadastra placas, gera token novo, pausa, calibra, apaga
  leituras e exclui placas.

O token aparece uma única vez, na hora em que a placa é criada (ou quando um
token novo é gerado). O banco guarda só o SHA-256 dele.

### Origem dos dados: fictício × real

Regra do projeto: **dado fictício nunca se passa por real.**

1. Toda placa nasce `simulado` ou `real`, e isso não muda depois (um gatilho
   bloqueia a troca).
2. Toda leitura grava a origem da placa que a mandou. O envio pode declarar a
   origem (`p_origem`); se ela não bater com a placa, nada é gravado.
3. O simulador só aceita token de placa simulada e sempre declara `simulado`.
4. O app mostra a origem em todo número e gráfico: faixa no topo da página
   ("Dados fictícios", "Dados reais" ou "Dados mistos"), selo em cada cartão,
   linha tracejada e marca d'água nos gráficos fictícios, e selo no card do
   Início.
5. Quando existem as duas, a leitura real recente (últimos 7 dias) vale no
   lugar da fictícia, medida por medida. As contas da Ciência nunca misturam
   as duas origens num mesmo ajuste.

## Localização da casa (012)

`casas.latitude` e `casas.longitude`, com 2 casas decimais (cerca de 1 km),
servem só para a previsão do tempo que entra na rega das plantas. Quem edita a
casa (dono e administradores) define ou apaga em Perfil → Previsão do tempo;
os moradores leem, como o resto da casa. O app manda essas coordenadas ao
Open-Meteo para buscar a previsão, e nada mais.
