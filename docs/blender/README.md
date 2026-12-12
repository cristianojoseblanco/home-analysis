# Miniaturas 3D (Blender)

`gerar_renders.py` monta e renderiza as miniaturas dos projetos com o mesmo estilo:
objeto sobre base redonda, cores do app, fundo transparente.

| Arquivo | Projeto |
|---|---|
| `renders/casa.png` | Status da casa (Início) |
| `renders/porta.png` | Fora de casa |
| `renders/quarto.png` | Quarto da Evelyn |
| `renders/encomenda.png` | Encomendas |
| `renders/cacto.png` | Cactos e erva-baleeira |
| `renders/sismografo.png` | Sismógrafo |

## Rodar
- No Blender: aba **Scripting → Open → gerar_renders.py → Run Script**.
- Pelo terminal: `blender -b -P gerar_renders.py` (todas) ou `blender -b -P gerar_renders.py -- cacto` (uma).

Cores, resolução e qualidade ficam em `PARAMS` no topo do script.
Depois de renderizar, as versões leves do app (`app/img/*.webp`, 480 px) são geradas a partir de `renders/`.
