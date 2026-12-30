# App

PWA do Home Analysis: HTML, CSS e JavaScript puro + Supabase. Sem etapa de build.

| Arquivo | O que é |
|---|---|
| `index.html` | Página única do app |
| `app.js` | Telas (login, Início com projetos fixados, Fora de casa, Quarto, Encomendas, Banho, Perfil, Sem internet), barra de baixo (Início, Relatório, Alertas, Perfil), número de não lidos, rotas e acesso ao Supabase |
| `plantas.js` | Páginas das plantas e das placas |
| `estacao.js` | Estação do tempo (abas Dia a dia e Ciência) e Lembrete de guarda-chuva |
| `fontes.js` | De onde vem cada número: nosso sensor, nosso modelo ou fonte externa (ver `docs/estacao-do-tempo.md`) |
| `vigia.js` | Vigia dos dispositivos e Monitor da internet |
| `avisos.js` | Avisos no celular (Web Push): ligar em cada aparelho, preferências, últimos avisos (o desligado fica "só no app") |
| `aovivo.js`, `montagem.js` | Modo ao vivo de uma placa: sensores respondendo, dicas de fiação e a calibração do solo (mediana de 6 leituras) |
| `wifi.js`, `radio.js` | Mapa do Wi-Fi: planta, roteador, pontos medidos, modelo log-distância e mapa de calor |
| `ar.js`, `qualidade_ar.js` | CO₂ e qualidade do ar: faixas, noites e trocas de ar pela queda do CO₂ |
| `relatorio.js`, `resumo.js` | Aba Relatório: hoje, 7 dias ou mês, comparado com o período anterior; destaques por regras (sem IA, por enquanto) e os projetos que cada pessoa escolhe |
| `alertas.js` | Aba Alertas: o que está aberto agora e uma caixinha por aviso dos últimos 30 dias, por dia, com filtros |
| `facil.js` | Modo fácil: Início só com botões grandes (SOS, saí e cheguei, ajuda no quarto, banho, encomendas), do que a pessoa vê |
| `sos.js` | SOS sem internet: ligação e SMS para quem receberia o SOS (contatos guardados no aparelho) e números de emergência |
| `plano.js` | Uso do plano grátis do Supabase (só o dono) |
| `oficiais.js`, `comparar.js` | Estação do tempo × ERA5 e INMET: viés, erro, viés por hora e a reta de correção |
| `ciencia.js`, `atmosfera.js` | Contas (solo, secagem com o tempo, frentes frias, maré atmosférica, ponto de orvalho, índice de calor, umidade absoluta), testadas em `testes/` |
| `guarda_chuva.js` | Regra do guarda-chuva; a mesma roda na função de avisos do Supabase |
| `previsao.js` | Previsão do tempo do Open-Meteo (cache de 1 hora) |
| `graficos.js` | Gráficos em SVG (dado fictício sempre tracejado, listrado e com marca d'água) |
| `styles.css` | Visual (cores, cards, botões) |
| `config.js` | Project URL e chave **pública** do Supabase |
| `sw.js`, `manifest.webmanifest`, `icons/` | Para instalar na tela de início do celular, e receber os avisos |

Publicado automaticamente no GitHub Pages pelo workflow `.github/workflows/pages.yml`
sempre que algo em `app/` muda na `main`.

## Login
E-mail e senha, sem envio de e-mail (o projeto não tem SMTP próprio).
No Supabase, "Confirm email" fica desligado. Quem cria a conta só acessa
uma casa depois que um admin a adiciona em Perfil → Moradores.

Senha esquecida: um admin redefine no SQL Editor do Supabase:
```sql
update auth.users set encrypted_password = crypt('NOVA_SENHA', gen_salt('bf'))
where email = 'email@da.pessoa';
```
