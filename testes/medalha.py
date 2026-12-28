"""Gera a medalha de teste do Bucky: preto = gravar, vermelho = cortar. Medidas em mm."""
import math, pathlib, random, sys
AQUI = pathlib.Path(__file__).parent
sys.path.insert(0, str(AQUI.parent / "marca"))
from rabisco import curva, zigue, esp, ORELHA, CABECA, FACE, FOCINHO, NARIZ, BOCA, OLHO

K = .040
P = lambda ps: [(30 + (x - 512) * K, 9.6 + (y - 156) * K) for x, y in ps]
def path(ps, fecha=False):
    ps = ps[:-1] if fecha else ps
    return '<path d="M' + "L".join(f"{x:.2f} {y:.2f}" for x, y in ps) + ("Z" if fecha else "") + '"/>'

grava = []
for forma in (ORELHA, esp(ORELHA)): grava.append(path(P(curva(forma, True)), True))
grava.append(path(P(curva(CABECA))))
grava.append(path(P(curva(FACE + esp(FACE)[-2::-1]))))          # rosto num traço só
for t in (FOCINHO, esp(FOCINHO)): grava.append(path(P(curva(t))))
grava.append(path(P(curva(BOCA[::-1] + esp(BOCA)[1:]))))        # boca num traço só
for forma in (NARIZ, OLHO, esp(OLHO)):
    c = curva(forma, True)
    grava.append(path(P(c), True))
    grava.append(path(P(zigue(c, 13, .5, random.Random(7), 8))))  # preenchido a ~0,5 mm

# letras de um traço só, caixa de 3 x 5
arco = lambda cx, cy, rx, ry, a, b: [(cx + rx*math.cos(math.radians(a + (b-a)*i/12)), cy + ry*math.sin(math.radians(a + (b-a)*i/12))) for i in range(13)]
LETRAS = {
    "B": [[(0,5),(0,0),(1.7,0)] + arco(1.7,1.2,1.1,1.2,-90,90) + [(0,2.4)], [(1.7,2.4)] + arco(1.7,3.7,1.3,1.3,-90,90) + [(0,5)]],
    "U": [[(0,0),(0,3.5)] + arco(1.5,3.5,1.5,1.5,180,0) + [(3,0)]],
    "C": [arco(1.6,2.5,1.6,2.5,-45,-315)],
    "K": [[(0,0),(0,5)], [(2.9,0),(0,3)], [(1.1,1.9),(3,5)]],
    "Y": [[(0,0),(1.5,2.4),(3,0)], [(1.5,2.4),(1.5,5)]],
}
x0 = 30 - (5*3 + 4*1.5) / 2
for i, l in enumerate("BUCKY"):
    for t in LETRAS[l]: grava.append(path([(x0 + i*4.5 + x, 44.5 + y) for x, y in t]))

(AQUI / "medalha-bucky-60mm.svg").write_text(f'''<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60">
<title>Medalha de teste do Bucky, 60 mm: preto grava, vermelho corta</title>
<g fill="none" stroke="#000000" stroke-width=".35" stroke-linecap="round" stroke-linejoin="round">
{chr(10).join(grava)}
</g>
<g fill="none" stroke="#ff0000" stroke-width=".2">
<circle cx="30" cy="5" r="2"/>
<circle cx="30" cy="30" r="29.9"/>
</g>
</svg>
''', encoding="utf-8", newline="\n")
