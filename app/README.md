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
E-mail e senha, sem envio de e-mail (o projeto não tem SMTP próprio).
No Supabase, "Confirm email" fica desligado. Quem cria a conta só acessa
uma casa depois que um admin a adiciona em Perfil → Moradores.

Senha esquecida: um admin redefine no SQL Editor do Supabase:
```sql
update auth.users set encrypted_password = crypt('NOVA_SENHA', gen_salt('bf'))
where email = 'email@da.pessoa';
```
