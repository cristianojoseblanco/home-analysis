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
