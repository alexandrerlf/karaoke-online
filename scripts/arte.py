"""Gera a arte da TV em public/art. Uso: python3 scripts/arte.py [peças] (precisa de numpy, scipy e pillow).

As poses do mico saem dos originais em docs/superpowers/arte, com fundo cinza liso.
Cenários e plateia são calculados aqui, sem material de terceiros.
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / 'docs/superpowers/arte', ROOT / 'public/art'
W, H = 1600, 900


def cut(name):
    """Recorta uma pose do fundo cinza, no tamanho original."""
    im = np.asarray(Image.open(next(SRC.glob(f'mico-*-{name}.png'))).convert('RGB')).astype(float)
    sat, lum = im.max(2) - im.min(2), im.mean(2)
    base = np.median(im[:20].reshape(-1, 3), 0).mean()
    like = (sat < 14) & (lum > base - 75) & (lum < base + 22)
    lab, n = nd.label(like)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    size = nd.sum(like, lab, range(n + 1))
    # Fundo: o que toca a borda e os vãos grandes, como dentro da curva do rabo.
    bg = (np.isin(lab, edge[edge > 0]) | np.isin(lab, np.where(size > 1500)[0])) & like
    # Frestas entre os fios, só perto do contorno: olhos e camisa ficam longe dele.
    bg |= np.isin(lab, np.where(size > 60)[0]) & like & (nd.distance_transform_edt(~bg) < 60)
    near = nd.distance_transform_edt(~bg)
    weight = nd.gaussian_filter(bg.astype(float), 12) + 1e-6
    back = np.dstack([nd.gaussian_filter(im[..., c] * bg, 12) / weight for c in range(3)])
    alpha = np.where(bg, 0, np.maximum(np.clip((np.abs(im - back).max(2) - 10) / 75, 0, 1), np.clip((near - 3) / 9, 0, 1)))
    color = np.clip((im - (1 - alpha[..., None]) * back) / np.maximum(alpha, .08)[..., None], 0, 255)
    # O contorno do pelo guarda um fio cinza: ali a cor vem do pelo logo ao lado.
    iy, ix = nd.distance_transform_edt(near < 16, return_distances=False, return_indices=True)
    core = nd.gaussian_filter(im, (2, 2, 0))[iy, ix]
    fur = (core[..., 0] > 170) & (core[..., 1] > 60) & (core[..., 1] < 190) & (core[..., 2] < 95) & (near < 22)
    csat = color.max(2) - color.min(2)
    gray = np.clip((150 - csat) / 90, 0, 1) * fur
    color = color * (1 - gray[..., None]) + core * gray[..., None]
    alpha = alpha * (1 - .75 * np.clip((60 - sat) / 45, 0, 1) * fur)
    lab, n = nd.label(alpha > .3)
    keep = nd.binary_dilation(lab == nd.sum(alpha > .3, lab, range(1, n + 1)).argmax() + 1, iterations=6)
    return Image.fromarray(np.dstack([color, alpha * keep * 255]).astype('uint8'), 'RGBA')


def pose(name):
    out = cut(name)
    if name == 'comemora':
        logo_head(out)
    faces(name, out)
    out = out.crop(out.getbbox())
    out = out.resize((round(out.width * 900 / out.height), 900), Image.LANCZOS)
    out.save(OUT / f'mico-{name}.webp', quality=82, alpha_quality=85, method=6)
    out = out.resize((round(out.width * 7 / 9), 700), Image.LANCZOS)
    out.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(OUT / f'mico-{name}.png', optimize=True)


def hsv(rgb):
    top, low = rgb.max(2), rgb.min(2)
    d = np.maximum(top - low, 1e-6)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    h = np.where(top == r, ((g - b) / d) % 6, np.where(top == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    return h, d / np.maximum(top, 1e-6), top / 255


def dye(im, fur, coat):
    """Troca a cor do pelo e do paletó: (matiz, saturação, brilho). O rosto fica como é."""
    rgb = np.asarray(im.convert('RGB')).astype(float)
    h, sat, val = hsv(rgb)
    soft = lambda m: nd.gaussian_filter(m.astype(float), 1.2)[..., None]
    lum = rgb @ [.45, .45, .1] / 255
    yy, xx = np.mgrid[0:rgb.shape[0], 0:rgb.shape[1]] / rgb.shape[0]
    face = np.hypot(xx - .5, yy - .45) < .27  # a boca também é vermelha
    for mask, look, gain in ((soft((h > 12) & (h < 52) & (sat > .72) & (val > .52)), fur, 1.35), (soft(((h > 325) | (h < 6)) & (sat > .55) & ~face), coat, 2.6)):
        if not look:
            continue
        hue, s, v = look
        k = np.array([np.clip(abs((hue / 60 + o) % 6 - 3) - 1, 0, 1) for o in (0, 4, 2)])
        light = np.clip(lum * gain * v, 0, 1)[..., None]
        new = 255 * light * (1 - s + s * k) + 60 * np.clip(light - .7, 0, 1)
        rgb = rgb * (1 - mask) + new * mask
    return Image.fromarray(np.dstack([np.clip(rgb, 0, 255), np.asarray(im)[..., 3]]).astype('uint8'), 'RGBA')


# Cabeça e ombros de cada pose: centro e lado do quadrado, no original.
HEADS = {'anuncia': None, 'comemora': None, 'consola': None, 'convida': (500, 290, 620), 'torce': (495, 300, 620)}
# Doze convidados: pose, espelhado, pelo, paletó, fundo.
FACES = [
    ('convida', 0, None, None, '#3d0c20'), ('torce', 1, (330, .55, 1.15), (270, .6, .8), '#ffcf8a'),
    ('comemora', 0, (205, .75, 1.05), (45, .85, 1.1), '#7a1431'), ('consola', 1, (50, .85, 1.25), (215, .8, .8), '#9fd8c8'),
    ('torce', 0, (165, .7, .95), (330, .7, 1), '#4a2a6b'), ('convida', 1, (272, .55, 1.1), (165, .7, .8), '#ff9d8a'),
    ('consola', 0, (20, .12, 1.25), (355, .85, 1), '#1f5f66'), ('comemora', 1, (352, .8, 1), (190, .7, .8), '#ffe3b8'),
    ('anuncia', 0, (95, .65, .95), (285, .6, .8), '#b9486a'), ('torce', 1, (15, .1, .42), (45, .85, 1.1), '#e08a3c'),
    ('comemora', 0, None, (225, .75, .9), '#a9d3ff'), ('anuncia', 1, (28, .6, .55), (140, .6, .7), '#c9b6ff'),
]


def head_box(name, im):
    if HEADS[name]:
        return HEADS[name]
    a = np.asarray(im)
    h, sat, val = hsv(a[..., :3].astype(float))
    fur = (h > 12) & (h < 52) & (sat > .72) & (val > .5) & (a[..., 3] > 128)
    fur[int(len(fur) * .36):] = False
    lab, n = nd.label(nd.binary_opening(fur, iterations=3))
    ys, xs = np.where(lab == nd.sum(lab > 0, lab, range(1, n + 1)).argmax() + 1)
    return (xs.min() + xs.max()) // 2, (ys.min() + ys.max()) // 2 + 30, max(np.ptp(xs), np.ptp(ys)) + 80


def faces(name, im):
    cx, cy, side = head_box(name, im)
    box = (cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2)
    for i, (who, flip, fur, coat, back) in enumerate(FACES):
        if who != name:
            continue
        face = dye(im.crop(box), fur, coat).resize((400, 400), Image.LANCZOS)
        if flip:
            face = face.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        bg = np.array([int(back[k:k + 2], 16) for k in (1, 3, 5)], float)
        yy, xx = np.mgrid[0:400, 0:400] / 400
        halo = np.exp(-((xx - .5) ** 2 + (yy - .4) ** 2) * 5)[..., None]
        card = Image.fromarray(np.clip(bg * (.72 + .38 * halo), 0, 255).astype('uint8')).convert('RGBA')
        card.alpha_composite(face)
        card.convert('RGB').resize((200, 200), Image.LANCZOS).save(OUT / f'rosto-{i}.jpg', quality=84, optimize=True)


def logo_head(im):
    """Só a cabeça: vira o "o" de Mico e o ícone."""
    a = np.asarray(im).astype(float)
    h, sat, val = hsv(a[..., :3])
    fur = (h > 10) & (h < 54) & (sat > .6) & (val > .38) & (a[..., 3] > 40)
    cx, cy, side = head_box('comemora', im)
    yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    near = ((xx - cx) / (side * .60)) ** 2 + ((yy - cy + 30) / (side * .50)) ** 2 < 1
    lab, n = nd.label(nd.binary_opening(fur & near, iterations=5))
    big = lab == nd.sum(lab > 0, lab, range(1, n + 1)).argmax() + 1
    big = nd.binary_fill_holes(nd.binary_closing(big, iterations=14))
    soft = np.clip(nd.gaussian_filter(nd.binary_dilation(big, iterations=5).astype(float), 3), 0, 1)
    a[..., 3] *= soft
    out = Image.fromarray(a.astype('uint8'), 'RGBA')
    out = out.crop(out.getchannel('A').point(lambda v: 255 * (v > 40)).getbbox())
    out.thumbnail((360, 360), Image.LANCZOS)
    out.quantize(256, method=Image.Quantize.FASTOCTREE).save(OUT / 'logo-cabeca.png', optimize=True)
    icon = Image.new('RGBA', (512, 512), '#7a1431')
    d = ImageDraw.Draw(icon)
    for k in range(200, 0, -2):
        c = 1 - k / 200
        d.ellipse([256 - k * 1.7, 250 - k * 1.7, 256 + k * 1.7, 250 + k * 1.7], fill=(int(122 + 90 * c), int(20 + 60 * c), int(49 + 10 * c), 255))
    big = out.resize((round(out.width * 490 / max(out.size)), round(out.height * 490 / max(out.size))), Image.LANCZOS)
    icon.alpha_composite(big, ((512 - big.width) // 2, (512 - big.height) // 2))
    icon.convert('RGB').resize((192, 192), Image.LANCZOS).quantize(128).save(OUT / 'icone.png', optimize=True)


rng = np.random.default_rng(7)
X, Y = np.meshgrid(np.linspace(0, 1, W), np.linspace(0, 1, H))


def smooth(n, sigma):
    a = nd.gaussian_filter1d(rng.standard_normal(n), sigma, mode='wrap')
    return a / np.abs(a).max()


def ramp(v, stops):
    v = np.clip(v, 0, 1)
    return np.dstack([np.interp(v, [s[0] for s in stops], [s[1][c] for s in stops]) for c in range(3)])


VELVET = [(0, (24, 6, 14)), (.35, (70, 11, 27)), (.7, (143, 24, 48)), (1, (190, 56, 66))]


def velvet(folds, sway=.12):
    """Dobras irregulares: a luz pega a curva do pano e a beirada de cada dobra."""
    u = X * folds + np.cumsum(smooth(W, 40))[None, :] / W * folds * .5
    u = u + sway * np.sin(Y * 3 + smooth(W, 60)[None, :] * 4) * (.3 + Y)
    curve = .5 + .5 * np.cos(2 * np.pi * u)
    side = .5 + .5 * np.sin(2 * np.pi * u + .6)
    fine = .5 + .5 * np.cos(2 * np.pi * u * 2.37 + 1)
    shade = curve ** 1.6 * (.62 + .38 * side) * (.86 + .14 * fine)
    grain = nd.gaussian_filter(rng.standard_normal((H, W)), (3, .7)) * .035
    return np.clip(shade + grain, 0, 1)


def lit(shade, light):
    return ramp(shade * .92, VELVET) * light[..., None]


def wood(top):
    d = np.clip((Y - top) / (1 - top), 1e-3, 1)
    px = (X - .5) / (.35 + d) * 14
    plank = np.abs(px - np.round(px))
    tone = (.62 + .38 * np.sin(np.round(px) * 12.9898) ** 2) * (1 - .55 * np.exp(-(plank - .5) ** 2 / .0008))
    return np.dstack([tone * c for c in (92, 38, 30)]) * (.5 + .5 * d[..., None])


def smoothstep(v):
    v = np.clip(v, 0, 1)
    return v * v * (3 - 2 * v)


def glow(cx, cy, rx, ry, power=1.0):
    return np.exp(-(((X - cx) / rx) ** 2 + ((Y - cy) / ry) ** 2) * power)


def save(rgb, name, blur=0):
    rgb = 255 * (1 - np.exp(-rgb / 200)) / (1 - np.exp(-255 / 200))  # luz forte satura sem estourar
    rgb = rgb + rng.uniform(-1.5, 1.5, (H, W, 1))  # evita faixas nos degradês
    im = Image.fromarray(np.clip(rgb, 0, 255).astype('uint8'))
    (im.filter(ImageFilter.GaussianBlur(blur)) if blur else im).save(OUT / name, quality=80, optimize=True, progressive=True)


GOLD = np.array([255, 146, 62.])  # âmbar: somado ao vinho dá dourado, não verde


def call_scene():
    top, cx = .84, .27
    light = .26 + .95 * glow(cx, .42, .15, .5)
    floor = Y > top
    img = lit(velvet(17), light) * (1 - .55 * np.exp(-((Y - top) / .03) ** 2))[..., None]
    fl = .10 + 1.5 * glow(cx, .93, .17, .06)
    img[floor] = (wood(top) * fl[..., None])[floor]
    axis = .33 + (cx - .33) * np.clip(Y / .93, 0, 1)
    half = .018 + .15 * np.clip(Y / .93, 0, 1)
    edge = np.clip((half - np.abs(X - axis)) / (.012 + .035 * Y), 0, 1)
    beam = edge * edge * (3 - 2 * edge) * (.42 * (1 - Y) + .13) * (Y < .95)
    beam = nd.gaussian_filter(beam, 5) * (1 + .22 * nd.gaussian_filter(rng.standard_normal((H, W)), 45) * 45)
    img = img + beam[..., None] * GOLD + (.55 * glow(cx, .93, .165, .048, 1.3))[..., None] * GOLD
    save(img + np.array([10, 2, 6]), 'cena-chamada.jpg')


def result_scene():
    top, cx, cy = .80, .5, .5
    ang, dist = np.arctan2(Y - cy - .22, (X - cx) * 16 / 9), np.hypot((X - cx) * 16 / 9, Y - cy - .22)
    rays = .5 + .5 * np.tanh(3 * np.sin(ang * 22))
    wall = np.clip(.15 + .30 * np.exp(-dist * 1.5) + .12 * rays * np.exp(-dist * .9), 0, 1)
    img = ramp(wall, VELVET) + (.36 * np.exp(-(dist * 1.5) ** 2))[..., None] * GOLD
    floor = Y > top
    img[floor] = (wood(top) * (.42 + 1.0 * glow(cx, .86, .36, .12))[..., None])[floor]
    img = img + (.16 * glow(cx, .82, .4, .03) * floor)[..., None] * GOLD
    pano = velvet(24, .05)
    # Pano dos lados, preso no alto, e bambolina com ondas.
    drape = .085 + .055 * (1 - np.clip(Y / .75, 0, 1)) ** 2 + .012 * np.sin(Y * 7)
    side = np.minimum(X, 1 - X)
    img = img * np.clip((side - drape) / .05, .25, 1)[..., None]
    m = side < drape
    img[m] = lit(pano, .35 + .75 * np.clip(side / .14, 0, 1))[m]
    wave = .105 + .035 * np.abs(np.sin(X * np.pi * 7))
    img = img * np.clip((Y - wave) / .07, .35, 1)[..., None]
    v = Y < wave
    img[v] = lit(np.clip(pano * (.55 + .6 * Y / wave), 0, 1), .8 + 0 * X)[v]
    fr = np.abs(Y - wave) < .0065
    img[fr] = (np.array([232, 160, 78]) * (.7 + .3 * np.sin(X * W * .9))[..., None])[fr]
    save(img, 'cena-resultado.jpg')


def bricks(rows, cols, tint):
    r = np.random.default_rng(5)
    v = Y * rows
    row = v.astype(int)
    u = X * cols + .5 * (row % 2)
    tone = r.uniform(.72, 1.1, (rows + 1, cols + 2))[row, u.astype(int)]
    fu, fv = u % 1, v % 1
    joint = np.minimum(np.clip(np.minimum(fu, 1 - fu) / .035, 0, 1), np.clip(np.minimum(fv, 1 - fv) / .09, 0, 1))
    tone = tone * (.45 + .55 * joint) + nd.gaussian_filter(rng.standard_normal((H, W)), 1.2) * .12
    return tone[..., None] * np.array(tint, float)


def lamp(img, x, y, size, power=1.0):
    d = np.hypot((X - x) * 16 / 9, Y - y)
    img += (power * (.95 * np.exp(-(d / size) ** 2) + .32 * np.exp(-d / (size * 5))))[..., None] * GOLD
    img += (power * 1.6 * np.exp(-(d / (size * .6)) ** 4))[..., None] * np.array([255, 225, 170.])


def start_scene():
    """Fachada à noite: tijolo, porta acesa, toldo e tapete."""
    top, dx = .80, .735
    img = bricks(34, 26, (108, 28, 34)) * (.22 + .5 * glow(.36, .3, .4, .42) + .8 * glow(dx, .55, .22, .4))[..., None]
    # Colunas e cornija
    for x in (.525, .945):
        c = np.abs(X - x) / .028
        m = (c < 1) & (Y > .13)
        img[m] = (np.array([116, 42, 40]) * (.35 + .75 * np.sqrt(np.clip(1 - c ** 2, 0, 1)))[..., None])[m]
    m = np.abs(Y - .105) < .03
    img[m] = (np.array([124, 46, 42]) * (.4 + .6 * np.abs(np.sin((Y - .075) * 150)))[..., None])[m]
    # Porta em arco, com o salão aceso por dentro
    ax, ay = (X - dx) / .125, (Y - .34) / .222
    arch = np.where(Y < .34, ax ** 2 + ay ** 2, np.maximum(np.abs(ax), 0) ** 2)
    door, frame = (arch < 1) & (Y < top), (arch < 1.28) & (arch >= 1) & (Y < top)
    img[door] = (np.array([255, 150, 70]) * (.30 + .75 * glow(dx, .62, .11, .3))[..., None] + np.array([70, 8, 24]))[door]
    img[frame] = (np.array([214, 142, 70]) * (.55 + .4 * np.sin(arch * 40))[..., None])[frame]
    pano = lit(velvet(30, .05), .55 + .5 * glow(dx, .6, .2, .4))
    m = door & (np.abs(X - dx) > .058 + .035 * smoothstep((Y - .2) / .6))
    img[m] = pano[m]
    # Calçada e tapete
    d = np.clip((Y - top) / (1 - top), 0, 1)
    floor = Y >= top
    img[floor] = (np.array([58, 24, 34]) * (.5 + .5 * d + .9 * glow(dx, .86, .3, .12))[..., None])[floor]
    c = np.abs(X - dx) / (.10 + .11 * d)
    m = floor & (c < 1)
    img[m] = (np.array([140, 14, 28]) * (.55 + .8 * glow(dx, .86, .2, .14))[..., None])[m]
    m = floor & (np.abs(c - .93) < .025)
    img[m] = (np.array([240, 170, 90]) * (.6 + .5 * glow(dx, .86, .2, .14))[..., None])[m]
    img += (.34 * glow(dx, .84, .22, .06))[..., None] * GOLD
    for x in (.525, .945):
        lamp(img, x, .36, .02, .8)
    save(img + np.array([8, 2, 6]), 'cena-inicio.jpg')


def backstage_scene():
    """Bastidor: parede de tijolo, cordas, varal de lâmpadas, baús e a perna da cortina."""
    top = .83
    img = bricks(30, 24, (104, 30, 35)) * (.30 + .75 * glow(.42, .3, .5, .42))[..., None]
    for x in (.055, .075, .098):
        c = np.abs(X - x - .002 * np.sin(Y * 5 + x * 90)) / .0032
        m = c < 1
        img[m] = (np.array([190, 128, 78]) * ((1 - .6 * c ** 2) * (.45 + .25 * np.sin((Y * 9 + X * 6) * 60)))[..., None])[m]
    floor = Y > top
    img[floor] = (wood(top) * (.55 + .9 * glow(.45, .92, .45, .12))[..., None])[floor]
    img *= (1 - .5 * np.exp(-((Y - top) / .02) ** 2))[..., None]
    # Baús de turnê
    for x0, x1, y0, y1, tint in ((.79, .925, .66, .87, (74, 24, 36)), (.815, .90, .53, .66, (104, 36, 34))):
        m = (X > x0) & (X < x1) & (Y > y0) & (Y < y1)
        img[m] = (np.array(tint) * (1.15 - .6 * (Y - y0) / (y1 - y0))[..., None])[m]
        e = np.minimum(np.minimum(X - x0, x1 - X) * 16 / 9, np.minimum(Y - y0, y1 - Y))
        t = m & (e < .009)
        img[t] = np.array([206, 138, 72]) * .8
        t = m & (np.abs(Y - y0 - (y1 - y0) * .36) < .004)
        img[t] = np.array([206, 138, 72]) * .6
    # Cortina do lado direito
    edge = .945 + .012 * np.sin(Y * 8) - .02 * (1 - Y)
    img *= np.clip((edge - X) / .05, .3, 1)[..., None]
    m = X > edge
    img[m] = lit(velvet(24, .05), .7 + .3 * Y)[m]
    # Varal de lâmpadas
    wire = lambda x: .055 + .075 * (1 - (2 * ((x * 3) % 1) - 1) ** 2)
    img[np.abs(Y - wire(X)) < .0018] = (24, 8, 14)
    for k in range(18):
        x = (k + .5) / 18
        lamp(img, x, wire(x) + .016, .011, .62)
    save(img + np.array([8, 2, 6]), 'cena-espera.jpg')


def curtain():
    """Metade esquerda da cortina; a direita é o espelho, e as dobras se encontram no meio."""
    x = np.linspace(0, 1, W)[None, :]
    u = 7 * x + .28 * np.sin(x * 9) + .16 * np.sin(Y * 3 + x * 11) * (.3 + Y)
    u = u - u[:, -1:] + .5  # a dobra termina na sombra, igual nos dois lados
    curve = .5 + .5 * np.cos(2 * np.pi * u)
    side = .5 + .5 * np.sin(2 * np.pi * u + .6)
    shade = curve ** 1.5 * (.62 + .38 * side) * (.88 + .12 * np.cos(2 * np.pi * u * 2.37)) + .05
    shade = shade + nd.gaussian_filter(rng.standard_normal((H, W)), (3, .7)) * .03
    img = lit(np.clip(shade, 0, 1), (.62 + .5 * glow(1, .42, .8, .5)) * (1 - .45 * Y ** 4))
    trim = .935 + .006 * np.cos(2 * np.pi * u)
    m = np.abs(Y - trim) < .011
    img[m] = (np.array([232, 158, 78]) * ((.35 + .75 * curve) * (.75 + .25 * np.sin(X * W * .9)))[..., None])[m]
    m = (Y > trim + .011) & (Y < trim + .05)
    img[m] = (np.array([190, 116, 54]) * ((.3 + .7 * curve) * (.55 + .45 * np.sin(X * W * 1.1)))[..., None])[m]
    rgb = 255 * (1 - np.exp(-img / 200)) / (1 - np.exp(-255 / 200)) + rng.uniform(-1.5, 1.5, (H, W, 1))
    Image.fromarray(np.clip(rgb, 0, 255).astype('uint8')).resize((800, 900), Image.LANCZOS).save(OUT / 'cortina.jpg', quality=80, optimize=True, progressive=True)


def crowd(name, seed, count, scale, color, rim):
    """Fileira de gente de costas; emenda nas pontas para poder repetir."""
    r, S, w, h = np.random.default_rng(seed), 2, 1600, 260
    big = Image.new('L', (w * S, h * S))
    d = ImageDraw.Draw(big)
    for i in range(count):
        x0 = (i + .5 + r.uniform(-.18, .18)) * w / count
        s, up = scale * r.uniform(.9, 1.12), r.random()
        y = h - 96 * s + r.uniform(-6, 8)
        lean, hair = r.uniform(-4, 4), r.random()
        for x in (x0 - w, x0, x0 + w):
            def e(cx, cy, rx, ry):
                d.ellipse([(cx - rx) * S, (cy - ry) * S, (cx + rx) * S, (cy + ry) * S], fill=255)
            e(x + lean, y, 23 * s, 28 * s)
            e(x, y + 78 * s, 54 * s, 46 * s)
            d.rectangle([(x - 54 * s) * S, (y + 76 * s) * S, (x + 54 * s) * S, h * S], fill=255)
            d.rectangle([(x - 11 * s) * S, (y + 15 * s) * S, (x + 11 * s) * S, (y + 45 * s) * S], fill=255)
            if hair > .75:
                e(x + lean, y - 27 * s, 12 * s, 11 * s)
            elif hair > .45:
                e(x + lean, y + 8 * s, 29 * s, 31 * s)
            if up > .5:
                for side in ((-1, 1) if up > .8 else (1 if up > .65 else -1,)):
                    pts = [(x + side * 44 * s, y + 62 * s), (x + side * 60 * s, y + 8 * s), (x + side * (42 + 10 * hair) * s, y - 52 * s)]
                    d.line([(a * S, b * S) for a, b in pts], fill=255, width=int(19 * s * S), joint='curve')
                    e(*pts[-1], 13 * s, 15 * s)
    mask = np.asarray(big.resize((w, h), Image.LANCZOS)).astype(float) / 255
    top = np.clip(mask - np.roll(nd.gaussian_filter(mask, 1.2), 4, 0), 0, 1)
    top[:5] = 0
    rgb = np.array(color)[None, None] + top[..., None] * (np.array(rim) - np.array(color))
    Image.fromarray(np.dstack([rgb, mask * 255]).astype('uint8'), 'RGBA').quantize(64, method=Image.Quantize.FASTOCTREE).save(OUT / name, optimize=True)


JOBS = {
    **{f'mico-{n}': (pose, n) for n in HEADS},
    'chamada': (call_scene,), 'resultado': (result_scene,), 'inicio': (start_scene,), 'espera': (backstage_scene,), 'cortina': (curtain,),
    'plateia-fundo': (crowd, 'plateia-fundo.png', 3, 21, .92, (44, 12, 24), (190, 92, 62)),
    'plateia-frente': (crowd, 'plateia-frente.png', 8, 15, 1.15, (18, 5, 11), (120, 48, 44)),
}

if __name__ == '__main__':
    # Cada peça é independente: sem argumentos gera todas; com nomes, só elas.
    with ProcessPoolExecutor(max_workers=4) as pool:
        for job in [pool.submit(*JOBS[name]) for name in (sys.argv[1:] or JOBS)]:
            job.result()
