"""
Home Analysis — miniaturas 3D dos projetos (Blender).

Gera um PNG com fundo transparente para cada projeto, no mesmo estilo:
objeto de "brinquedo" sobre uma base redonda, cores do app, luz suave.

Como rodar:
  • No Blender: aba Scripting → Open → este arquivo → Run Script
    (os PNGs vão para a pasta "renders" ao lado deste arquivo).
  • Sem abrir o Blender:  blender -b -P gerar_renders.py
  • Só uma cena:          blender -b -P gerar_renders.py -- cacto

Para mudar cores, tamanho da imagem ou qualidade, edite PARAMS abaixo.
"""
import math
import os
import sys

import bpy

# ---------------------------------------------------------------------
# PARAMS — tudo que é ajustável fica aqui
# ---------------------------------------------------------------------
PARAMS = {
    "resolucao": 768,          # pixels (quadrado)
    "amostras": 64,            # qualidade do Cycles (mais = mais lento)
    "pasta_saida": os.path.join(os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ".", "renders"),
    "cores": {
        "base": "#E2D3C1",
        "creme": "#F3E9DD",
        "creme_escuro": "#E2D3C1",
        "terracota": "#C2532B",
        "pessego": "#F2A27E",
        "escuro": "#2A2730",
        "madeira": "#B98A5E",
        "madeira_escura": "#8A5E3B",
        "branco": "#FBF8F3",
        "lavanda": "#B7A6D6",
        "roxo": "#5B3E96",
        "verde": "#6E9E5E",
        "verde_escuro": "#4E7A45",
        "terra": "#5A3E2E",
        "papelao": "#C9A27A",
        "fita": "#E8D3B0",
        "janela": "#FFE7C2",
        "rosa": "#E98AA8",
        "vermelho": "#D7263D",
        "vermelho_escuro": "#A3192B",
        "metal": "#C9C2CC",
        "dourado": "#E8B44A",
        "azulejo": "#DCEAF0",
        "agua": "#8FC9E8",
        "verde_claro": "#8DBE7E",
        "aloe": "#7FAF8A",
        "azul": "#4D7FB8",
        "cinza": "#8A8590",
        "cobre": "#B87333",
        "laser": "#FF3B30",
        "frio": "#5B8FD6",
        "morno": "#F2C14E",
        "quente": "#E0533A",
        "hibisco": "#B0234E",
        "rosa_ph": "#E77FB0",
        "roxo_ph": "#6A3D9A",
    },
    # fonte do texto "SOS" (se não existir, usa a fonte padrão do Blender)
    "fonte_sos": "",
}

B = 0.16  # altura da base redonda (os objetos ficam em cima dela)


# ---------------------------------------------------------------------
# Utilitários
# ---------------------------------------------------------------------
def hex_rgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, 1.0)


_mats = {}


def mat(nome, rugosidade=0.55, emissao=0.0):
    chave = (nome, rugosidade, emissao)
    if chave in _mats:
        return _mats[chave]
    m = bpy.data.materials.new(f"{nome}_{rugosidade}_{emissao}")
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    cor = hex_rgb(PARAMS["cores"][nome])
    p.inputs["Base Color"].default_value = cor
    p.inputs["Roughness"].default_value = rugosidade
    if emissao:
        p.inputs["Emission Color"].default_value = cor
        p.inputs["Emission Strength"].default_value = emissao
    _mats[chave] = m
    return m


def acabamento(obj, material, bevel=0.0, suave=True):
    obj.data.materials.append(material)
    if bevel:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 4
        mod.limit_method = "ANGLE"
    if suave:
        bpy.context.view_layer.objects.active = obj
        try:
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))
        except Exception:
            bpy.ops.object.shade_smooth()
    return obj


def caixa(tam, loc, material, bevel=0.03, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = tam
    bpy.ops.object.transform_apply(scale=True)
    return acabamento(o, material, bevel)


def cilindro(r, altura, loc, material, rot=(0, 0, 0), vertices=48, bevel=0.02):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=altura, location=loc, rotation=rot, vertices=vertices)
    return acabamento(bpy.context.object, material, bevel)


def esfera(r, loc, material, escala=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=48, ring_count=24)
    o = bpy.context.object
    o.scale = escala
    return acabamento(o, material)


def cone(r1, r2, altura, loc, material, vertices=48, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cone_add(radius1=r1, radius2=r2, depth=altura, location=loc, vertices=vertices, rotation=rot)
    return acabamento(bpy.context.object, material, 0.02)


def poligono(pontos_xz, espessura, loc, material, rot_z=45, bevel=0.03):
    """Forma plana (lista de pontos x,z) com espessura, virada para a câmera."""
    import bmesh
    malha = bpy.data.meshes.new("poligono")
    obj = bpy.data.objects.new("poligono", malha)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    frente = [bm.verts.new((x, 0, z)) for x, z in pontos_xz]
    face = bm.faces.new(frente)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    novos = [g for g in ext["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=novos, vec=(0, espessura, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(malha)
    bm.free()
    obj.location = loc
    obj.rotation_euler = (0, 0, math.radians(rot_z))
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return acabamento(obj, material, bevel, suave=False)


def pontos_lua(R=0.55, r=0.47, dx=0.26, dz=0.16, n=160):
    dentro_menor = lambda x, z: (x - dx) ** 2 + (z - dz) ** 2 < r ** 2
    externo = [(R * math.cos(2 * math.pi * i / n), R * math.sin(2 * math.pi * i / n)) for i in range(n)]
    # gira a lista para começar num ponto fora do círculo menor
    k = next(i for i, p in enumerate(externo) if dentro_menor(*p) and not dentro_menor(*externo[i - 1]))
    externo = externo[k:] + externo[:k]
    arco_ext = [p for p in externo if not dentro_menor(*p)]
    a0 = math.atan2(arco_ext[-1][1] - dz, arco_ext[-1][0] - dx)
    a1 = math.atan2(arco_ext[0][1] - dz, arco_ext[0][0] - dx)
    # dos dois sentidos possíveis, usa o arco que fica dentro do círculo maior
    for sentido in (1, -1):
        delta = (a1 - a0) % (2 * math.pi) if sentido == 1 else -((a0 - a1) % (2 * math.pi))
        meio = a0 + delta / 2
        if (dx + r * math.cos(meio)) ** 2 + (dz + r * math.sin(meio)) ** 2 < R ** 2:
            break
    interno = [(dx + r * math.cos(a0 + delta * j / 60), dz + r * math.sin(a0 + delta * j / 60)) for j in range(1, 60)]
    return arco_ext + interno


def base_redonda(r=1.55):
    cilindro(r, B, (0, 0, B / 2), mat("base", 0.7), vertices=96, bevel=0.05)


# ---------------------------------------------------------------------
# Cena: câmera, luz, sombra e render
# ---------------------------------------------------------------------
def limpar():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def preparar_cena(alvo_z=0.6, escala_camera=4.2, camera=(7, -7, 6.6), sombra=True):
    cena = bpy.context.scene
    cena.render.engine = "CYCLES"
    cena.cycles.device = "CPU"
    cena.cycles.samples = PARAMS["amostras"]
    cena.cycles.use_denoising = True
    cena.render.film_transparent = True
    cena.render.resolution_x = PARAMS["resolucao"]
    cena.render.resolution_y = PARAMS["resolucao"]
    cena.render.image_settings.file_format = "PNG"
    cena.render.image_settings.color_mode = "RGBA"
    cena.view_settings.view_transform = "Standard"

    mundo = bpy.data.worlds.new("mundo")
    mundo.use_nodes = True
    fundo = mundo.node_tree.nodes["Background"]
    fundo.inputs["Color"].default_value = hex_rgb("#FFF4E8")
    fundo.inputs["Strength"].default_value = 0.45
    cena.world = mundo

    bpy.ops.object.empty_add(location=(0, 0, alvo_z))
    alvo = bpy.context.object

    bpy.ops.object.camera_add(location=camera)
    cam = bpy.context.object
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = escala_camera
    c = cam.constraints.new("TRACK_TO")
    c.target = alvo
    cena.camera = cam

    bpy.ops.object.light_add(type="SUN", location=(-2, -4, 10))
    sol = bpy.context.object
    sol.data.energy = 2.4
    sol.data.angle = math.radians(18)
    c = sol.constraints.new("TRACK_TO")
    c.target = alvo

    # chão invisível que só recebe a sombra
    if sombra:
        bpy.ops.mesh.primitive_plane_add(size=20, location=(0, 0, 0))
        chao = bpy.context.object
        chao.is_shadow_catcher = True


def renderizar(nome):
    os.makedirs(PARAMS["pasta_saida"], exist_ok=True)
    caminho = os.path.join(PARAMS["pasta_saida"], f"{nome}.png")
    bpy.context.scene.render.filepath = caminho
    bpy.ops.render.render(write_still=True)
    print("ok:", caminho)


# ---------------------------------------------------------------------
# Objetos
# ---------------------------------------------------------------------
def cena_casa():
    base_redonda()
    caixa((1.5, 1.2, 0.95), (0, 0, B + 0.475), mat("creme"), 0.04)
    cone(1.22, 0, 0.75, (0, 0, B + 0.95 + 0.37), mat("terracota", 0.6), vertices=4, rot=(0, 0, math.radians(45)))
    caixa((0.18, 0.18, 0.45), (0.38, 0.22, B + 1.45), mat("creme_escuro"), 0.02)
    caixa((0.32, 0.06, 0.52), (0.33, -0.6, B + 0.26), mat("madeira_escura"), 0.02)
    esfera(0.03, (0.43, -0.64, B + 0.26), mat("pessego", 0.3))
    caixa((0.34, 0.05, 0.3), (-0.33, -0.6, B + 0.55), mat("janela", 0.3, 0.6), 0.015)
    caixa((0.05, 0.3, 0.3), (0.75, -0.05, B + 0.55), mat("janela", 0.3, 0.6), 0.015)
    cilindro(0.06, 0.35, (-1.05, 0.55, B + 0.17), mat("madeira_escura"))
    esfera(0.32, (-1.05, 0.55, B + 0.55), mat("verde"))
    esfera(0.2, (1.0, -0.85, B + 0.18), mat("verde_escuro"), (1, 1, 0.8))
    renderizar("casa")


def cena_porta():
    base_redonda()
    caixa((0.12, 0.14, 1.55), (-0.5, 0, B + 0.775), mat("creme_escuro"), 0.02)
    caixa((0.12, 0.14, 1.55), (0.5, 0, B + 0.775), mat("creme_escuro"), 0.02)
    caixa((1.12, 0.14, 0.12), (0, 0, B + 1.55), mat("creme_escuro"), 0.02)
    # porta entreaberta (dobradiça no lado esquerdo)
    ang = math.radians(-38)
    w = 0.86
    cx = -0.44 + (w / 2) * math.cos(ang)
    cy = (w / 2) * math.sin(ang)
    caixa((w, 0.06, 1.46), (cx, cy, B + 0.75), mat("terracota", 0.55), 0.02, rot=(0, 0, ang))
    kx = -0.44 + (w - 0.1) * math.cos(ang)
    ky = (w - 0.1) * math.sin(ang) - 0.05
    esfera(0.04, (kx, ky, B + 0.75), mat("pessego", 0.3))
    caixa((0.9, 0.5, 0.03), (0, -0.62, B + 0.015), mat("escuro", 0.8), 0.01)
    # luz de dentro
    caixa((0.86, 0.02, 1.4), (0, 0.05, B + 0.72), mat("janela", 0.4, 1.2), 0.0)
    cilindro(0.17, 0.3, (0.95, -0.35, B + 0.15), mat("terracota"))
    esfera(0.2, (0.95, -0.35, B + 0.42), mat("verde"), (1, 1, 1.1))
    renderizar("porta")


def cena_quarto():
    base_redonda()
    caixa((1.1, 1.55, 0.24), (-0.15, 0.05, B + 0.14), mat("madeira"), 0.03)
    caixa((1.1, 0.1, 0.62), (-0.15, 0.82, B + 0.33), mat("madeira_escura"), 0.03)
    caixa((1.0, 1.45, 0.18), (-0.15, 0.03, B + 0.35), mat("branco", 0.7), 0.06)
    caixa((1.05, 0.92, 0.07), (-0.15, -0.25, B + 0.46), mat("lavanda", 0.8), 0.03)
    caixa((0.7, 0.3, 0.13), (-0.15, 0.56, B + 0.5), mat("branco", 0.7), 0.06)
    caixa((0.36, 0.36, 0.38), (0.75, 0.6, B + 0.19), mat("madeira"), 0.03)
    cilindro(0.03, 0.3, (0.75, 0.6, B + 0.53), mat("escuro"))
    cone(0.16, 0.09, 0.18, (0.75, 0.6, B + 0.72), mat("pessego", 0.5, 0.8))
    cilindro(0.55, 0.02, (0.65, -0.65, B + 0.01), mat("roxo", 0.9), vertices=64, bevel=0.005)
    renderizar("quarto")


def cena_encomenda():
    base_redonda()
    caixa((0.95, 0.75, 0.62), (-0.1, -0.05, B + 0.31), mat("papelao", 0.75), 0.02)
    caixa((0.97, 0.16, 0.01), (-0.1, -0.05, B + 0.625), mat("fita", 0.5), 0.0)
    caixa((0.16, 0.77, 0.63), (-0.1, -0.05, B + 0.31), mat("fita", 0.5), 0.0)
    caixa((0.3, 0.01, 0.2), (0.15, -0.43, B + 0.36), mat("branco", 0.5), 0.0)
    rot = (0, 0, math.radians(18))
    caixa((0.55, 0.48, 0.38), (-0.12, -0.02, B + 0.62 + 0.19), mat("papelao", 0.75), 0.02, rot=rot)
    caixa((0.57, 0.11, 0.01), (-0.12, -0.02, B + 0.62 + 0.385), mat("fita", 0.5), 0.0, rot=rot)
    caixa((0.42, 0.36, 0.3), (0.85, 0.35, B + 0.15), mat("terracota", 0.6), 0.03, rot=(0, 0, math.radians(-12)))
    renderizar("encomenda")


def cena_cacto():
    base_redonda()
    cilindro(0.38, 0.5, (0, 0, B + 0.25), mat("terracota", 0.7))
    cilindro(0.43, 0.12, (0, 0, B + 0.5), mat("terracota", 0.7))
    cilindro(0.37, 0.02, (0, 0, B + 0.555), mat("terra", 0.9))
    verde = mat("verde", 0.6)
    cilindro(0.17, 0.75, (0, 0, B + 0.93), verde, vertices=12, bevel=0.06)
    esfera(0.17, (0, 0, B + 1.3), verde)
    # braços
    cilindro(0.09, 0.22, (0.2, 0, B + 0.95), verde, rot=(0, math.radians(90), 0), vertices=10, bevel=0.03)
    cilindro(0.09, 0.3, (0.3, 0, B + 1.1), verde, vertices=10, bevel=0.03)
    esfera(0.09, (0.3, 0, B + 1.25), verde)
    cilindro(0.08, 0.2, (-0.18, 0, B + 0.82), verde, rot=(0, math.radians(90), 0), vertices=10, bevel=0.03)
    cilindro(0.08, 0.22, (-0.27, 0, B + 0.93), verde, vertices=10, bevel=0.03)
    esfera(0.08, (-0.27, 0, B + 1.04), verde)
    esfera(0.07, (0, 0, B + 1.47), mat("rosa", 0.5), (1, 1, 0.7))
    # vasinho com suculenta
    cilindro(0.2, 0.26, (0.9, -0.45, B + 0.13), mat("creme", 0.6))
    esfera(0.17, (0.9, -0.45, B + 0.32), mat("verde_escuro", 0.6), (1, 1, 0.75))
    renderizar("cacto")


def cena_sismografo():
    base_redonda()
    caixa((1.4, 0.8, 0.2), (0, 0, B + 0.1), mat("escuro", 0.5), 0.04)
    caixa((0.1, 0.14, 0.5), (-0.58, 0.1, B + 0.45), mat("creme_escuro"), 0.02)
    caixa((0.1, 0.14, 0.5), (0.58, 0.1, B + 0.45), mat("creme_escuro"), 0.02)
    cilindro(0.26, 1.06, (0, 0.1, B + 0.66), mat("branco", 0.6), rot=(0, math.radians(90), 0))
    # linhas do sismograma em volta do papel
    bpy.ops.mesh.primitive_torus_add(major_radius=0.262, minor_radius=0.012, location=(-0.12, 0.1, B + 0.66), rotation=(0, math.radians(90), 0))
    acabamento(bpy.context.object, mat("vermelho", 0.4))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.262, minor_radius=0.008, location=(0.2, 0.1, B + 0.66), rotation=(0, math.radians(90), 0))
    acabamento(bpy.context.object, mat("terracota", 0.4))
    # haste com a caneta encostando no papel
    cilindro(0.035, 0.85, (0.15, -0.3, B + 0.62), mat("madeira_escura"))
    caixa((0.06, 0.42, 0.05), (0.15, -0.12, B + 1.02), mat("terracota"), 0.01)
    cone(0.04, 0.0, 0.1, (0.15, 0.06, B + 0.95), mat("vermelho", 0.4), rot=(math.radians(180), 0, 0))
    esfera(0.1, (0.15, -0.3, B + 1.05), mat("pessego", 0.4))
    # caixinha do ESP32
    caixa((0.3, 0.22, 0.1), (-0.45, -0.25, B + 0.25), mat("verde_escuro", 0.4), 0.015)
    renderizar("sismografo")


def cena_sos():
    escuro = mat("escuro", 0.45)
    cilindro(1.3, 0.28, (0, 0, 0.14), escuro, vertices=96, bevel=0.08)
    m = mat("metal", 0.25)
    m.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.85
    cilindro(1.08, 0.16, (0, 0, 0.34), m, vertices=96, bevel=0.05)
    cilindro(0.98, 0.1, (0, 0, 0.44), mat("vermelho_escuro", 0.5), vertices=96, bevel=0.03)
    vermelho = mat("vermelho", 0.18)
    p = vermelho.node_tree.nodes["Principled BSDF"]
    p.inputs["Coat Weight"].default_value = 0.6
    p.inputs["Coat Roughness"].default_value = 0.08
    cilindro(0.9, 0.34, (0, 0, 0.62), vermelho, vertices=128, bevel=0.16)
    bpy.ops.object.text_add(location=(0, -0.02, 0.785))
    txt = bpy.context.object
    txt.data.body = "SOS"
    txt.data.align_x = "CENTER"
    txt.data.align_y = "CENTER"
    txt.data.size = 0.62
    txt.data.extrude = 0.025
    txt.data.bevel_depth = 0.008
    fonte = PARAMS["fonte_sos"]
    if fonte and os.path.exists(fonte):
        txt.data.font = bpy.data.fonts.load(fonte)
    txt.data.materials.append(mat("branco", 0.35))
    bpy.ops.object.light_add(type="AREA", location=(-1.5, -2.5, 4))
    luz = bpy.context.object
    luz.data.energy = 220
    luz.data.size = 2.5
    c = luz.constraints.new("TRACK_TO")
    c.target = bpy.data.objects["Empty"]
    renderizar("sos")


def cena_chuveiro():
    base_redonda()
    # parede de azulejo e piso
    caixa((1.7, 0.12, 1.9), (0, 0.75, B + 0.95), mat("azulejo", 0.35), 0.03)
    for i in range(1, 4):
        caixa((1.7, 0.125, 0.015), (0, 0.75, B + i * 0.48), mat("branco", 0.5), 0.0)
    caixa((1.3, 1.0, 0.08), (0, 0.15, B + 0.04), mat("branco", 0.4), 0.03)
    m = mat("metal", 0.25)
    m.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.85
    cilindro(0.04, 1.3, (0, 0.62, B + 1.1), m)
    cilindro(0.04, 0.45, (0, 0.42, B + 1.75), m, rot=(math.radians(90), 0, 0))
    cilindro(0.26, 0.1, (0, 0.2, B + 1.7), mat("branco", 0.3), rot=(math.radians(15), 0, 0))
    cilindro(0.08, 0.12, (0.32, 0.62, B + 1.0), mat("terracota", 0.4), rot=(math.radians(90), 0, 0))
    agua = mat("agua", 0.1)
    for (x, y, z) in [(-0.12, 0.15, 1.35), (0.1, 0.2, 1.2), (0.0, 0.1, 1.0), (-0.15, 0.25, 0.85), (0.14, 0.12, 0.7), (-0.05, 0.18, 0.5), (0.08, 0.05, 0.35)]:
        esfera(0.045, (x, y, B + z), agua, (1, 1, 1.5))
    renderizar("chuveiro")


# ---------------------------------------------------------------------
# Ícones pequenos (sem base, para botões)
# ---------------------------------------------------------------------
def icone_sai():
    caixa((0.1, 0.1, 1.1), (-0.35, 0.1, 0.55), mat("creme_escuro"), 0.02)
    caixa((0.1, 0.1, 1.1), (0.35, 0.1, 0.55), mat("creme_escuro"), 0.02)
    caixa((0.8, 0.1, 0.1), (0, 0.1, 1.1), mat("creme_escuro"), 0.02)
    caixa((0.6, 0.02, 1.0), (0, 0.12, 0.52), mat("janela", 0.4, 1.0), 0.0)
    ang = math.radians(-50)
    caixa((0.62, 0.05, 1.0), (-0.3 + 0.31 * math.cos(ang), 0.1 + 0.31 * math.sin(ang), 0.52), mat("terracota"), 0.02, rot=(0, 0, ang))
    # seta saindo
    seta = [(-0.3, -0.07), (0.1, -0.07), (0.1, -0.2), (0.38, 0.0), (0.1, 0.2), (0.1, 0.07), (-0.3, 0.07)]
    poligono([(x, z + 0.4) for x, z in seta], 0.12, (0.45, -0.55, 0), mat("dourado", 0.4), bevel=0.025)
    renderizar("icone_sai")


def icone_caminho():
    corpo = mat("terracota", 0.45)
    cilindro(0.5, 0.3, (0, 0, 0.6), corpo, rot=(math.radians(90), 0, 0), bevel=0.06)
    cilindro(0.42, 0.04, (0, -0.15, 0.6), mat("branco", 0.4), rot=(math.radians(90), 0, 0), bevel=0.0)
    caixa((0.05, 0.03, 0.28), (0, -0.18, 0.72), mat("escuro"), 0.01)
    caixa((0.05, 0.03, 0.22), (0.08, -0.18, 0.55), mat("escuro"), 0.01, rot=(0, math.radians(-60), 0))
    esfera(0.05, (0, -0.19, 0.6), mat("terracota", 0.3))
    esfera(0.17, (-0.32, 0, 1.08), mat("dourado", 0.3))
    esfera(0.17, (0.32, 0, 1.08), mat("dourado", 0.3))
    cilindro(0.05, 0.2, (-0.3, 0, 0.12), mat("escuro"), rot=(0, math.radians(25), 0))
    cilindro(0.05, 0.2, (0.3, 0, 0.12), mat("escuro"), rot=(0, math.radians(-25), 0))
    renderizar("icone_caminho")


def icone_cheguei():
    verde = mat("verde", 0.4)
    esfera(0.42, (0, 0, 1.0), verde)
    cone(0.36, 0.0, 0.62, (0, 0, 0.55), verde, rot=(math.radians(180), 0, 0))
    esfera(0.18, (0, -0.32, 1.02), mat("branco", 0.4), (1, 0.5, 1))
    cilindro(0.35, 0.05, (0, 0, 0.03), mat("verde_escuro", 0.6), bevel=0.02)
    renderizar("icone_cheguei")


def icone_lua():
    pts = [(x, z + 0.65) for x, z in pontos_lua()]
    poligono(pts, 0.22, (0, 0, 0), mat("lavanda", 0.4), bevel=0.06)
    esfera(0.08, (0.32, -0.2, 1.12), mat("dourado", 0.3))
    esfera(0.055, (0.5, -0.05, 0.85), mat("dourado", 0.3))
    renderizar("icone_lua")


def icone_sino():
    ouro = mat("dourado", 0.3)
    cone(0.5, 0.26, 0.6, (0, 0, 0.55), ouro)
    esfera(0.27, (0, 0, 0.85), ouro)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.5, minor_radius=0.06, location=(0, 0, 0.26))
    acabamento(bpy.context.object, ouro)
    esfera(0.11, (0, 0, 0.12), mat("terracota", 0.4))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.08, minor_radius=0.03, location=(0, 0, 1.15), rotation=(math.radians(90), 0, 0))
    acabamento(bpy.context.object, ouro)
    renderizar("icone_sino")


def icone_recebida():
    caixa((0.85, 0.7, 0.6), (-0.05, 0.05, 0.3), mat("papelao", 0.75), 0.02)
    caixa((0.87, 0.15, 0.01), (-0.05, 0.05, 0.605), mat("fita", 0.5), 0.0)
    caixa((0.15, 0.72, 0.61), (-0.05, 0.05, 0.3), mat("fita", 0.5), 0.0)
    verde = mat("verde", 0.35)
    cilindro(0.3, 0.1, (0.42, -0.42, 0.72), verde, rot=(math.radians(90), 0, math.radians(45)), bevel=0.04)
    visto = [(-0.15, 0.0), (-0.05, -0.1), (0.16, 0.13), (0.11, 0.18), (-0.05, 0.02), (-0.1, 0.05)]
    poligono([(x, z + 0.72) for x, z in visto], 0.05, (0.42 + 0.06 * 0.707, -0.42 - 0.06 * 0.707, 0), mat("branco", 0.4), bevel=0.01)
    renderizar("icone_recebida")


def icone_casa():
    caixa((0.9, 0.75, 0.6), (0, 0, 0.3), mat("creme"), 0.03)
    cone(0.78, 0, 0.5, (0, 0, 0.6 + 0.24), mat("terracota", 0.6), vertices=4, rot=(0, 0, math.radians(45)))
    caixa((0.22, 0.05, 0.36), (0.18, -0.38, 0.18), mat("madeira_escura"), 0.015)
    caixa((0.22, 0.05, 0.2), (-0.2, -0.38, 0.36), mat("janela", 0.3, 0.8), 0.01)
    caixa((0.05, 0.2, 0.2), (0.46, 0.0, 0.36), mat("janela", 0.3, 0.8), 0.01)
    esfera(0.18, (0.55, -0.45, 0.15), mat("verde"))
    renderizar("icone_casa")


ICONES = {
    "icone_sai": icone_sai,
    "icone_caminho": icone_caminho,
    "icone_cheguei": icone_cheguei,
    "icone_lua": icone_lua,
    "icone_sino": icone_sino,
    "icone_recebida": icone_recebida,
    "icone_casa": icone_casa,
}


def folha(loc, comprimento, largura, angulo_z, inclinacao, material):
    """Folha alongada (esfera achatada) saindo do centro."""
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=loc, segments=24, ring_count=12)
    o = bpy.context.object
    o.scale = (comprimento, largura, largura * 0.35)
    o.rotation_euler = (0, -inclinacao, angulo_z)
    return acabamento(o, material)


def cena_erva_baleeira():
    base_redonda()
    cilindro(0.36, 0.48, (0, 0, B + 0.24), mat("terracota", 0.7))
    cilindro(0.4, 0.1, (0, 0, B + 0.48), mat("terracota", 0.7))
    cilindro(0.35, 0.02, (0, 0, B + 0.53), mat("terra", 0.9))
    verde = mat("verde", 0.55)
    claro = mat("verde_claro", 0.55)
    for i, (x, y, h) in enumerate([(0, 0, 1.0), (0.12, 0.08, 0.85), (-0.12, -0.05, 0.9), (0.05, -0.14, 0.75)]):
        cilindro(0.025, h, (x, y, B + 0.53 + h / 2), mat("madeira_escura"), vertices=8, bevel=0.0)
        for j in range(4):
            ang = math.radians(j * 90 + i * 37)
            z = B + 0.53 + h * (0.45 + 0.17 * j)
            folha((x + 0.16 * math.cos(ang), y + 0.16 * math.sin(ang), z), 0.2, 0.07, ang, math.radians(25), verde if j % 2 else claro)
        for k in range(5):
            a = math.radians(k * 72)
            esfera(0.03, (x + 0.04 * math.cos(a), y + 0.04 * math.sin(a), B + 0.53 + h + 0.03), mat("branco", 0.5))
    renderizar("erva_baleeira")


def cena_babosa():
    base_redonda()
    cilindro(0.4, 0.42, (0, 0, B + 0.21), mat("creme", 0.6))
    cilindro(0.44, 0.08, (0, 0, B + 0.42), mat("creme_escuro", 0.6))
    cilindro(0.39, 0.02, (0, 0, B + 0.46), mat("terra", 0.9))
    aloe = mat("aloe", 0.45)
    for anel, (n, incl, alt, r) in enumerate([(7, 55, 0.75, 0.09), (5, 30, 0.85, 0.08), (3, 12, 0.7, 0.07)]):
        for i in range(n):
            ang = 2 * math.pi * i / n + anel * 0.4
            dx, dy = math.cos(ang), math.sin(ang)
            inc = math.radians(incl)
            cx = dx * math.sin(inc) * alt / 2
            cy = dy * math.sin(inc) * alt / 2
            cz = B + 0.48 + math.cos(inc) * alt / 2
            bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=0.005, depth=alt, location=(cx, cy, cz), vertices=12)
            o = bpy.context.object
            o.scale = (1, 0.55, 1)
            o.rotation_euler = (0, inc, ang)
            o.rotation_mode = "ZYX"
            o.rotation_euler = (0, inc, ang)
            acabamento(o, aloe)
    renderizar("babosa")


def cena_maquina():
    base_redonda()
    caixa((1.0, 0.95, 1.15), (0, 0, B + 0.575), mat("branco", 0.4), 0.06)
    caixa((1.0, 0.95, 0.2), (0, 0, B + 1.05), mat("creme_escuro", 0.4), 0.04)
    cilindro(0.33, 0.06, (0, -0.49, B + 0.5), mat("metal", 0.3), rot=(math.radians(90), 0, 0))
    cilindro(0.26, 0.07, (0, -0.5, B + 0.5), mat("agua", 0.1), rot=(math.radians(90), 0, 0))
    cilindro(0.07, 0.05, (0.3, -0.48, B + 1.05), mat("terracota", 0.4), rot=(math.radians(90), 0, 0))
    for i in range(3):
        esfera(0.03, (-0.3 + i * 0.1, -0.48, B + 1.05), mat("escuro", 0.4))
    # o sensor de vibração em cima
    caixa((0.18, 0.12, 0.04), (0.2, 0.15, B + 1.17), mat("verde_escuro", 0.4), 0.01)
    renderizar("maquina")


def cena_botijao():
    base_redonda()
    caixa((1.1, 1.1, 0.1), (0, 0, B + 0.05), mat("cinza", 0.5), 0.03)
    caixa((0.26, 0.05, 0.12), (0.3, -0.56, B + 0.06), mat("escuro", 0.4), 0.01)
    caixa((0.18, 0.02, 0.07), (0.3, -0.585, B + 0.065), mat("verde_claro", 0.3, 0.6), 0.0)
    corpo = mat("azul", 0.35)
    cilindro(0.42, 0.75, (0, 0, B + 0.55), corpo, bevel=0.12)
    esfera(0.42, (0, 0, B + 0.93), corpo, (1, 1, 0.45))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.26, minor_radius=0.04, location=(0, 0, B + 1.15))
    acabamento(bpy.context.object, mat("metal", 0.3))
    cilindro(0.06, 0.18, (0, 0, B + 1.17), mat("dourado", 0.3))
    renderizar("botijao")


def cena_remedios():
    base_redonda()
    branco = mat("branco", 0.4)
    # armário oco: fundo, laterais, topo, base e prateleira
    caixa((1.0, 0.05, 1.1), (0, 0.32, B + 0.55), mat("creme_escuro", 0.6), 0.01)
    caixa((0.05, 0.45, 1.1), (-0.475, 0.1, B + 0.55), branco, 0.015)
    caixa((0.05, 0.45, 1.1), (0.475, 0.1, B + 0.55), branco, 0.015)
    caixa((1.0, 0.45, 0.05), (0, 0.1, B + 1.08), branco, 0.015)
    caixa((1.0, 0.45, 0.05), (0, 0.1, B + 0.025), branco, 0.015)
    caixa((0.9, 0.42, 0.03), (0, 0.1, B + 0.55), branco, 0.01)
    cores = ["terracota", "verde", "lavanda", "dourado", "pessego", "azul"]
    for i, c in enumerate(cores):
        x = -0.28 + (i % 3) * 0.28
        z = B + 0.17 + (i // 3) * 0.53
        cilindro(0.08, 0.24, (x, 0.12, z), mat(c, 0.4))
        cilindro(0.085, 0.05, (x, 0.12, z + 0.14), branco)
    # porta aberta para a direita, sem esconder os frascos
    ang = math.radians(-35)
    caixa((0.98, 0.05, 1.08), (0.5 + 0.49 * math.cos(ang), -0.13 + 0.49 * math.sin(ang), B + 0.55), mat("creme", 0.4), 0.03, rot=(0, 0, ang))
    cilindro(0.07, 0.16, (-0.6, -0.55, B + 0.07), mat("terracota", 0.3), rot=(0, math.radians(90), math.radians(30)))
    renderizar("remedios")


def cena_correio():
    base_redonda()
    cilindro(0.06, 0.8, (0, 0, B + 0.4), mat("madeira_escura"))
    caixa((0.5, 0.85, 0.4), (0, 0, B + 0.95), mat("terracota", 0.5), 0.03)
    cilindro(0.25, 0.85, (0, 0, B + 1.15), mat("terracota", 0.5), rot=(math.radians(90), 0, 0))
    caixa((0.3, 0.02, 0.2), (0, -0.44, B + 0.98), mat("escuro", 0.5), 0.0)
    caixa((0.32, 0.02, 0.22), (0, -0.5, B + 1.25), mat("branco", 0.5), 0.0, rot=(math.radians(-20), 0, 0))
    caixa((0.04, 0.04, 0.35), (0.3, 0.1, B + 1.1), mat("vermelho", 0.4), 0.01)
    caixa((0.04, 0.18, 0.1), (0.3, 0.18, B + 1.22), mat("vermelho", 0.4), 0.01)
    renderizar("correio")


def cena_chaves():
    base_redonda()
    metal = mat("dourado", 0.25)
    metal.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.7
    bpy.ops.mesh.primitive_torus_add(major_radius=0.25, minor_radius=0.03, location=(0, 0, B + 0.04))
    acabamento(bpy.context.object, mat("metal", 0.3))
    for ang, cor in [(-0.5, metal), (0.6, mat("metal", 0.3))]:
        dx, dy = math.cos(ang), math.sin(ang)
        cilindro(0.15, 0.05, (0.3 * dx, 0.3 * dy, B + 0.04), cor)
        caixa((0.6, 0.1, 0.04), (0.65 * dx, 0.65 * dy, B + 0.04), cor, 0.01, rot=(0, 0, ang))
        caixa((0.08, 0.08, 0.04), (0.8 * dx + 0.06 * dy, 0.8 * dy - 0.06 * dx, B + 0.04), cor, 0.01, rot=(0, 0, ang))
    cilindro(0.25, 0.1, (-0.45, -0.35, B + 0.07), mat("branco", 0.4), bevel=0.04)
    cilindro(0.12, 0.02, (-0.45, -0.35, B + 0.125), mat("terracota", 0.4), bevel=0.0)
    renderizar("chaves")


def cena_tv():
    base_redonda()
    caixa((1.5, 0.12, 0.9), (0, 0.2, B + 0.75), mat("escuro", 0.3), 0.03)
    caixa((1.38, 0.02, 0.78), (0, 0.13, B + 0.75), mat("azul", 0.2, 0.25), 0.0)
    caixa((0.1, 0.1, 0.25), (0, 0.25, B + 0.18), mat("escuro", 0.4), 0.02)
    caixa((0.5, 0.3, 0.05), (0, 0.25, B + 0.03), mat("escuro", 0.4), 0.02)
    caixa((0.18, 0.5, 0.06), (0.55, -0.55, B + 0.03), mat("cinza", 0.5), 0.03, rot=(0, 0, math.radians(20)))
    esfera(0.035, (0.5, -0.38, B + 0.07), mat("vermelho", 0.4))
    for i in range(4):
        esfera(0.025, (0.58 - 0.02 * i, -0.5 - 0.06 * i, B + 0.07), mat("branco", 0.4))
    renderizar("tv")


def cena_energia():
    base_redonda()
    vidro = mat("janela", 0.2, 1.5)
    esfera(0.4, (0, 0, B + 1.0), vidro, (1, 1, 1.1))
    cone(0.22, 0.17, 0.25, (0, 0, B + 0.62), mat("janela", 0.3, 0.8))
    m = mat("metal", 0.3)
    for i in range(4):
        cilindro(0.18, 0.05, (0, 0, B + 0.48 - i * 0.07), m)
    cilindro(0.08, 0.06, (0, 0, B + 0.2), mat("escuro", 0.4))
    caixa((0.35, 0.22, 0.5), (0.75, -0.3, B + 0.25), mat("verde_escuro", 0.4), 0.03)
    caixa((0.12, 0.1, 0.06), (0.75, -0.3, B + 0.53), mat("metal", 0.3), 0.01)
    renderizar("energia")


def cena_wifi():
    base_redonda()
    caixa((0.9, 0.55, 0.18), (0, 0.1, B + 0.09), mat("branco", 0.4), 0.04)
    for x in (-0.3, 0.3):
        cilindro(0.04, 0.6, (x, 0.3, B + 0.45), mat("escuro", 0.4))
    for i in range(4):
        esfera(0.025, (-0.2 + i * 0.13, -0.18, B + 0.12), mat("verde_claro", 0.3, 1.0))
    for k, r in enumerate([0.35, 0.6, 0.85]):
        pts = []
        for j in range(25):
            a = math.radians(45 + 90 * j / 24)
            pts.append((r * math.cos(a), r * math.sin(a)))
        for j in range(24, -1, -1):
            a = math.radians(45 + 90 * j / 24)
            pts.append(((r + 0.07) * math.cos(a), (r + 0.07) * math.sin(a)))
        poligono([(x, z + 0.55) for x, z in pts], 0.06, (0, 0, 0), mat("terracota" if k == 1 else "pessego", 0.4), bevel=0.02)
    renderizar("wifi")


def cena_estacao():
    base_redonda()
    cilindro(0.04, 1.4, (0, 0, B + 0.7), mat("metal", 0.3))
    for i in range(5):
        caixa((0.55 - i * 0.02, 0.55 - i * 0.02, 0.05), (0, 0, B + 0.6 + i * 0.09), mat("branco", 0.4), 0.02)
    caixa((0.45, 0.45, 0.04), (0, 0, B + 1.06), mat("branco", 0.4), 0.02)
    for i in range(3):
        a = math.radians(i * 120)
        caixa((0.35, 0.025, 0.025), (0.175 * math.cos(a), 0.175 * math.sin(a), B + 1.42), mat("escuro"), 0.005, rot=(0, 0, a))
        esfera(0.07, (0.35 * math.cos(a), 0.35 * math.sin(a), B + 1.42), mat("terracota", 0.4))
    esfera(0.18, (-0.8, 0.45, B + 1.25), mat("dourado", 0.3, 1.0))
    renderizar("estacao")


def cena_porta_sensor():
    base_redonda()
    caixa((0.12, 0.14, 1.55), (-0.5, 0, B + 0.775), mat("creme_escuro"), 0.02)
    caixa((0.12, 0.14, 1.55), (0.5, 0, B + 0.775), mat("creme_escuro"), 0.02)
    caixa((1.12, 0.14, 0.12), (0, 0, B + 1.55), mat("creme_escuro"), 0.02)
    caixa((0.86, 0.07, 1.46), (0, -0.01, B + 0.74), mat("terracota", 0.55), 0.02)
    esfera(0.045, (0.32, -0.07, B + 0.74), mat("pessego", 0.3))
    # sensor magnético: uma parte no batente, outra na porta
    caixa((0.06, 0.05, 0.22), (0.39, -0.08, B + 1.3), mat("branco", 0.4), 0.01)
    caixa((0.05, 0.05, 0.22), (0.47, -0.09, B + 1.3), mat("branco", 0.4), 0.01)
    # caixinha do ESP32 e o fio
    caixa((0.22, 0.08, 0.3), (0.72, -0.05, B + 1.2), mat("verde_escuro", 0.4), 0.02)
    caixa((0.18, 0.02, 0.02), (0.6, -0.08, B + 1.3), mat("escuro"), 0.0)
    esfera(0.02, (0.72, -0.1, B + 1.3), mat("verde_claro", 0.3, 2.0))
    renderizar("porta_sensor")


def cena_rega():
    base_redonda()
    regador = mat("azul", 0.4)
    cilindro(0.32, 0.5, (-0.35, 0.1, B + 0.25), regador, bevel=0.05)
    cilindro(0.05, 0.75, (0.12, 0.1, B + 0.55), regador, rot=(0, math.radians(55), 0))
    cone(0.12, 0.05, 0.12, (0.43, 0.1, B + 0.77), regador, rot=(0, math.radians(55), 0))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.22, minor_radius=0.04, location=(-0.55, 0.1, B + 0.55), rotation=(math.radians(90), 0, 0))
    acabamento(bpy.context.object, regador)
    agua = mat("agua", 0.1)
    for (x, z) in [(0.55, 0.62), (0.6, 0.48), (0.52, 0.38)]:
        esfera(0.035, (x, 0.1, B + z), agua, (1, 1, 1.4))
    cilindro(0.22, 0.3, (0.6, -0.35, B + 0.15), mat("terracota", 0.6))
    esfera(0.2, (0.6, -0.35, B + 0.4), mat("verde"), (1, 1, 0.9))
    renderizar("rega")


def cena_horta():
    base_redonda()
    caixa((1.5, 0.7, 0.35), (0, 0, B + 0.175), mat("madeira"), 0.03)
    caixa((1.42, 0.62, 0.04), (0, 0, B + 0.34), mat("terra", 0.9), 0.0)
    verdes = ["verde", "verde_claro", "aloe", "verde_escuro", "verde"]
    for i, c in enumerate(verdes):
        x = -0.55 + i * 0.28
        if i == 2:
            for j in range(6):
                a = math.radians(j * 60)
                folha((x + 0.08 * math.cos(a), 0.08 * math.sin(a), B + 0.5), 0.14, 0.04, a, math.radians(-50), mat(c, 0.5))
        else:
            esfera(0.13, (x, -0.05, B + 0.47), mat(c, 0.55), (1, 1, 1.1))
            esfera(0.09, (x + 0.06, 0.1, B + 0.52), mat(c, 0.55))
        caixa((0.1, 0.01, 0.06), (x, -0.33, B + 0.42), mat("branco", 0.5), 0.0)
        cilindro(0.008, 0.12, (x, -0.33, B + 0.36), mat("madeira_escura"), vertices=6, bevel=0.0)
    renderizar("horta")


def cena_agua():
    base_redonda()
    vidro = mat("agua", 0.05)
    vidro.node_tree.nodes["Principled BSDF"].inputs["Transmission Weight"].default_value = 0.7
    cilindro(0.3, 0.7, (-0.15, 0.1, B + 0.35), vidro, bevel=0.03)
    cilindro(0.31, 0.04, (-0.15, 0.1, B + 0.72), mat("branco", 0.3), bevel=0.01)
    # caneta TDS
    caixa((0.12, 0.08, 0.75), (0.0, 0.05, B + 0.75), mat("branco", 0.4), 0.03, rot=(0, math.radians(-15), 0))
    caixa((0.08, 0.01, 0.14), (0.04, 0.005, B + 0.9), mat("verde_claro", 0.3, 0.8), 0.0, rot=(0, math.radians(-15), 0))
    cilindro(0.025, 0.25, (-0.08, 0.05, B + 0.3), mat("metal", 0.3), rot=(0, math.radians(-15), 0))
    esfera(0.12, (0.6, -0.4, B + 0.1), vidro, (1, 1, 0.8))
    renderizar("agua")


def cena_corredor():
    base_redonda()
    caixa((1.6, 0.12, 1.3), (0, 0.6, B + 0.65), mat("creme", 0.6), 0.02)
    caixa((1.5, 0.04, 0.04), (0, 0.52, B + 0.12), mat("pessego", 0.3, 4.0), 0.01)
    caixa((0.18, 0.1, 0.14), (0.55, 0.5, B + 1.05), mat("branco", 0.4), 0.02)
    esfera(0.07, (0.55, 0.44, B + 1.05), mat("branco", 0.2), (1, 0.7, 1))
    caixa((1.4, 0.9, 0.02), (0, -0.05, B + 0.01), mat("madeira", 0.6), 0.0)
    # pegadas de quem passou
    for i, (x, y) in enumerate([(-0.5, -0.3), (-0.2, -0.1), (0.1, -0.3), (0.4, -0.1)]):
        esfera(0.07, (x, y, B + 0.025), mat("terracota", 0.6), (1.3, 0.8, 0.15))
    renderizar("corredor")


def cena_despertador_sol():
    base_redonda()
    cilindro(0.06, 0.5, (0, 0.2, B + 0.25), mat("madeira_escura"))
    caixa((0.5, 0.35, 0.08), (0, 0.2, B + 0.04), mat("madeira"), 0.03)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.48, minor_radius=0.05, location=(0, 0.2, B + 0.98), rotation=(math.radians(90), 0, 0))
    acabamento(bpy.context.object, mat("branco", 0.4))
    cilindro(0.46, 0.04, (0, 0.2, B + 0.98), mat("pessego", 0.4, 3.0), rot=(math.radians(90), 0, 0), bevel=0.0)
    cilindro(0.28, 0.05, (0, 0.17, B + 0.98), mat("dourado", 0.3, 3.0), rot=(math.radians(90), 0, 0), bevel=0.0)
    cilindro(0.2, 0.15, (0.65, -0.45, B + 0.2), mat("terracota", 0.4), rot=(math.radians(90), 0, 0))
    cilindro(0.16, 0.02, (0.65, -0.53, B + 0.2), mat("branco", 0.4), rot=(math.radians(90), 0, 0), bevel=0.0)
    renderizar("despertador_sol")


def cena_mofo():
    base_redonda()
    caixa((1.5, 0.12, 1.4), (0, 0.6, B + 0.7), mat("azulejo", 0.35), 0.02)
    for (x, z, r) in [(-0.5, 0.35, 0.07), (-0.38, 0.28, 0.05), (-0.58, 0.2, 0.04), (0.45, 1.1, 0.05)]:
        cilindro(r, 0.01, (x, 0.535, B + z), mat("verde_escuro", 0.9), rot=(math.radians(90), 0, 0), bevel=0.0)
    cilindro(0.3, 0.1, (0.2, 0.52, B + 0.95), mat("branco", 0.4), rot=(math.radians(90), 0, 0))
    for i in range(4):
        caixa((0.24, 0.02, 0.08), (0.2, 0.46, B + 0.95), mat("cinza", 0.4), 0.01, rot=(0, math.radians(i * 45), 0))
    esfera(0.04, (0.2, 0.45, B + 0.95), mat("escuro"))
    caixa((0.2, 0.08, 0.2), (-0.35, 0.52, B + 0.95), mat("branco", 0.4), 0.02)
    caixa((0.12, 0.01, 0.06), (-0.35, 0.475, B + 0.98), mat("agua", 0.3, 0.8), 0.0)
    for (x, z) in [(-0.1, 0.55), (0.0, 0.45), (-0.05, 0.3)]:
        esfera(0.03, (x, 0.5, B + z), mat("agua", 0.1), (1, 1, 1.3))
    renderizar("mofo")


def cena_sdr():
    base_redonda()
    m = mat("metal", 0.3)
    caixa((0.1, 0.1, 0.6), (-0.2, 0.1, B + 0.3), mat("escuro"), 0.02)
    cilindro(0.025, 0.9, (-0.45, 0.1, B + 0.85), m, rot=(0, math.radians(-50), 0))
    cilindro(0.025, 0.9, (0.05, 0.1, B + 0.85), m, rot=(0, math.radians(50), 0))
    caixa((0.45, 0.14, 0.07), (0.6, -0.45, B + 0.05), mat("escuro", 0.4), 0.02)
    caixa((0.12, 0.1, 0.05), (0.85, -0.45, B + 0.05), m, 0.01)
    # aviãozinho
    av = mat("branco", 0.4)
    cilindro(0.06, 0.55, (0.35, 0.3, B + 1.45), av, rot=(0, math.radians(90), math.radians(-30)))
    caixa((0.12, 0.6, 0.02), (0.35, 0.3, B + 1.45), av, 0.01, rot=(0, 0, math.radians(-30)))
    caixa((0.08, 0.22, 0.02), (0.13, 0.42, B + 1.47), av, 0.01, rot=(0, 0, math.radians(-30)))
    caixa((0.07, 0.02, 0.14), (0.12, 0.42, B + 1.53), mat("terracota"), 0.01, rot=(0, 0, math.radians(-30)))
    renderizar("sdr")


def cena_quantica():
    base_redonda()
    caixa((0.4, 0.18, 0.16), (-0.85, 0, B + 0.35), mat("escuro", 0.4), 0.03)
    cilindro(0.015, 0.75, (-0.28, 0, B + 0.35), mat("laser", 0.3, 6.0), rot=(0, math.radians(90), 0), bevel=0.0)
    caixa((0.04, 0.4, 0.5), (0.1, 0, B + 0.35), mat("cinza", 0.5), 0.01)
    caixa((0.05, 0.7, 0.6), (0.85, 0, B + 0.4), mat("branco", 0.6), 0.02)
    for i in range(-4, 5):
        brilho = 4.0 * math.exp(-(i ** 2) / 8)
        caixa((0.01, 0.035, 0.4), (0.88, i * 0.07, B + 0.4), mat("laser", 0.3, round(brilho, 1)), 0.0)
    for x in (-0.85, 0.1, 0.85):
        cilindro(0.04, 0.12, (x, 0, B + 0.06), mat("metal", 0.3))
    renderizar("quantica")


def cena_levitacao():
    base_redonda()
    caixa((0.9, 0.5, 0.08), (0, 0, B + 0.04), mat("madeira"), 0.02)
    caixa((0.1, 0.1, 1.1), (-0.35, 0, B + 0.6), mat("madeira_escura"), 0.02)
    caixa((0.5, 0.1, 0.1), (-0.12, 0, B + 1.1), mat("madeira_escura"), 0.02)
    cilindro(0.15, 0.3, (0.1, 0, B + 0.92), mat("cobre", 0.35))
    for i in range(5):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.155, minor_radius=0.012, location=(0.1, 0, B + 0.8 + i * 0.06))
        acabamento(bpy.context.object, mat("cobre", 0.3))
    esfera(0.11, (0.1, 0, B + 0.55), mat("metal", 0.2))
    caixa((0.2, 0.14, 0.06), (0.2, -0.15, B + 0.11), mat("verde_escuro", 0.4), 0.01)
    renderizar("levitacao")


def cena_mapa_temperatura():
    base_redonda()
    cores = [["frio", "morno", "quente"], ["morno", "quente", "morno"], ["frio", "frio", "morno"]]
    for i in range(3):
        for j in range(3):
            caixa((0.44, 0.44, 0.04), (-0.46 + j * 0.46, -0.46 + i * 0.46, B + 0.02), mat(cores[i][j], 0.6), 0.01)
    parede = mat("creme", 0.5)
    caixa((1.42, 0.05, 0.3), (0, 0.71, B + 0.15), parede, 0.01)
    caixa((0.05, 1.42, 0.3), (-0.71, 0, B + 0.15), parede, 0.01)
    caixa((0.05, 0.9, 0.3), (0.0, 0.25, B + 0.15), parede, 0.01)
    caixa((0.6, 0.05, 0.3), (-0.4, -0.2, B + 0.15), parede, 0.01)
    for (x, y) in [(-0.46, 0.46), (0.46, 0.0), (-0.46, -0.46), (0.46, -0.46)]:
        cilindro(0.025, 0.25, (x, y, B + 0.17), mat("metal", 0.3))
        esfera(0.04, (x, y, B + 0.3), mat("escuro", 0.4))
    renderizar("mapa_temperatura")


def cena_kalman():
    base_redonda()
    caixa((0.6, 0.4, 0.08), (0, 0, B + 0.04), mat("madeira"), 0.02)
    cilindro(0.04, 0.5, (0, 0, B + 0.3), mat("metal", 0.3))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.45, minor_radius=0.03, location=(0, 0, B + 0.85), rotation=(math.radians(90), 0, math.radians(30)))
    acabamento(bpy.context.object, mat("terracota", 0.4))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.36, minor_radius=0.03, location=(0, 0, B + 0.85), rotation=(math.radians(20), math.radians(90), 0))
    acabamento(bpy.context.object, mat("dourado", 0.35))
    caixa((0.3, 0.22, 0.03), (0, 0, B + 0.85), mat("azul", 0.4), 0.005, rot=(math.radians(15), math.radians(-20), 0))
    caixa((0.08, 0.08, 0.02), (0, 0, B + 0.87), mat("escuro", 0.4), 0.003, rot=(math.radians(15), math.radians(-20), 0))
    renderizar("kalman")


def cena_faraday():
    base_redonda()
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, B + 0.5))
    gaiola = bpy.context.object
    gaiola.scale = (1, 1, 1)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.subdivide(number_cuts=5)
    bpy.ops.object.mode_set(mode="OBJECT")
    w = gaiola.modifiers.new("arame", "WIREFRAME")
    w.thickness = 0.02
    acabamento(gaiola, mat("metal", 0.3), suave=False)
    gaiola.data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.8
    caixa((0.3, 0.2, 0.06), (0, 0, B + 0.2), mat("verde_escuro", 0.4), 0.01)
    esfera(0.025, (0.1, -0.1, B + 0.24), mat("verde_claro", 0.3, 2.0))
    for k, r in enumerate([0.3, 0.48]):
        pts = [(r * math.cos(math.radians(45 + 90 * j / 20)), r * math.sin(math.radians(45 + 90 * j / 20))) for j in range(21)]
        pts += [((r + 0.06) * math.cos(math.radians(45 + 90 * j / 20)), (r + 0.06) * math.sin(math.radians(45 + 90 * j / 20))) for j in range(20, -1, -1)]
        poligono([(x - 1.0, z + 0.7) for x, z in pts], 0.04, (0, 0, 0), mat("pessego", 0.4), rot_z=45, bevel=0.01)
    renderizar("faraday")


def cena_ph():
    base_redonda()
    vidro_cores = ["hibisco", "rosa_ph", "roxo_ph"]
    for i, c in enumerate(vidro_cores):
        x = -0.55 + i * 0.55
        liquido = mat(c, 0.15)
        cilindro(0.2, 0.42, (x, 0, B + 0.21), liquido, bevel=0.02)
        cilindro(0.215, 0.5, (x, 0, B + 0.25), mat("branco", 0.05), bevel=0.02).hide_render = True
        cilindro(0.21, 0.03, (x, 0, B + 0.48), mat("branco", 0.3), bevel=0.005)
    # flor de hibisco
    for k in range(5):
        a = math.radians(k * 72)
        folha((0.55 + 0.12 * math.cos(a), -0.6 + 0.12 * math.sin(a), B + 0.05), 0.13, 0.09, a, 0, mat("hibisco", 0.5))
    esfera(0.04, (0.55, -0.6, B + 0.08), mat("dourado", 0.4))
    renderizar("ph")


def cena_microscopio():
    base_redonda()
    escuro = mat("escuro", 0.4)
    branco = mat("branco", 0.35)
    caixa((0.6, 0.45, 0.1), (0, 0.05, B + 0.05), branco, 0.04)
    caixa((0.12, 0.14, 0.8), (0, 0.22, B + 0.5), branco, 0.04, rot=(math.radians(-12), 0, 0))
    caixa((0.45, 0.4, 0.04), (0, -0.05, B + 0.42), escuro, 0.01)
    cilindro(0.08, 0.45, (0, -0.02, B + 0.9), branco, rot=(math.radians(20), 0, 0))
    cilindro(0.05, 0.2, (0, 0.06, B + 1.15), escuro, rot=(math.radians(20), 0, 0))
    cilindro(0.04, 0.15, (0, -0.1, B + 0.6), mat("metal", 0.3))
    folha((0.0, -0.05, B + 0.45), 0.16, 0.08, math.radians(30), 0, mat("verde", 0.5))
    for k in range(3):
        cilindro(0.06, 0.04, (0.2, 0.12 + k * 0.0, B + 0.55 + k * 0.08), mat("metal", 0.3), rot=(0, math.radians(90), 0))
    renderizar("microscopio")


def cena_pilha_planta():
    base_redonda()
    cilindro(0.38, 0.45, (-0.25, 0.1, B + 0.225), mat("terracota", 0.7))
    cilindro(0.36, 0.02, (-0.25, 0.1, B + 0.45), mat("terra", 0.9))
    esfera(0.26, (-0.25, 0.1, B + 0.72), mat("verde"), (1, 1, 0.9))
    cilindro(0.03, 0.4, (-0.4, -0.05, B + 0.5), mat("escuro", 0.6))
    cilindro(0.03, 0.4, (-0.1, -0.1, B + 0.5), mat("metal", 0.3))
    caixa((0.35, 0.2, 0.5), (0.65, -0.35, B + 0.25), mat("dourado", 0.4), 0.03)
    caixa((0.26, 0.02, 0.16), (0.65, -0.455, B + 0.36), mat("verde_claro", 0.3, 0.8), 0.0)
    caixa((0.75, 0.02, 0.02), (0.25, -0.25, B + 0.55), mat("vermelho", 0.4), 0.0, rot=(0, 0, math.radians(-15)))
    caixa((0.7, 0.02, 0.02), (0.3, -0.3, B + 0.5), mat("escuro", 0.4), 0.0, rot=(0, 0, math.radians(-25)))
    renderizar("pilha_planta")


def cena_nfc():
    base_redonda()
    caixa((0.5, 0.95, 0.05), (0.2, 0.05, B + 0.06), mat("escuro", 0.3), 0.04, rot=(0, 0, math.radians(-20)))
    caixa((0.44, 0.86, 0.01), (0.2, 0.05, B + 0.09), mat("azul", 0.2, 0.6), 0.0, rot=(0, 0, math.radians(-20)))
    for (x, y, c) in [(-0.6, -0.3, "terracota"), (-0.55, 0.35, "verde"), (-0.2, -0.65, "lavanda")]:
        cilindro(0.2, 0.025, (x, y, B + 0.02), mat("branco", 0.4), bevel=0.01)
        bpy.ops.mesh.primitive_torus_add(major_radius=0.1, minor_radius=0.015, location=(x, y, B + 0.04))
        acabamento(bpy.context.object, mat(c, 0.4))
    for k, r in enumerate([0.12, 0.22]):
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.012, location=(0.2, 0.05, B + 0.25 + k * 0.12))
        acabamento(bpy.context.object, mat("pessego", 0.3, 1.0))
    renderizar("nfc")


def cena_internet():
    base_redonda()
    globo = mat("azul", 0.4)
    esfera(0.42, (-0.25, 0.2, B + 0.6), globo)
    for ang in (0, 60, 120):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.43, minor_radius=0.012, location=(-0.25, 0.2, B + 0.6), rotation=(math.radians(90), 0, math.radians(ang)))
        acabamento(bpy.context.object, mat("branco", 0.4))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.43, minor_radius=0.012, location=(-0.25, 0.2, B + 0.6))
    acabamento(bpy.context.object, mat("branco", 0.4))
    for i, h in enumerate([0.25, 0.45, 0.35, 0.6]):
        caixa((0.1, 0.1, h), (0.35 + i * 0.14, -0.45, B + h / 2), mat("verde" if i != 2 else "quente", 0.4), 0.01)
    caixa((0.55, 0.35, 0.1), (0.55, 0.3, B + 0.05), mat("branco", 0.4), 0.03)
    renderizar("internet")


def cena_holografia():
    base_redonda()
    caixa((0.35, 0.16, 0.14), (-0.85, -0.2, B + 0.3), mat("escuro", 0.4), 0.03)
    cilindro(0.012, 0.75, (-0.32, -0.2, B + 0.3), mat("laser", 0.3, 6.0), rot=(0, math.radians(90), 0), bevel=0.0)
    caixa((0.05, 0.6, 0.6), (0.1, -0.1, B + 0.45), mat("lavanda", 0.1, 1.2), 0.01)
    fantasma = mat("pessego", 0.2, 1.5)
    bpy.ops.mesh.primitive_cube_add(size=0.35, location=(0.55, 0.1, B + 0.75), rotation=(math.radians(30), math.radians(20), math.radians(40)))
    o = bpy.context.object
    w = o.modifiers.new("arame", "WIREFRAME")
    w.thickness = 0.02
    acabamento(o, fantasma, suave=False)
    for x in (-0.85, 0.1):
        cilindro(0.04, 0.15, (x, -0.2, B + 0.08), mat("metal", 0.3))
    renderizar("holografia")


def cena_camera():
    base_redonda()
    # muro e portão
    caixa((0.25, 0.25, 1.3), (-0.75, 0.3, B + 0.65), mat("creme", 0.6), 0.02)
    caixa((0.25, 0.25, 1.3), (0.75, 0.3, B + 0.65), mat("creme", 0.6), 0.02)
    for i in range(7):
        caixa((0.05, 0.05, 1.0), (-0.5 + i * 0.167, 0.3, B + 0.5), mat("escuro", 0.4), 0.01)
    caixa((1.25, 0.06, 0.06), (0, 0.3, B + 0.95), mat("escuro", 0.4), 0.01)
    caixa((1.25, 0.06, 0.06), (0, 0.3, B + 0.15), mat("escuro", 0.4), 0.01)
    # câmera no pilar
    caixa((0.06, 0.06, 0.15), (0.75, 0.15, B + 1.25), mat("branco", 0.4), 0.01)
    cilindro(0.09, 0.32, (0.7, 0.0, B + 1.2), mat("branco", 0.35), rot=(math.radians(75), 0, math.radians(-20)))
    cilindro(0.06, 0.02, (0.66, -0.15, B + 1.16), mat("escuro", 0.2), rot=(math.radians(75), 0, math.radians(-20)))
    esfera(0.015, (0.72, -0.05, B + 1.3), mat("vermelho", 0.3, 3.0))
    renderizar("camera")


def cena_estroboscopio():
    base_redonda()
    # ventilador de mesa virado para a câmera
    cilindro(0.32, 0.06, (0.15, 0.25, B + 0.03), mat("branco", 0.4))
    cilindro(0.04, 0.7, (0.15, 0.25, B + 0.38), mat("branco", 0.4))
    eixo = math.radians(-45)
    cx, cy, cz = 0.22, 0.18, B + 0.82
    esfera(0.11, (cx, cy, cz), mat("branco", 0.35), escala=(1, 1, 1))
    for i in range(3):
        th = math.radians(90 + i * 120)
        bx, bz = 0.3 * math.cos(th), 0.3 * math.sin(th)
        caixa((0.42, 0.03, 0.15), (cx + bx * math.cos(-eixo), cy + bx * math.sin(-eixo), cz + bz),
              mat("azul", 0.35), 0.03, rot=(0, -th, math.radians(45)))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.55, minor_radius=0.015, location=(cx, cy, cz),
                                     rotation=(math.radians(90), 0, math.radians(45)))
    acabamento(bpy.context.object, mat("cinza", 0.4))
    # LED piscando + ESP32
    cilindro(0.025, 0.55, (-0.7, -0.35, B + 0.28), mat("escuro", 0.4))
    caixa((0.2, 0.12, 0.12), (-0.7, -0.35, B + 0.6), mat("escuro", 0.4), 0.02)
    esfera(0.06, (-0.62, -0.43, B + 0.6), mat("morno", 0.3, 8.0))
    caixa((0.34, 0.2, 0.04), (-0.55, 0.1, B + 0.02), mat("verde_escuro", 0.4), 0.01)
    caixa((0.1, 0.08, 0.03), (-0.55, 0.1, B + 0.06), mat("metal", 0.3), 0.005)
    renderizar("estroboscopio")


def cena_aliasing():
    base_redonda()
    rz = math.radians(45)
    c, s_ = math.cos(rz), math.sin(rz)
    caixa((1.5, 0.08, 0.95), (0, 0.15, B + 0.75), mat("escuro", 0.3), 0.04, rot=(0, 0, rz))
    caixa((0.12, 0.12, 0.3), (0, 0.15, B + 0.15), mat("cinza", 0.5), 0.02)

    def ponto(u, v, r, m):
        x, y = u, -0.06
        esfera(r, (x * c - y * s_, 0.15 + x * s_ + y * c, B + 0.75 + v), m)

    f, n = 7, 8  # sinal rápido (7 ciclos) amostrado 8 vezes -> parece 1 ciclo
    for k in range(141):
        t = k / 140
        ponto(-0.62 + 1.24 * t, 0.3 * math.sin(2 * math.pi * f * t), 0.012, mat("frio", 0.3, 2.0))
    for k in range(60):
        t = k / 59
        ponto(-0.62 + 1.24 * t, -0.3 * math.sin(2 * math.pi * t), 0.009, mat("morno", 0.3, 1.5))
    for k in range(n + 1):
        t = k / n
        ponto(-0.62 + 1.24 * t, 0.3 * math.sin(2 * math.pi * f * t), 0.04, mat("vermelho", 0.3, 3.0))
    caixa((0.3, 0.18, 0.04), (0.7, -0.6, B + 0.02), mat("verde_escuro", 0.4), 0.01)
    renderizar("aliasing")


# Ponto num plano virado para a câmera (giro de 45° em Z): u = lado, v = altura, d = à frente
def no_plano(cx, cy, cz, u, v, d=0.0):
    c = s_ = math.sqrt(0.5)
    y = -d
    return (cx + u * c - y * s_, cy + u * s_ + y * c, cz + v)


FRENTE = (math.radians(90), 0, math.radians(45))  # eixo apontando para a câmera


def cena_meteor():
    base_redonda()
    # satélite no alto
    caixa((0.28, 0.28, 0.38), (0.15, 0.25, B + 1.25), mat("dourado", 0.35), 0.03)
    for lado in (-1, 1):
        caixa((0.55, 0.04, 0.26), no_plano(0.15, 0.25, B + 1.25, lado * 0.5, 0), mat("azul", 0.25), 0.01, rot=(0, 0, math.radians(45)))
    cilindro(0.015, 0.3, (0.15, 0.25, B + 0.95), mat("metal", 0.3))
    # antena cruzada no chão
    cilindro(0.025, 0.6, (-0.6, -0.3, B + 0.3), mat("escuro", 0.4))
    for ang in (0, 90):
        cilindro(0.015, 0.5, (-0.6, -0.3, B + 0.62), mat("metal", 0.3), rot=(math.radians(90), 0, math.radians(ang + 45)))
    # foto das nuvens
    caixa((0.55, 0.04, 0.4), (0.6, -0.55, B + 0.25), mat("escuro", 0.4), 0.02, rot=(0, 0, math.radians(45)))
    for i in range(5):
        caixa((0.45 - (i % 2) * 0.15, 0.01, 0.04), no_plano(0.6, -0.55, B + 0.1 + i * 0.07, 0, 0, 0.03), mat("branco", 0.6, 1.5), 0.0, rot=(0, 0, math.radians(45)))
    renderizar("meteor")


def cena_radiossonda():
    base_redonda()
    esfera(0.42, (0.05, 0.15, B + 1.25), mat("branco", 0.3), escala=(1, 1, 1.12))
    cilindro(0.006, 0.6, (0.05, 0.15, B + 0.55), mat("escuro", 0.5), bevel=0.0)
    cone(0.18, 0.02, 0.1, (0.05, 0.15, B + 0.28), mat("quente", 0.5))
    caixa((0.14, 0.1, 0.18), (0.05, 0.15, B + 0.14), mat("branco", 0.5), 0.02)
    caixa((0.15, 0.11, 0.04), (0.05, 0.15, B + 0.16), mat("quente", 0.5), 0.01)
    # receptor no chão
    caixa((0.3, 0.2, 0.08), (-0.65, -0.45, B + 0.04), mat("escuro", 0.4), 0.02)
    cilindro(0.012, 0.45, (-0.72, -0.45, B + 0.3), mat("metal", 0.3))
    renderizar("radiossonda")


def cena_vlf():
    base_redonda()
    for x, y in ((-0.85, 0.35), (0.85, 0.35)):
        cilindro(0.03, 0.9, (x, y, B + 0.45), mat("madeira_escura", 0.6))
    cilindro(0.008, 1.7, (0, 0.35, B + 0.88), mat("cobre", 0.3), rot=(0, math.radians(90), 0), bevel=0.0)
    raio = [(-0.05, 0.6), (0.12, 0.6), (0.02, 0.32), (0.14, 0.32), (-0.1, -0.05), (-0.01, 0.24), (-0.13, 0.24)]
    poligono(raio, 0.06, (0.35, -0.1, B + 0.75), mat("morno", 0.3, 5.0))
    caixa((0.3, 0.2, 0.12), (-0.45, -0.45, B + 0.06), mat("escuro", 0.4), 0.02)
    cilindro(0.05, 0.03, no_plano(-0.45, -0.45, B + 0.08, 0.06, 0, 0.1), mat("metal", 0.3), rot=FRENTE)
    renderizar("vlf")


def cena_jove():
    base_redonda()
    esfera(0.45, (0.35, 0.45, B + 1.05), mat("pessego", 0.5))
    for dz, m in ((0.24, "terracota"), (0.1, "creme_escuro"), (-0.04, "terracota"), (-0.16, "creme_escuro"), (-0.28, "terracota")):
        r = math.sqrt(max(0.45 ** 2 - dz ** 2, 0.01)) - 0.008
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.012, location=(0.35, 0.45, B + 1.05 + dz))
        acabamento(bpy.context.object, mat(m, 0.5))
    # antena dipolo
    for x in (-0.75, 0.05):
        cilindro(0.025, 0.55, (x, -0.35, B + 0.28), mat("madeira_escura", 0.6))
    cilindro(0.012, 1.0, (-0.35, -0.35, B + 0.56), mat("metal", 0.3), rot=(0, math.radians(90), 0), bevel=0.0)
    caixa((0.07, 0.07, 0.05), (-0.35, -0.35, B + 0.56), mat("escuro", 0.4), 0.01)
    renderizar("jove")


def cena_hall():
    base_redonda()
    vermelho, ponta = mat("vermelho", 0.4), mat("metal", 0.3)
    caixa((0.7, 0.2, 0.16), (0, 0.2, B + 0.08), vermelho, 0.03)
    for x in (-0.27, 0.27):
        caixa((0.16, 0.2, 0.55), (x, 0.2, B + 0.43), vermelho, 0.03)
        caixa((0.16, 0.2, 0.12), (x, 0.2, B + 0.76), ponta, 0.02)
    caixa((0.08, 0.04, 0.1), (0, 0.2, B + 0.75), mat("escuro", 0.3), 0.005)
    for i in range(3):
        cilindro(0.006, 0.35, (-0.02 + i * 0.02, 0.2, B + 0.53), mat("metal", 0.3), bevel=0.0)
    caixa((0.4, 0.25, 0.04), (0.45, -0.5, B + 0.02), mat("verde_escuro", 0.4), 0.01)
    for i in range(5):
        caixa((0.05, 0.05, 0.03 + i * 0.03), (0.32 + i * 0.065, -0.5, B + 0.05 + (0.03 + i * 0.03) / 2), mat("frio", 0.3, 2.0), 0.005)
    renderizar("hall")


def cena_zener():
    base_redonda()
    cilindro(0.16, 0.6, (-0.3, -0.1, B + 0.3), mat("escuro", 0.3), rot=(0, math.radians(90), math.radians(45)))
    cilindro(0.165, 0.08, no_plano(-0.3, -0.1, B + 0.3, 0.2, 0), mat("metal", 0.3), rot=(0, math.radians(90), math.radians(45)))
    for lado in (-1, 1):
        cilindro(0.02, 0.4, no_plano(-0.3, -0.1, B + 0.3, lado * 0.48, 0), mat("metal", 0.3), rot=(0, math.radians(90), math.radians(45)), bevel=0.0)
    # tela com sorteio aleatório
    caixa((0.7, 0.06, 0.55), (0.45, 0.45, B + 0.55), mat("escuro", 0.3), 0.03, rot=(0, 0, math.radians(45)))
    rnd = [0.3, 0.7, 0.2, 0.9, 0.5, 0.15, 0.8, 0.4, 0.6, 0.25]
    for i, h in enumerate(rnd):
        caixa((0.04, 0.02, 0.35 * h), no_plano(0.45, 0.45, B + 0.36 + 0.35 * h / 2, -0.28 + i * 0.062, 0, 0.04), mat("laser" if i % 3 else "morno", 0.3, 3.0), 0.0, rot=(0, 0, math.radians(45)))
    renderizar("zener")


def cena_muons():
    base_redonda()
    for z in (0.2, 0.7):
        caixa((0.9, 0.6, 0.1), (0, 0.1, B + z), mat("escuro", 0.4), 0.02)
        caixa((0.92, 0.62, 0.02), (0, 0.1, B + z + 0.06), mat("lavanda", 0.3, 0.6), 0.01)
    for x, y in ((-0.4, -0.2), (0.4, -0.2), (-0.4, 0.4), (0.4, 0.4)):
        cilindro(0.025, 0.5, (x, y, B + 0.45), mat("metal", 0.3))
    cilindro(0.012, 1.9, (0.1, 0.05, B + 0.95), mat("laser", 0.3, 6.0), rot=(math.radians(12), math.radians(8), 0), bevel=0.0)
    esfera(0.05, (0.1, 0.07, B + 0.76), mat("morno", 0.3, 8.0))
    esfera(0.05, (0.07, 0.11, B + 0.26), mat("morno", 0.3, 8.0))
    renderizar("muons")


def cena_stirling():
    base_redonda()
    caixa((0.9, 0.5, 0.06), (0, 0, B + 0.03), mat("madeira", 0.6), 0.02)
    for x in (-0.4, 0.4):
        cilindro(0.03, 0.3, (x, 0.15, B + 0.21), mat("metal", 0.3))
    cilindro(0.22, 0.2, (-0.15, 0, B + 0.42), mat("metal", 0.25))
    cilindro(0.23, 0.03, (-0.15, 0, B + 0.53), mat("cinza", 0.4))
    cilindro(0.07, 0.35, (-0.15, 0, B + 0.72), mat("dourado", 0.3))
    cilindro(0.3, 0.05, no_plano(0.3, 0.1, B + 0.75, 0, 0), mat("vermelho", 0.35), rot=FRENTE)
    cilindro(0.06, 0.06, no_plano(0.3, 0.1, B + 0.75, 0, 0, 0.04), mat("metal", 0.3), rot=FRENTE)
    cilindro(0.015, 0.45, (0.08, 0.05, B + 0.82), mat("metal", 0.3), rot=(0, math.radians(70), math.radians(20)))
    cone(0.06, 0.0, 0.16, (-0.15, 0, B + 0.2), mat("morno", 0.3, 8.0))
    cilindro(0.08, 0.06, (-0.15, 0, B + 0.09), mat("frio", 0.4))
    renderizar("stirling")


def cena_quadro():
    base_redonda()
    cx, cy, cz = 0.05, 0.25, B + 0.75
    caixa((0.9, 0.22, 1.2), (cx, cy, cz), mat("cinza", 0.5), 0.03, rot=(0, 0, math.radians(45)))
    caixa((0.8, 0.02, 1.1), no_plano(cx, cy, cz, 0, 0, 0.11), mat("branco", 0.5), 0.01, rot=(0, 0, math.radians(45)))
    for linha, v in enumerate((0.3, 0.02)):
        for i in range(6):
            caixa((0.09, 0.08, 0.18), no_plano(cx, cy, cz, -0.3 + i * 0.12, v, 0.15), mat("escuro" if (i + linha) % 4 else "verde", 0.4), 0.01, rot=(0, 0, math.radians(45)))
    caixa((0.42, 0.03, 0.24), no_plano(cx, cy, cz, 0, -0.32, 0.13), mat("verde_escuro", 0.4), 0.01, rot=(0, 0, math.radians(45)))
    caixa((0.12, 0.03, 0.1), no_plano(cx, cy, cz, -0.05, -0.32, 0.15), mat("metal", 0.3), 0.005, rot=(0, 0, math.radians(45)))
    esfera(0.025, no_plano(cx, cy, cz, 0.14, -0.26, 0.15), mat("frio", 0.3, 6.0))
    renderizar("quadro")


def cena_acustico():
    base_redonda()
    cx, cy, cz = -0.05, 0.3, B + 0.7
    caixa((1.3, 0.1, 1.1), (cx, cy, cz), mat("creme", 0.6), 0.02, rot=(0, 0, math.radians(45)))
    espuma = mat("frio", 0.9)
    for i in range(5):
        for j in range(4):
            cone(0.13, 0.0, 0.14, no_plano(cx, cy, cz, -0.48 + i * 0.24, -0.36 + j * 0.24, 0.12), espuma, vertices=4, rot=FRENTE)
    caixa((0.18, 0.08, 0.3), (0.7, -0.55, B + 0.15), mat("escuro", 0.4), 0.03)
    for k, m in enumerate(("verde", "verde", "morno")):
        caixa((0.1, 0.02, 0.04), (0.7 + 0.03, -0.6, B + 0.12 + k * 0.06), mat(m, 0.3, 3.0), 0.0)
    renderizar("acustico")


R45 = (0, 0, math.radians(45))


def cena_co2():
    base_redonda()
    caixa((0.55, 0.3, 0.75), (0, 0.15, B + 0.38), mat("branco", 0.45), 0.06, rot=R45)
    caixa((0.38, 0.02, 0.2), no_plano(0, 0.15, B + 0.52, 0, 0, 0.16), mat("verde", 0.3, 3.0), 0.01, rot=R45)
    for i in range(4):
        caixa((0.36, 0.02, 0.025), no_plano(0, 0.15, B + 0.14 + i * 0.06, 0, 0, 0.16), mat("cinza", 0.5), 0.005, rot=R45)
    for (x, y, z) in ((0.75, -0.2, 1.05), (-0.65, -0.35, 1.25), (0.15, -0.75, 1.45)):
        esfera(0.09, (x, y, B + z), mat("escuro", 0.3))
        for lado in (-1, 1):
            esfera(0.075, no_plano(x, y, B + z, lado * 0.15, 0), mat("vermelho", 0.3))
    renderizar("co2")


def cena_sono():
    base_redonda()
    caixa((1.2, 0.8, 0.22), (0, 0.15, B + 0.15), mat("madeira", 0.6), 0.03)
    caixa((1.15, 0.75, 0.14), (0, 0.15, B + 0.32), mat("branco", 0.7), 0.06)
    caixa((0.75, 0.78, 0.1), (0.22, 0.15, B + 0.42), mat("azul", 0.8), 0.05)
    caixa((0.3, 0.5, 0.12), (-0.4, 0.15, B + 0.45), mat("lavanda", 0.8), 0.06)
    caixa((0.1, 0.8, 0.6), (-0.62, 0.15, B + 0.35), mat("madeira_escura", 0.6), 0.03)
    caixa((0.3, 0.3, 0.3), (-0.55, -0.6, B + 0.15), mat("madeira", 0.6), 0.03)
    caixa((0.12, 0.08, 0.12), (-0.55, -0.6, B + 0.36), mat("escuro", 0.4), 0.02)
    esfera(0.025, (-0.5, -0.65, B + 0.38), mat("frio", 0.3, 6.0))
    renderizar("sono")


def cena_gas():
    base_redonda()
    caixa((1.0, 0.7, 0.12), (0, 0.15, B + 0.06), mat("escuro", 0.35), 0.03)
    for x, y in ((-0.22, 0.0), (0.22, 0.3)):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.14, minor_radius=0.025, location=(x, y, B + 0.14))
        acabamento(bpy.context.object, mat("metal", 0.3))
        for k in range(8):
            a = k * math.pi / 4
            cone(0.025, 0.0, 0.1, (x + 0.14 * math.cos(a), y + 0.14 * math.sin(a), B + 0.2), mat("frio", 0.3, 6.0))
    caixa((0.26, 0.12, 0.34), (0.8, -0.55, B + 0.6), mat("branco", 0.45), 0.04, rot=R45)
    esfera(0.04, no_plano(0.8, -0.55, B + 0.68, 0, 0, 0.07), mat("vermelho", 0.3, 6.0))
    cilindro(0.025, 0.45, (0.8, -0.55, B + 0.22), mat("cinza", 0.5))
    renderizar("gas")


def cena_nobreak():
    base_redonda()
    caixa((0.6, 0.35, 0.4), (-0.25, 0.2, B + 0.2), mat("escuro", 0.4), 0.03)
    for x, m in ((-0.4, "vermelho"), (-0.1, "escuro")):
        cilindro(0.04, 0.06, (x, 0.2, B + 0.43), mat(m, 0.35))
    caixa((0.25, 0.02, 0.12), no_plano(-0.25, 0.2, B + 0.22, 0, 0, 0.18), mat("morno", 0.4, 1.5), 0.0, rot=R45)
    caixa((0.6, 0.35, 0.1), (0.45, -0.35, B + 0.05), mat("branco", 0.45), 0.03)
    for dx in (-0.2, 0.2):
        cilindro(0.025, 0.45, (0.45 + dx, -0.25, B + 0.3), mat("branco", 0.45))
    for i in range(3):
        esfera(0.02, no_plano(0.45, -0.35, B + 0.07, -0.1 + i * 0.1, 0, 0.18), mat("verde", 0.3, 6.0))
    renderizar("nobreak")


def cena_alarme():
    base_redonda()
    cilindro(0.3, 0.1, (0.1, 0.2, B + 0.05), mat("escuro", 0.4))
    esfera(0.27, (0.1, 0.2, B + 0.1), mat("vermelho", 0.25, 1.2), escala=(1, 1, 1.1))
    caixa((0.35, 0.08, 0.5), (-0.55, -0.4, B + 0.45), mat("branco", 0.45), 0.04, rot=R45)
    for i in range(3):
        for j in range(3):
            caixa((0.06, 0.02, 0.05), no_plano(-0.55, -0.4, B + 0.3 + j * 0.08, -0.08 + i * 0.08, 0, 0.05), mat("cinza", 0.5), 0.005, rot=R45)
    caixa((0.24, 0.02, 0.07), no_plano(-0.55, -0.4, B + 0.6, 0, 0, 0.05), mat("verde", 0.3, 3.0), 0.0, rot=R45)
    cilindro(0.04, 0.4, (-0.55, -0.4, B + 0.0), mat("cinza", 0.5))
    renderizar("alarme")


def cena_radar():
    base_redonda()
    caixa((0.5, 0.06, 0.4), (-0.25, 0.25, B + 0.35), mat("verde_escuro", 0.4), 0.01, rot=R45)
    for i in range(2):
        for j in range(2):
            caixa((0.07, 0.02, 0.07), no_plano(-0.25, 0.25, B + 0.3 + j * 0.12, -0.08 + i * 0.16, 0, 0.04), mat("dourado", 0.3), 0.003, rot=R45)
    cilindro(0.03, 0.3, (-0.25, 0.25, B + 0.07), mat("cinza", 0.5))
    for k, r in enumerate((0.25, 0.42, 0.6)):
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.012, location=no_plano(-0.25, 0.25, B + 0.35, 0, 0, 0.25 + k * 0.22), rotation=FRENTE)
        acabamento(bpy.context.object, mat("lavanda", 0.3, 3.0 - k))
    renderizar("radar")


def cena_guarda_chuva():
    base_redonda()
    cone(0.65, 0.02, 0.3, (0.05, 0.15, B + 1.05), mat("vermelho", 0.4))
    cilindro(0.02, 0.95, (0.05, 0.15, B + 0.6), mat("escuro", 0.4))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.07, minor_radius=0.02, location=(0.12, 0.15, B + 0.13), rotation=(math.radians(90), 0, 0))
    acabamento(bpy.context.object, mat("madeira_escura", 0.5))
    for (x, y, z) in ((-0.6, -0.4, 1.3), (0.7, -0.3, 1.45), (-0.3, -0.75, 0.9), (0.55, -0.7, 0.7), (-0.75, 0.1, 0.6)):
        esfera(0.04, (x, y, B + z), mat("agua", 0.1), escala=(0.8, 0.8, 1.4))
    renderizar("guarda_chuva")


def cena_vigia():
    base_redonda()
    for i, led in enumerate(("verde", "verde", "vermelho")):
        x = -0.6 + i * 0.6
        caixa((0.4, 0.25, 0.04), (x, 0.3 - i * 0.3, B + 0.05), mat("escuro", 0.4), 0.01)
        caixa((0.15, 0.12, 0.03), (x, 0.3 - i * 0.3, B + 0.09), mat("metal", 0.3), 0.005)
        esfera(0.05, (x + 0.13, 0.3 - i * 0.3, B + 0.12), mat(led, 0.3, 8.0))
        cilindro(0.01, 0.4, (x, 0.3 - i * 0.3, B + 0.3), mat("metal", 0.3))
        esfera(0.06, (x, 0.3 - i * 0.3, B + 0.55), mat(led, 0.3, 3.0 if led == "verde" else 6.0))
    renderizar("vigia")


def cena_servidor():
    base_redonda()
    caixa((0.6, 0.6, 0.18), (-0.35, 0.3, B + 0.09), mat("escuro", 0.35), 0.05)
    esfera(0.025, no_plano(-0.35, 0.3, B + 0.1, 0.18, 0, 0.31), mat("frio", 0.3, 8.0))
    cx, cy, cz = 0.3, -0.1, B + 0.55
    caixa((0.85, 0.06, 0.55), (cx, cy, cz), mat("escuro", 0.3), 0.03, rot=R45)
    for i, h in enumerate((0.15, 0.25, 0.2, 0.35, 0.3, 0.42)):
        caixa((0.07, 0.02, h), no_plano(cx, cy, cz - 0.2 + h / 2, -0.3 + i * 0.12, 0, 0.04), mat("morno" if i % 2 else "frio", 0.3, 3.0), 0.0, rot=R45)
    cilindro(0.03, 0.25, (cx, cy + 0.03, B + 0.13), mat("cinza", 0.5))
    renderizar("servidor")


def cena_planck():
    base_redonda()
    caixa((1.3, 0.35, 0.05), (0, 0.1, B + 0.03), mat("verde_escuro", 0.4), 0.01)
    cores = ("vermelho", "morno", "verde", "azul", "roxo")
    for i, c in enumerate(cores):
        x = -0.5 + i * 0.25
        cilindro(0.07, 0.12, (x, 0.1, B + 0.12), mat(c, 0.2, 4.0))
        esfera(0.07, (x, 0.1, B + 0.18), mat(c, 0.2, 4.0))
        for dx in (-0.03, 0.03):
            cilindro(0.008, 0.2, (x + dx, 0.1, B + 0.0), mat("metal", 0.3), bevel=0.0)
    renderizar("planck")


def cena_pendulo():
    base_redonda()
    madeira = mat("madeira", 0.55)
    caixa((0.9, 0.4, 0.06), (0, 0.15, B + 0.03), madeira, 0.02)
    for x in (-0.4, 0.4):
        cilindro(0.03, 1.3, (x, 0.15, B + 0.68), madeira)
    cilindro(0.025, 0.85, (0, 0.15, B + 1.32), madeira, rot=(0, math.radians(90), 0))
    ang = math.radians(25)
    L = 0.95
    bx, bz = L * math.sin(ang), B + 1.3 - L * math.cos(ang)
    cilindro(0.006, L, (bx / 2, 0.15, (B + 1.3 + bz) / 2), mat("escuro", 0.5), rot=(0, ang, 0), bevel=0.0)
    esfera(0.1, (bx, 0.15, bz), mat("metal", 0.2))
    caixa((0.16, 0.1, 0.14), (0, 0.15, B + 0.13), mat("escuro", 0.4), 0.02)
    esfera(0.02, (0, 0.08, B + 0.18), mat("vermelho", 0.3, 6.0))
    renderizar("pendulo")


def cena_som():
    base_redonda()
    for x, y in ((-0.6, 0.35), (0.6, -0.35)):
        cilindro(0.15, 0.04, (x, y, B + 0.02), mat("escuro", 0.4))
        cilindro(0.02, 0.6, (x, y, B + 0.32), mat("cinza", 0.4))
        cilindro(0.06, 0.18, (x, y, B + 0.68), mat("escuro", 0.35))
        esfera(0.065, (x, y, B + 0.8), mat("metal", 0.6))
    for k in range(4):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.18 + k * 0.2, minor_radius=0.012, location=(-0.6, 0.35, B + 0.8), rotation=(0, math.radians(90), math.radians(-45)))
        acabamento(bpy.context.object, mat("morno", 0.3, 3.0 - k * 0.6))
    renderizar("som")


def cena_espectroscopio():
    base_redonda()
    caixa((0.25, 0.25, 0.8), (-0.45, 0.35, B + 0.25), mat("papelao", 0.8), 0.01, rot=(0, math.radians(60), math.radians(45)))
    cilindro(0.42, 0.02, (0.25, -0.05, B + 0.45), mat("metal", 0.15), rot=FRENTE, bevel=0.0)
    cilindro(0.08, 0.025, (0.25, -0.05, B + 0.45), mat("branco", 0.4), rot=FRENTE, bevel=0.0)
    for i, c in enumerate(("vermelho", "morno", "dourado", "verde", "azul", "roxo")):
        caixa((0.06, 0.02, 0.5), no_plano(0.25, -0.05, B + 0.45, -0.3 + i * 0.1, 0, 0.03), mat(c, 0.3, 2.5), 0.0, rot=(0, math.radians(15), math.radians(45)))
    renderizar("espectroscopio")


def cena_newton():
    base_redonda()
    caixa((0.7, 0.6, 0.45), (-0.2, 0.2, B + 0.23), mat("creme", 0.6), 0.02)
    cone(0.56, 0.0, 0.32, (-0.2, 0.2, B + 0.61), mat("terracota", 0.6), vertices=4, rot=(0, 0, math.radians(45)))
    caixa((0.15, 0.02, 0.2), no_plano(-0.2, 0.2, B + 0.2, 0, 0, 0.31), mat("janela", 0.2, 0.6), 0.005, rot=R45)
    cilindro(0.04, 0.8, (0.55, -0.45, B + 0.45), mat("branco", 0.3))
    cilindro(0.022, 0.45, (0.55, -0.45, B + 0.32), mat("vermelho", 0.3, 1.5))
    esfera(0.07, (0.55, -0.45, B + 0.07), mat("vermelho", 0.3, 1.5))
    renderizar("newton")


def cena_fotossintese():
    base_redonda()
    metal = mat("metal", 0.3)
    t, h = 0.9, 0.9
    for x in (-t / 2, t / 2):
        for y in (-t / 2, t / 2):
            caixa((0.03, 0.03, h), (x, y + 0.1, B + h / 2), metal, 0.005)
    for z in (0.0, h):
        for x in (-t / 2, t / 2):
            caixa((0.03, t, 0.03), (x, 0.1, B + z), metal, 0.005)
        for y in (-t / 2, t / 2):
            caixa((t, 0.03, 0.03), (0, y + 0.1, B + z), metal, 0.005)
    cilindro(0.14, 0.18, (0, 0.1, B + 0.09), mat("terracota", 0.6))
    for k in range(7):
        folha((0, 0.1, B + 0.2), 0.32, 0.09, k * 51, 50 + (k % 3) * 10, mat("verde", 0.5))
    caixa((0.14, 0.1, 0.06), (0.3, -0.2, B + 0.03), mat("branco", 0.4), 0.01)
    esfera(0.02, (0.3, -0.26, B + 0.07), mat("verde", 0.3, 6.0))
    renderizar("fotossintese")


def cena_magnetometro():
    base_redonda()
    cilindro(0.5, 0.08, (0, 0.1, B + 0.04), mat("creme", 0.5))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.5, minor_radius=0.03, location=(0, 0.1, B + 0.08))
    acabamento(bpy.context.object, mat("dourado", 0.3))
    caixa((0.42, 0.06, 0.03), (0.16, -0.05, B + 0.12), mat("vermelho", 0.35), 0.01, rot=(0, 0, math.radians(-35)))
    caixa((0.42, 0.06, 0.03), (-0.16, 0.25, B + 0.12), mat("branco", 0.35), 0.01, rot=(0, 0, math.radians(-35)))
    cilindro(0.04, 0.05, (0, 0.1, B + 0.14), mat("metal", 0.3))
    esfera(0.28, (0.55, 0.65, B + 1.2), mat("morno", 0.3, 5.0))
    for k in range(3):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.35 + k * 0.15, minor_radius=0.01, location=(0.55, 0.65, B + 1.2), rotation=FRENTE)
        acabamento(bpy.context.object, mat("verde_claro", 0.3, 2.0))
    renderizar("magnetometro")


def cena_luz_micro():
    base_redonda()
    caixa((1.0, 0.7, 0.6), (0, 0.25, B + 0.3), mat("branco", 0.4), 0.04)
    caixa((0.6, 0.02, 0.42), no_plano(0, 0.25, B + 0.3, -0.12, 0, 0.36), mat("escuro", 0.2), 0.01, rot=R45)
    caixa((0.18, 0.02, 0.42), no_plano(0, 0.25, B + 0.3, 0.36, 0, 0.36), mat("cinza", 0.4), 0.01, rot=R45)
    cilindro(0.3, 0.03, (0.45, -0.55, B + 0.015), mat("branco", 0.3))
    caixa((0.42, 0.18, 0.04), (0.45, -0.55, B + 0.05), mat("madeira_escura", 0.4), 0.01, rot=R45)
    for i in range(3):
        esfera(0.035, no_plano(0.45, -0.55, B + 0.075, -0.13 + i * 0.13, 0), mat("morno", 0.3, 2.0), escala=(1, 1, 0.4))
    renderizar("luz_micro")


def cena_lab_babosa():
    base_redonda()
    # tábua com pedaço de folha (com espinhos) e filé de gel
    caixa((1.0, 0.6, 0.05), (-0.3, 0.3, B + 0.03), mat("madeira", 0.6), 0.02)
    folha_pts = [(-0.5, 0.0), (0.45, 0.0), (0.5, 0.14), (0.0, 0.24), (-0.5, 0.14)]
    poligono(folha_pts, 0.22, (-0.35, 0.42, B + 0.06), mat("aloe", 0.45), bevel=0.03)
    for k in range(6):
        cone(0.025, 0.0, 0.07, no_plano(-0.35, 0.42, B + 0.06 + 0.14 + k * 0.016, -0.42 + k * 0.17, 0, 0.0), mat("verde_escuro", 0.5), vertices=8, rot=FRENTE)
    caixa((0.36, 0.16, 0.1), (-0.2, 0.08, B + 0.11), mat("agua", 0.1, 0.15), 0.04)
    esfera(0.06, (0.08, 0.36, B + 0.1), mat("dourado", 0.2, 0.8), escala=(1, 1, 0.6))
    # béquer: líquido baixo, borda de vidro e a nuvem de polissacarídeo por cima
    cilindro(0.22, 0.28, (0.6, -0.25, B + 0.14), mat("agua", 0.1, 0.2))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.23, minor_radius=0.015, location=(0.6, -0.25, B + 0.55))
    acabamento(bpy.context.object, mat("branco", 0.1))
    for ang in (0, 120, 240):
        a = math.radians(ang)
        cilindro(0.01, 0.27, (0.6 + 0.225 * math.cos(a), -0.25 + 0.225 * math.sin(a), B + 0.415), mat("branco", 0.1), bevel=0.0)
    for (dx, dy, dz, r) in ((0.0, 0.0, 0.33, 0.11), (0.08, 0.05, 0.38, 0.08), (-0.07, 0.03, 0.4, 0.07), (0.02, -0.06, 0.45, 0.06)):
        esfera(r, (0.6 + dx, -0.25 + dy, B + dz), mat("branco", 0.9))
    # lanterna UV fazendo o látex brilhar
    cilindro(0.07, 0.45, (-0.65, -0.55, B + 0.1), mat("escuro", 0.4), rot=(0, math.radians(80), math.radians(30)))
    esfera(0.06, (-0.44, -0.43, B + 0.14), mat("roxo", 0.3, 6.0))
    esfera(0.08, (-0.2, -0.32, B + 0.05), mat("verde_claro", 0.3, 5.0), escala=(1.2, 1.2, 0.45))
    renderizar("lab_babosa")


CENAS = {
    "casa": cena_casa,
    "porta": cena_porta,
    "quarto": cena_quarto,
    "encomenda": cena_encomenda,
    "cacto": cena_cacto,
    "sismografo": cena_sismografo,
    "sos": cena_sos,
    "chuveiro": cena_chuveiro,
    "erva_baleeira": cena_erva_baleeira,
    "babosa": cena_babosa,
    "maquina": cena_maquina,
    "botijao": cena_botijao,
    "remedios": cena_remedios,
    "correio": cena_correio,
    "chaves": cena_chaves,
    "tv": cena_tv,
    "energia": cena_energia,
    "wifi": cena_wifi,
    "estacao": cena_estacao,
    "porta_sensor": cena_porta_sensor,
    "rega": cena_rega,
    "horta": cena_horta,
    "agua": cena_agua,
    "corredor": cena_corredor,
    "despertador_sol": cena_despertador_sol,
    "mofo": cena_mofo,
    "sdr": cena_sdr,
    "quantica": cena_quantica,
    "levitacao": cena_levitacao,
    "mapa_temperatura": cena_mapa_temperatura,
    "kalman": cena_kalman,
    "faraday": cena_faraday,
    "ph": cena_ph,
    "microscopio": cena_microscopio,
    "pilha_planta": cena_pilha_planta,
    "nfc": cena_nfc,
    "internet": cena_internet,
    "holografia": cena_holografia,
    "camera": cena_camera,
    "estroboscopio": cena_estroboscopio,
    "aliasing": cena_aliasing,
    "meteor": cena_meteor,
    "radiossonda": cena_radiossonda,
    "vlf": cena_vlf,
    "jove": cena_jove,
    "hall": cena_hall,
    "zener": cena_zener,
    "muons": cena_muons,
    "stirling": cena_stirling,
    "quadro": cena_quadro,
    "acustico": cena_acustico,
    "co2": cena_co2,
    "sono": cena_sono,
    "gas": cena_gas,
    "nobreak": cena_nobreak,
    "alarme": cena_alarme,
    "radar": cena_radar,
    "guarda_chuva": cena_guarda_chuva,
    "vigia": cena_vigia,
    "servidor": cena_servidor,
    "planck": cena_planck,
    "pendulo": cena_pendulo,
    "som": cena_som,
    "espectroscopio": cena_espectroscopio,
    "newton": cena_newton,
    "fotossintese": cena_fotossintese,
    "magnetometro": cena_magnetometro,
    "luz_micro": cena_luz_micro,
    "lab_babosa": cena_lab_babosa,
    **ICONES,
}

if __name__ == "__main__":
    pedidas = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else list(CENAS)
    for nome in pedidas:
        limpar()
        if nome in ICONES:
            preparar_cena(alvo_z=0.6, escala_camera=2.1, camera=(7, -7, 6.0), sombra=False)
            bpy.context.scene.render.resolution_x = bpy.context.scene.render.resolution_y = 320
        elif nome == "sos":
            preparar_cena(alvo_z=0.45, escala_camera=3.0, camera=(0, -5.5, 8), sombra=False)
        else:
            preparar_cena()
        CENAS[nome]()
