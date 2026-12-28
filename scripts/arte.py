"""Gera a arte da TV em public/art. Uso: python3 scripts/arte.py (precisa de numpy, scipy e pillow).

As poses do mico saem dos originais em docs/superpowers/arte, com fundo cinza liso.
Cenários e plateia são calculados aqui, sem material de terceiros.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / 'docs/superpowers/arte', ROOT / 'public/art'
W, H = 1600, 900


def pose(name):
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
    out = Image.fromarray(np.dstack([color, alpha * keep * 255]).astype('uint8'), 'RGBA')
    out = out.crop(out.getbbox())
    out = out.resize((round(out.width * 900 / out.height), 900), Image.LANCZOS)
    out.save(OUT / f'mico-{name}.webp', quality=82, alpha_quality=85, method=6)
    out.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(OUT / f'mico-{name}.png', optimize=True)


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


if __name__ == '__main__':
    only = sys.argv[1:]
    for name in ('anuncia', 'comemora', 'consola'):
        if not only or 'mico' in only:
            pose(name)
    if not only or 'cenas' in only:
        call_scene()
        result_scene()
        crowd('plateia-fundo.png', 3, 21, .92, (44, 12, 24), (190, 92, 62))
        crowd('plateia-frente.png', 8, 15, 1.15, (18, 5, 11), (120, 48, 44))
