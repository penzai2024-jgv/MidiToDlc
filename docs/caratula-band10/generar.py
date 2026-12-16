"""Genera la carátula de MidiToDlc para Huawei Band 10 (194x368). Uso: python generar.py"""
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent
W, H, S = 194, 368, 4            # tamaño final y sobremuestreo
BG = (12, 13, 16)
COLORS = [(232, 69, 60), (242, 194, 48), (61, 145, 242),
          (242, 138, 42)]        # bajo: Mi, La, Re, Sol
WIDTHS = [7.5, 6.2, 5.0, 4.0]
XS = [37 + 40 * i for i in range(4)]
FRAMES, MS = 64, 50              # bucle de 3,2 s
HIT = 292                        # altura de la línea de golpe
FADE0, FADE1 = 140, 172          # arriba queda libre para la hora y la fecha
SCROLL = 384                     # píxeles por bucle
# (momento del bucle 0..1, cuerda, traste)
NOTES = [(0/8, 0, 3), (1/8, 1, 2), (2/8, 1, 5), (3/8, 2, 2),
         (4/8, 2, 5), (5/8, 3, 4), (6/8, 2, 5), (7/8, 1, 5)]


def font(name, size):
    return ImageFont.truetype(f"C:/Windows/Fonts/{name}", round(size * S))


F_NOTE, F_BRAND = font("seguibl.ttf", 19), font("seguibl.ttf", 18)


def mix(c, a, base=BG):
    return tuple(round(b + (x - b) * a) for x, b in zip(c, base))


def vis(y):
    return max(0.0, min(1.0, (y - FADE0) / (FADE1 - FADE0)))


def frame(t, hits=True):
    im = Image.new("RGB", (W * S, H * S), BG)
    d = ImageDraw.Draw(im)
    ring = [0.0] * 4             # brillo de cada cuerda tras el golpe
    if hits:
        for tn, s, _ in NOTES:
            ring[s] = max(ring[s], math.exp(-((t - tn) % 1) * 14))
    for s, x in enumerate(XS):
        w = WIDTHS[s] / 2
        for y in range(FADE0, 318, 2):
            env = math.sin(math.pi * (y - FADE0) / (318 - FADE0))
            dx = 4.0 * ring[s] * env * math.sin(y * 0.11 + t * FRAMES * 2.1)
            c = mix(COLORS[s], (0.5 + 0.5 * ring[s]) * vis(y))
            d.rectangle([(x + dx - w) * S, y * S, (x + dx + w) * S, (y + 2) * S], fill=c)
    d.rounded_rectangle([16 * S, (HIT - 1.5) * S, 178 * S, (HIT + 1.5) * S],
                        radius=1.5 * S, fill=(238, 240, 244))
    for tn, s, fret in NOTES:
        x, p = XS[s], (t - tn) % 1
        if hits and p < 0.16:    # destello del golpe
            k = p / 0.16
            r = 14 + 15 * k
            d.ellipse([(x - r) * S, (HIT - r) * S, (x + r) * S, (HIT + r) * S],
                      outline=mix(COLORS[s], 1 - k), width=round(3 * S * (1 - k)) + 1)
        y = HIT - ((tn - t) % 1) * SCROLL
        a = vis(y)
        if a <= 0:
            continue
        d.rounded_rectangle([(x - 16) * S, (y - 14) * S, (x + 16) * S, (y + 14) * S],
                            radius=7 * S, fill=mix(COLORS[s], a), outline=BG, width=2 * S)
        d.text((x * S, y * S), str(fret), font=F_NOTE, anchor="mm",
               fill=mix(BG, a, mix(COLORS[s], a)))
    d.text((W / 2 * S, 338 * S), "MidiToDlc", font=F_BRAND, anchor="mm", fill=(238, 240, 244))
    return im


def small(im):
    return im.resize((W, H), Image.LANCZOS)


still = frame(0.06, hits=False)
small(still).save(OUT / "miditodlc-fija.png", optimize=True)

frames = [small(frame(i / FRAMES)) for i in range(FRAMES)]
sheet = Image.new("RGB", (W * 8, H * 8))
for i, f in enumerate(frames):
    sheet.paste(f, (i % 8 * W, i // 8 * H))
pal = sheet.quantize(255, method=Image.Quantize.MEDIANCUT)
q = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]
q[0].save(OUT / "miditodlc-animada.gif", save_all=True, append_images=q[1:],
          duration=MS, loop=0, optimize=False)

# Vista previa con una hora simulada (la banda pone la suya)
prev = Image.new("RGB", (W * 4 + 100, H + 40), (70, 74, 84))
mask = Image.new("L", (W * S, H * S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, W * S, H * S], radius=40 * S, fill=255)
mask = small(mask)
for i, im in enumerate([still] + [frame(k / FRAMES) for k in (1, 18, 42)]):
    ImageDraw.Draw(im).text((W / 2 * S, 66 * S), "10:08", font=font("seguisb.ttf", 54),
                            anchor="mm", fill=(255, 255, 255))
    prev.paste(small(im), (20 + i * (W + 20), 20), mask)
prev.save(OUT / "vista-previa.png")

# Huawei Health congela los GIF: 5 momentos para Galería, que cambia de imagen al girar la muñeca
paso = Image.new("RGB", (W * 5 + 120, H + 40), (70, 74, 84))
for i, golpe in enumerate((0, 2, 3, 5, 7)):
    im = frame(golpe / 8 + 0.03)
    small(im).save(OUT / f"bajo-{i + 1}.png", optimize=True)
    paso.paste(small(im), (20 + i * (W + 20), 20), mask)
paso.save(OUT / "vista-previa-galeria.png")
