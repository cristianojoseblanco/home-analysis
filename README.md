# Home Analysis

App da casa: segurança, bem-estar, plantas e experimentos científicos com ESP32 — tudo num lugar só.

Cada projeto tem duas visões:
- **Simples** — o que está acontecendo e o que fazer, sem contas.
- **Ciência** — gráficos, equações, modelo ajustado e como ele funciona.

## Estrutura

| Pasta | O que tem |
|---|---|
| `app/` | O app Home Analysis (PWA, publicado no GitHub Pages) |
| `firmware/` | Código MicroPython dos ESP32 — uma pasta por dispositivo; `comum/` tem Wi-Fi, envio ao Supabase e OTA |
| `supabase/` | SQL das tabelas, regras de acesso (RLS) e funções, em ordem numerada |
| `analises/` | Notebooks e modelos físicos e estatísticos |
| `docs/` | Roteiro, esquemas elétricos, fotos das montagens e telas do app (`docs/design/`) |

## Projetos

| Projeto | Status |
|---|---|
| Fora de casa (SOS, saídas e chegadas) | Em desenho |
| Quarto da Evelyn (regras, não incomodar, ajuda) | Em desenho |
| Cactos e erva-baleeira (umidade do solo, modelo de secagem) | Prévia · aguardando ESP32 |
| Sismógrafo | Em breve |

## Regras do repositório

1. **Nenhum segredo no código.** Senha do Wi-Fi, tokens dos ESP32 e a chave secreta do Supabase ficam fora do Git (`secrets.py`, `.env`). Só a chave pública do Supabase pode aparecer no app — quem protege os dados é o RLS.
2. **Toda mudança no banco é um arquivo novo em `supabase/`**, numerado (`001_...sql`, `002_...sql`), revisado antes de aplicar.
3. **Toda tabela nasce com RLS ligado** e com acesso liberado de forma explícita.
