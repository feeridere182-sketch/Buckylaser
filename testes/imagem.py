"""Gera a imagem de teste do modo Imagem: tons, degradê, traços finos e o Bucky sombreado. 45 x 33 mm a 20 px/mm."""
import pathlib, sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
AQUI = pathlib.Path(__file__).parent
sys.path.insert(0, str(AQUI.parent / "marca"))
from rabisco import curva, esp, ORELHA, CABECA, FACE, FOCINHO, NARIZ, BOCA, OLHO, SOBR

S = 40                                   # pontos por mm ao desenhar; no fim cai para 20
W, H = 45 * S, 33 * S
mm = lambda *v: [x * S for x in v]
img = Image.new("L", (W, H), 255)
dr = ImageDraw.Draw(img)

K = .0325 * S                            # Bucky com uns 27 x 23,5 mm
P = lambda ps: [((x - 512) * K + 14.4 * S, (y - 150) * K + .7 * S) for x, y in ps]

def mascara(pts):
    m = Image.new("L", (W, H), 0); ImageDraw.Draw(m).polygon(pts, fill=255); return m
def pinta(pts, borda, meio, raio):
    """Preenche do tom `borda` ao tom `meio`, como um volume arredondado."""
    m = mascara(pts)
    luz = m.filter(ImageFilter.GaussianBlur(raio * S)).point(lambda v: max(0, min(255, (v - 128) * 2)))
    img.paste(Image.composite(Image.new("L", (W, H), meio), Image.new("L", (W, H), borda), luz), (0, 0), m)
def mancha(cx, cy, rx, ry, tom, raio, dentro):
    m = Image.new("L", (W, H), 0); (x, y), = P([(cx, cy)])
    ImageDraw.Draw(m).ellipse((x - rx*K, y - ry*K, x + rx*K, y + ry*K), fill=255)
    img.paste(tom, (0, 0), ImageChops.multiply(m.filter(ImageFilter.GaussianBlur(raio * S)), dentro))
def risca(pts, w):
    p = P(curva(pts)); dr.line(p, fill=0, width=round(w * S), joint="curve")
    for x, y in (p[0], p[-1]): dr.ellipse((x - w*S/2, y - w*S/2, x + w*S/2, y + w*S/2), fill=0)

rosto = P(curva(CABECA) + curva(esp(FACE)) + curva(FACE)[::-1])
pinta(rosto, 95, 205, 1.6)
dentro = mascara(rosto)
mancha(512, 700, 130, 130, 245, .8, dentro)
mancha(512, 330, 34, 190, 240, .7, dentro)
for q in (416, 608): mancha(q, 400, 74, 84, 120, .6, dentro)
for o in (ORELHA, esp(ORELHA)):
    pinta(P(curva(o, True)), 25, 120, 1.7)
    risca(o + o[:1], .3)
for t in (CABECA, FACE, esp(FACE)): risca(t, .3)
for t in (BOCA, esp(BOCA)): risca(t, .3)
for t in (SOBR, esp(SOBR)): risca(t, .4)
for f in (NARIZ, OLHO, esp(OLHO)): pinta(P(curva(f, True)), 0, 45, .5)
for x, y, r in ((404, 392, 17), (596, 392, 17), (478, 612, 20)):
    (cx, cy), = P([(x, y)]); dr.ellipse((cx - r*K, cy - r*K, cx + r*K, cy + r*K), fill=255)

# traços finos, do mais fino ao mais grosso, em pé e deitados
x = 30.0
for w in (.1, .2, .3, .5, .8):
    dr.rectangle(mm(x, 1, x + w, 8), fill=0); x += w + 2.6
y = 10.0
for w in (.1, .2, .3, .5, .8):
    dr.rectangle(mm(30, y, 43.6, y + w), fill=0); y += w + .8
# letras: 3, 2 e 1,5 mm de altura
y = 16.2
for alt in (3, 2, 1.5):
    f = ImageFont.truetype("arialbd.ttf", round(alt * S / .716))
    dr.text((30 * S, (y + alt) * S), "BUCKY", font=f, fill=0, anchor="ls"); y += alt + .7

# degradê e escala de 9 tons (100 % a 0 %), com moldura
for px in range(44 * S):
    dr.line((.5*S + px, 25.2*S, .5*S + px, 28*S), fill=round(255 * px / (44*S - 1)))
for i in range(9):
    a = .5 + i * 44 / 9
    dr.rectangle(mm(a, 28.6, a + 44/9, 32.4), fill=round(255 * i / 8))
for a, b in ((25.2, 28), (28.6, 32.4)): dr.rectangle(mm(.5, a, 44.5, b), outline=0, width=round(.2 * S))

img.resize((900, 660), Image.LANCZOS).save(AQUI / "imagem-teste-bucky-45x33mm.png", dpi=(508, 508), optimize=True)
