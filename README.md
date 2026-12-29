# Home Analysis

App da casa: segurança, bem-estar, plantas e experimentos científicos com ESP32 — tudo num lugar só.

Cada projeto tem duas visões:
- **Simples** — o que está acontecendo e o que fazer, sem contas.
- **Ciência** — gráficos, equações, modelo ajustado e como ele funciona.

## Estrutura

| Pasta | O que tem |
|---|---|
| `app/` | O app Home Analysis (PWA, publicado no GitHub Pages) |
| `firmware/` | MicroPython dos ESP32: `comum/` (ciclo da placa, modo ao vivo, Wi-Fi, relógio, envio, fila e drivers) e uma pasta por placa (`plantas/`, `ar/`) |
| `supabase/` | SQL das tabelas, regras de acesso (RLS) e funções, em ordem numerada, e a função de avisos (`functions/notificar`, Web Push) |
| `simulador/` | Simulador de dados **fictícios** das placas (plantas: física do Sol, clima e solo; ar do quarto: balanço de massa do CO₂), roda no GitHub Actions |
| `testes/` | Testes das contas do app (`node --test testes/*.test.mjs`), do firmware com hardware falso (`python3 -m unittest discover -s testes/firmware`), do SQL (`testes/sql/`) e da função de avisos (`testes/push/`) |
| `analises/` | Notebooks e modelos físicos e estatísticos |
| `docs/` | Roteiro, esquemas elétricos, fotos das montagens e telas do app (`docs/design/`) |

## Projetos

| Projeto | Status |
|---|---|
| Fora de casa (SOS, saídas e chegadas, SOS sem internet por ligação e SMS) | Funcionando |
| Quarto da Evelyn (regras, não incomodar, ajuda) | Funcionando |
| Cacto, babosa e erva-baleeira (umidade do solo, secagem com previsão do tempo, luz, ar) | Funcionando com dados fictícios · firmware pronto · aguardando as peças |
| Avisos no celular (SOS, quarto, rega, banho, encomendas, chegadas, placa, internet, chuva, CO₂, relatório) | Funcionando |
| Estação do tempo (frentes frias, maré atmosférica, placa × previsão, placa × ERA5 e INMET) | Funcionando com dados fictícios |
| Vigia dos dispositivos e Monitor da internet | Funcionando com dados fictícios |
| Lembrete de guarda-chuva e chuva chegando | Pronto (só usa a previsão do tempo) |
| Modo ao vivo: montagem e calibração das placas | Pronto · demonstração com dados fictícios até a placa chegar |
| Mapa do Wi-Fi da casa | Pronto · exemplo com dados fictícios até a placa chegar |
| CO₂ e qualidade do ar (SCD41) | Funcionando com dados fictícios · firmware pronto |
| Relatório (hoje, 7 dias e mês, com destaques), aba Alertas e uso do plano grátis | Funcionando |
| Início do jeito de cada um (projetos fixados) e modo fácil | Funcionando |
| Sismógrafo | Em breve |

## Regras do repositório

1. **Nenhum segredo no código.** Senha do Wi-Fi, tokens dos ESP32 e a chave secreta do Supabase ficam fora do Git (`secrets.py`, `.env`). Só a chave pública do Supabase pode aparecer no app — quem protege os dados é o RLS.
2. **Toda mudança no banco é um arquivo novo em `supabase/`**, numerado (`001_...sql`, `002_...sql`), revisado antes de aplicar.
3. **Toda tabela nasce com RLS ligado** e com acesso liberado de forma explícita.
4. **Dado fictício nunca se passa por real.** Cada leitura grava se veio do simulador ou de um sensor, e o app mostra isso em todo número e gráfico (detalhes em `supabase/README.md`).
