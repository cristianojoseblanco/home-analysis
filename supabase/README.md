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

## Avisos, Estação do tempo, Vigia, Internet e Guarda-chuva (013)

### Como instalar

1. **SQL:** rode `013_avisos_estacao_vigia.sql` no SQL Editor (liga o `pg_net`,
   que deixa o banco chamar a função de avisos).
2. **Função de avisos** (`functions/notificar`), publicada pelo GitHub:
   1. crie um token em <https://supabase.com/dashboard/account/tokens>;
   2. guarde no GitHub em Settings → Secrets and variables → Actions → New
      repository secret, com o nome `SUPABASE_ACCESS_TOKEN`;
   3. em Actions → "Publicar função de avisos" → Run workflow.

   Depois disso, toda mudança em `supabase/functions/` é publicada sozinha.
   O token mexe na conta do Supabase: fica só nos segredos do GitHub e pode
   ser apagado na mesma página a qualquer hora (a função continua no ar).
3. **No app**, em Perfil → Avisos no celular: "Ligar avisos neste aparelho"
   (no iPhone, pelo app instalado na Tela de Início). O primeiro "Ligar" cria
   as chaves do servidor de avisos sozinho. Depois, "Mandar um aviso de teste".

Sem a função publicada, tudo funciona igual; só os avisos ficam na fila (e
são dados como perdidos depois de 24 horas).

### Como funciona

```
evento (SOS, fila do banho, vigia a cada 5 min, lembrete das manhãs)
  → privado.avisar(): confere a preferência da pessoa, marca "Fictício ·"
    e segura durante o "não incomodar"
  → public.notificacoes (caixa de saída, uma linha por pessoa)
  → gatilho chama a função pelo pg_net (e um agendamento a cada minuto
    pega o que ficou para trás)
  → função "notificar": cifra para cada aparelho (Web Push) e entrega
```

| Tabela | O que guarda |
| --- | --- |
| `inscricoes_push` | Aparelhos com avisos ligados (endereço e chaves do navegador). Cada pessoa só vê os seus |
| `preferencias_aviso` | Quais avisos cada pessoa quer, "não incomodar" e o horário do guarda-chuva |
| `notificacoes` | Caixa de saída: o aviso, para quem, quando saiu e em quantos aparelhos chegou (30 dias) |
| `guarda_chuva_avisos` | O lembrete de cada dia (um por pessoa por dia) |
| `privado.config` | Endereço e segredo da função, chaves VAPID, fuso e os limites dos avisos |
| `privado.alertas` | Alertas acesos (rega, placa parada, internet), para não avisar duas vezes |

| Aviso | Quando | Para quem |
| --- | --- | --- |
| SOS | Na hora; também "fulano está indo" e "SOS resolvido" | Quem vê o Fora de casa (sempre ligado, sem localização no texto) |
| Hora de regar | Solo abaixo do limiar da planta (rearma 8 pontos acima) | Quem vê a planta |
| Sua vez no banho | A fila passou a vez (e não foi a própria pessoa que ligou) | Quem estava na fila |
| Placa parou / voltou | Sem notícias por 3 leituras (mín. 30 min; simulada: 3 h; ajustável no Vigia). Ao voltar, diz se foi internet, Wi-Fi, energia ou o app recusando | Quem vê o Vigia |
| Internet caiu | Quedas de 15 min ou mais contadas pela placa | Quem vê a Internet e ligou esse aviso |
| Guarda-chuva | No horário escolhido (4h–12h), se houver chance de chuva das 7h às 22h | Quem ligou o lembrete |

Dado fictício: aviso que nasce de placa simulada vai só para o dono, com
"Fictício ·" no começo do título, e o dono pode desligar esses avisos.

### Saúde da placa e o que ela revela

Toda placa ganhou três sensores: `sinal_wifi` (dBm), `latencia` (duração do
último envio, ms) e `sem_rede` (segundos sem conseguir falar com o app). Sem
internet, a placa segue medindo e guarda; então:

- **buraco nas medidas** = a placa ficou sem energia ou travou;
- **medidas completas que chegaram depois, com `sem_rede` > 0** = faltou
  internet; se o sinal do Wi-Fi seguia aparecendo, caiu a internet, e não a
  rede da casa;
- **`sem_rede` = 0 o tempo todo, mas nada chegando** = o app recusou (token
  trocado ou placa pausada).

### Testes (fora do Supabase)

```
psql … -f testes/sql/imitacoes_supabase.sql      # pg_cron e pg_net de mentira
psql … -f supabase/013_avisos_estacao_vigia.sql  # sem a linha do pg_net
psql … -f testes/sql/teste_013.sql               # 16 grupos de testes, numa transação desfeita no fim
python3 testes/push/teste_funcao_local.py        # banco local → função no Deno → serviço de push falso
python3 testes/push/teste_cifra.py               # criptografia conferida pela http_ece (roda no GitHub)
```

O serviço de push falso confere a assinatura VAPID e decifra cada aviso de
dois jeitos independentes (a biblioteca `http_ece`, a mesma do `pywebpush`, e
uma implementação própria da RFC 8291).

## Avisos dos projetos, chuva chegando, modo ao vivo, ar do quarto, plano grátis, relatório e INMET (014)

### Como instalar

1. **SQL:** rode `014_avisos_ao_vivo_ar_relatorio.sql` no SQL Editor. Se o
   Supabase perguntar sobre tabelas sem RLS, toque em "Run and enable RLS"
   (todas já nascem com RLS ligado; é só a conferência dele).
2. **Função de avisos:** já é publicada sozinha pelo GitHub a cada mudança em
   `supabase/functions/` (enquanto o token `SUPABASE_ACCESS_TOKEN` valer; um
   token novo só é preciso para publicar de novo, a função continua no ar).
3. **Opcional, placa do ar simulada:** no app, Perfil → Placas → Nova placa →
   "Ar do quarto" → Simulada. Guarde o token no GitHub como `SIMULADOR_TOKEN_AR`
   e rode o "Simulador (dados fictícios)" com 30 dias.
4. **Opcional, INMET:** peça um token da API por e-mail a
   `cadastro.act@inmet.gov.br`. Depois, na Estação do tempo → "Placa × fontes
   oficiais" → "Comparar também com o INMET": escolha a estação e cole o token.

### Avisos novos

| Aviso | Quando | Para quem |
| --- | --- | --- |
| Chamada de ajuda do quarto | Na hora (urgente, fica na tela); depois "fulano está indo" e "chamada atendida" | Quem vê o Quarto (sempre ligado, como o SOS) |
| Sua encomenda chegou | Outra pessoa marcou como recebida | Quem cadastrou |
| Chegou uma encomenda | Registrada fora da lista | Os outros que veem as Encomendas |
| Encomendas para hoje | 8h: as previstas para o dia (começo ou último dia da janela) | Quem vê as Encomendas |
| Encomenda atrasada? | Um dia depois do fim da previsão, se não foi marcada | Quem cadastrou |
| Chegou em casa / chegou bem / está a caminho | Ao tocar no Fora de casa (o "saí" não avisa) | Quem vê o Fora de casa, só se a pessoa compartilha os deslocamentos |
| Seu banho acaba em 5 minutos | 5 min antes do tempo da casa acabar (com quantos esperam na fila) | Quem ligou o chuveiro |
| Chuva chegando (ou trovoada) | A previsão da próxima hora virou chuva, das 6h às 23h; um aviso por chuva | Quem vê o guarda-chuva e ligou o aviso |
| CO₂ alto | Acima de 1.400 ppm por 15 min (rearma abaixo de 1.000) | Quem vê o CO₂ e ligou o aviso |
| Relatório do mês | Dia 1, 9h, com números só de dados reais | Todos (dá para desligar) |

O código de rastreio das encomendas nunca vai no aviso.

**Não incomodar por tipo:** SOS, chamada do quarto, banho e teste passam
sempre (são na hora, ou a pessoa pediu, como entrar na fila do banho); chuva
chegando e CO₂ alto não vão para o celular (depois não servem mais; desde o
015 ficam "só no app", na aba Alertas); o resto espera o fim.

**Chuva chegando, honestamente:** no Brasil o Open-Meteo dá a previsão de hora
em hora de modelos do tempo, não de radar (o "a cada 15 minutos" dele aqui é
interpolado). Então o aviso diz "a partir das 15h", não "em 12 minutos". A
regra fica em `app/guarda_chuva.js`, a mesma no app e na função.

### Modo ao vivo das placas

```
dono liga no app (iniciar_ao_vivo, 5 a 120 min, só placa real)
  → a placa fica sabendo ao ligar (config_dispositivo) ou no próximo envio
    (a resposta de registrar_leituras traz "ao_vivo")
  → mede e manda a cada 5 s; o que foi medido dentro da sessão vai para
    leituras_ao_vivo (apagadas em 2 dias), não para o histórico
  → a tela lê com ao_vivo() a cada 3 s; a calibração usa a mediana de 6
    leituras (método "assistente")
  → acaba no tempo, no "Encerrar", ou se a placa perde a conexão
```

Assim o sensor de solo no ar ou na água (calibração) e o sinal medido andando
pela casa (mapa do Wi-Fi) não sujam o histórico nem disparam "hora de regar".

| Tabela | O que guarda |
| --- | --- |
| `sessoes_ao_vivo` | Cada sessão (motivo, início e fim); o Vigia marca esses períodos |
| `leituras_ao_vivo` | Leituras do modo ao vivo (2 dias) |
| `mapas_wifi`, `pontos_wifi` | Planta da casa (metros), roteador e pontos medidos (mediana, n, desvio, origem da placa) |
| `leituras_hora` | Média, mínimo e máximo de cada hora das leituras com mais de 90 dias |
| `oficiais_leituras` | Leituras horárias da estação do INMET escolhida (dado público, 400 dias) |
| `privado.uso_diario` | Quantas vezes por dia o banco acordou a função (o plano conta chamadas) |
| `privado.rotinas` | Rotinas que rodam uma vez por dia ou por mês |

### Plano grátis

O plano grátis do Supabase dá 500 MB de banco e 500 mil chamadas de funções
por mês. Às 3h, as leituras com mais de 90 dias viram média, mínimo e máximo
de cada hora (`compactar_leituras`); a série dos gráficos junta as duas
coisas, então o gráfico de meses atrás continua igual. O dono vê o uso em
Perfil → Uso do plano grátis (`uso_do_plano`).

### Agendamentos

| Quando | O quê |
| --- | --- |
| A cada minuto | Fim do banho; a cada 15 min, acorda a função para a chuva chegando |
| A cada 5 min | `vigiar_ar` (CO₂ alto) |
| A cada hora (minuto 23) | `rotinas`: 8h encomendas do dia, dia 1 às 9h relatório, 3h compactação e limpeza; com o token do INMET, acorda a função para buscar a estação |

### Testes (fora do Supabase)

```
psql … -f supabase/014_avisos_ao_vivo_ar_relatorio.sql
psql … -f testes/sql/teste_014.sql            # 13 grupos de testes, numa transação desfeita no fim
python3 testes/push/teste_funcao_local.py     # agora também chuva chegando e INMET (com servidores falsos)
```

## Abas Relatório e Alertas (015)

### Como instalar

Rode `015_relatorio_alertas.sql` no SQL Editor (depois do 014). Se o Supabase
perguntar sobre tabelas sem RLS, toque em "Run and enable RLS" (a tabela nova
já nasce com RLS). A função de avisos não muda.

### O que muda

- **"Só no app":** aviso desligado no Perfil (ou fictício com "Avisos dos
  dados fictícios" desligado, ou chuva e CO₂ no "não incomodar") vira uma
  linha com `notificacoes.so_app`: não vai para o celular, mas aparece na aba
  Alertas. A função de avisos nunca pega essas linhas (já nascem com
  `enviada_em`).
- **Lidos:** `notificacoes.lida_em`. Abrir a aba Alertas marca tudo como lido
  (`marcar_avisos_lidos`); o número no sininho, na aba e no ícone do app vem
  de `avisos_nao_lidos`. `notificacoes` entrou no tempo real, então um aviso
  novo muda o número na hora.
- **Aberto agora** (`alertas_abertos`): SOS sem resolver, chamada do quarto
  sem ninguém ir (últimas 24 h), placa sem enviar, planta pedindo água, CO₂
  alto e chuva prevista. Some quando resolve. Cada pessoa só vê o dos projetos
  que vê; o que vem de placa simulada, só o dono.
- **Relatório por período** (`resumo_periodo`), sempre com o período anterior
  do mesmo tamanho para comparar:

| Período | O quê | Comparado com |
| --- | --- | --- |
| Hoje | Desde 0h | Ontem, de 0h até esta hora |
| 7 dias | As últimas 168 horas | As 168 horas antes |
| Mês (até 12 meses atrás) | O mês; o atual, até agora | O mês anterior inteiro; para o mês atual, até o mesmo ponto |

- **Projetos do relatório** (`preferencias_relatorio`): cada pessoa escolhe os
  seus, entre os que vê; só ela lê e muda a escolha.
- O relatório do dia 1 continua igual, agora com a mesma conta
  (`relatorio_periodo`).

### Destaques sem IA, por enquanto

Os destaques saem de regras em `app/resumo.js` (testadas em
`testes/resumo.test.mjs`). Cada destaque é um objeto `{ secao, nivel, icone,
texto, url, ficticio, dados }`, com os números em `dados`. Uma IA pode, no
futuro, ler essa lista e escrever o resumo, sem mudar o banco.

### Uma limitação honesta

Enquanto a placa está calada, o banco não sabe se faltou energia ou internet
(sem internet ela continua medindo e manda depois). Por isso a caixinha diz
"placa sem enviar (energia ou internet)", e as quedas de internet aparecem
quando a placa volta.

### Testes (fora do Supabase)

```
psql … -f supabase/015_relatorio_alertas.sql
psql … -f testes/sql/teste_015.sql            # 7 grupos de testes, numa transação desfeita no fim
node --test testes/*.test.mjs                 # inclui resumo.test.mjs e alertas.test.mjs
```

## Início do jeito de cada um e SOS sem internet (016)

### Como instalar

Rode `016_inicio_facil_sos.sql` no SQL Editor (depois do 015). Se o Supabase
perguntar sobre tabelas sem RLS, toque em "Run and enable RLS" (as duas
tabelas novas já nascem com RLS).

### O que muda

| Tabela ou função | O que guarda ou faz | Quem vê |
| --- | --- | --- |
| `preferencias_inicio` | Os projetos fixados no Início e o modo fácil, por pessoa e casa | Só a própria pessoa |
| `telefones` | O celular que a pessoa cadastrou no Perfil (formato `+5511…`) | Só a própria pessoa |
| `contatos_sos(casa)` | Nome e celular dos outros moradores que veem o Fora de casa | Quem também vê o Fora de casa |

**SOS sem internet:** o app guarda no aparelho o resultado de
`contatos_sos` (atualiza sempre que abre com internet). Se o SOS não sair
(sem internet, ou o envio falhou ou demorou mais de 12 segundos), abre uma
tela com "Ligar" e "SMS" para cada contato e os números 190, 192 e 193.
Ligação e SMS usam o sinal do celular, não a internet. A localização vai no
texto do SMS só se a pessoa deixar marcado, e ela vê o texto antes de enviar.
Quando a internet volta, o Início pergunta se ainda precisa registrar o SOS no
app (vale por 12 horas). Ao sair da conta, os contatos guardados são apagados
do aparelho.

Sem internet, o app mostra a tela "Sem internet" com o botão do SOS (para
quem vê o Fora de casa) e os números de emergência, em vez de uma tela de
erro.

### Testes (fora do Supabase)

```
psql … -f supabase/016_inicio_facil_sos.sql
psql … -f testes/sql/teste_016.sql            # 4 grupos de testes, numa transação desfeita no fim
node --test testes/*.test.mjs                 # inclui sos.test.mjs (telefone, SMS, modo fácil)
```
