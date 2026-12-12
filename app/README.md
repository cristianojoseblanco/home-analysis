# App

PWA do Home Analysis: HTML, CSS e JavaScript puro + Supabase. Sem etapa de build.

| Arquivo | O que é |
|---|---|
| `index.html` | Página única do app |
| `app.js` | Telas (login, Início, Fora de casa, Quarto, Perfil) e acesso ao Supabase |
| `styles.css` | Visual (cores, cards, botões) |
| `config.js` | Project URL e chave **pública** do Supabase |
| `sw.js`, `manifest.webmanifest`, `icons/` | Para instalar na tela de início do celular |

Publicado automaticamente no GitHub Pages pelo workflow `.github/workflows/pages.yml`
sempre que algo em `app/` muda na `main`.

## Login
Código de 6 dígitos por e-mail (funciona dentro do app instalado no iPhone,
diferente do link mágico, que abre no Safari).
