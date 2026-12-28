"""Gera o ícone do Bucky rabiscado pelo laser (bucky-rabisco.svg e a versão pequena)."""
import math, random, pathlib
AQUI = pathlib.Path(__file__).parent

def curva(pts, fechada=False, n=14):
    """Catmull-Rom pelos pontos."""
    m = len(pts); g = (lambda i: pts[i % m]) if fechada else (lambda i: pts[max(0, min(m - 1, i))])
    out = []
    for i in range(m if fechada else m - 1):
        a, b, c, d = g(i - 1), g(i), g(i + 1), g(i + 2)
        for k in range(n):
            t = k / n
            out.append(tuple(.5 * (2*b[j] + (c[j]-a[j])*t + (2*a[j]-5*b[j]+4*c[j]-d[j])*t*t + (3*b[j]-a[j]-3*c[j]+d[j])*t**3) for j in (0, 1)))
    out.append(g(0) if fechada else pts[-1])
    return out

def d(pts): return "M" + "L".join(f"{x:.0f} {y:.0f}" for x, y in pts)

def tremido(pts, amp, rnd):
    f1, f2, q1, q2 = rnd.uniform(.05, .11), rnd.uniform(.05, .11), rnd.uniform(0, 6), rnd.uniform(0, 6)
    return [(x + amp * math.sin(i * f1 + q1), y + amp * math.sin(i * f2 + q2)) for i, (x, y) in enumerate(pts)]

def zigue(poly, passo, ang, rnd, folga=10):
    """Rabisco de vai e volta dentro de um contorno, num traço só."""
    c, s = math.cos(ang), math.sin(ang)
    r = [(x*c + y*s, -x*s + y*c) for x, y in poly]
    y, fim, out, lado = min(p[1] for p in r) + passo * .7, max(p[1] for p in r), [], 0
    while y < fim:
        xs = sorted(a[0] + (y-a[1])*(b[0]-a[0])/(b[1]-a[1]) for a, b in zip(r, r[1:] + r[:1]) if (a[1] <= y) != (b[1] <= y))
        if len(xs) >= 2 and xs[-1] - xs[0] > 2 * folga:
            ends = (xs[0] + folga + rnd.uniform(-6, 6), xs[-1] - folga + rnd.uniform(-6, 6))
            for x in (ends if lado == 0 else ends[::-1]): out.append((x*c - y*s, x*s + y*c))
            lado ^= 1
        y += passo
    return out

esp = lambda ps: [(1024 - x, y) for x, y in ps]
ORELHA = [(340,206),(236,214),(150,310),(104,450),(100,590),(142,694),(222,708),(286,628),(318,500),(338,380),(372,280)]
CABECA = [(340,206),(420,166),(512,156),(604,166),(684,206)]
FACE = [(336,400),(342,500),(350,600),(338,700),(372,800),(446,866),(512,878)]
FOCINHO = [(452,420),(420,520),(404,600)]
NARIZ = [(512,574),(436,580),(404,630),(432,690),(512,728),(592,690),(620,630),(588,580)]
BOCA = [(512,728),(510,778),(470,814),(418,806),(388,770)]
OLHO = [(414,362),(380,386),(376,428),(408,454),(446,440),(456,396)]
SOBR = [(368,322),(400,300),(442,308)]

def desenha(pequeno):
    rnd = random.Random(7)
    tinta, larg = "#3a1a0b", 34 if pequeno else 13
    p = []
    def risca(pts, fechada=False, w=larg, voltas=None):
        base = curva(pts, fechada)
        for k in range(1 if pequeno else (voltas or 3)):
            p.append(f'<path d="{d(tremido(base, 0 if pequeno else 3 + 4*k, rnd))}" stroke-width="{w if k == 0 else w*.6:.0f}"/>')
    # orelha esquerda pronta; a direita ainda está sendo feita
    risca(ORELHA, True)
    zz = zigue(curva(ORELHA, True), 46 if pequeno else 25, -.9, rnd)
    p.append(f'<path d="{d(zz)}" stroke-width="{26 if pequeno else 10}"/>')
    direita = curva(esp(ORELHA), True)
    corte = int(len(direita) * .56)
    if not pequeno:
        p.append(f'<path d="{d(direita[corte:])}" stroke-width="7" stroke-dasharray="4 22" opacity=".55"/>')
    for k in range(1 if pequeno else 3):
        p.append(f'<path d="{d(tremido(direita[:corte], 0 if pequeno else 3*k, rnd)[:None] + [direita[corte]])}" stroke-width="{larg if k == 0 else larg*.6:.0f}"/>')
    risca(CABECA); risca(FACE); risca(esp(FACE))
    if not pequeno:
        risca(FOCINHO, voltas=2, w=10); risca(esp(FOCINHO), voltas=2, w=10); risca(SOBR, voltas=2); risca(esp(SOBR), voltas=2)
        for x, y in ((432,742),(462,764),(406,722)):
            for q in (x, 1024 - x): p.append(f'<circle cx="{q}" cy="{y}" r="5" fill="{tinta}" stroke="none"/>')
        # pelo da testa
        p.append(f'<path d="{d([(470,196),(492,268),(504,200),(516,286),(526,200),(542,264),(560,196)])}" stroke-width="8"/>')
    risca(BOCA); risca(esp(BOCA))
    for forma in (NARIZ, OLHO, esp(OLHO)):
        c = curva(forma, True)
        p.append(f'<path d="{d(c)}Z" fill="{tinta}" fill-opacity="{1 if pequeno else .82}" stroke-width="{larg*.8:.0f}"/>')
        if not pequeno: p.append(f'<path d="{d(zigue(c, 13, .5, rnd, 2))}" stroke-width="9"/>')
    luz = [(404,392,15),(1024-428,392,15)] + [(478,612,18)]
    brilho = "".join(f'<ellipse cx="{x}" cy="{y}" rx="{r*(1.5 if y > 500 else 1)}" ry="{r}" fill="#ffe9c9"/>' for x, y, r in luz)
    px, py = direita[corte]
    feixe = (f'<path d="M{px:.0f} {py:.0f}L{px+70:.0f} -20" stroke="#2f6bff" stroke-width="{44 if pequeno else 26}" opacity=".45"/>'
             f'<path d="M{px:.0f} {py:.0f}L{px+70:.0f} -20" stroke="#2f6bff" stroke-width="{20 if pequeno else 10}"/>'
             f'<circle cx="{px:.0f}" cy="{py:.0f}" r="110" fill="url(#g)"/><circle cx="{px:.0f}" cy="{py:.0f}" r="{34 if pequeno else 20}" fill="#fff"/>')
    if not pequeno:
        for k in range(8):
            a = k * math.pi / 4 + .3; r0, r1 = 46, 74 + 14 * (k % 2)
            feixe += f'<path d="M{px+r0*math.cos(a):.0f} {py+r0*math.sin(a):.0f}L{px+r1*math.cos(a):.0f} {py+r1*math.sin(a):.0f}" stroke="#2f6bff" stroke-width="9"/>'
    veios = "" if pequeno else "".join(f'<path d="M0 {y}C260 {y-34} 560 {y+40} 1024 {y-12}"/>' for y in range(70, 1020, 104))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<title>Bucky, o salsichinha, sendo rabiscado pelo laser</title>
<defs><clipPath id="c"><rect width="1024" height="1024" rx="220"/></clipPath><radialGradient id="g"><stop offset="0" stop-color="#6fa0ff"/><stop offset=".35" stop-color="#2f6bff" stop-opacity=".7"/><stop offset="1" stop-color="#2f6bff" stop-opacity="0"/></radialGradient></defs>
<g clip-path="url(#c)" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect width="1024" height="1024" fill="#eec48c"/>
<g stroke="#dba868" stroke-width="8" opacity=".6">{veios}</g>
<g stroke="{tinta}">{"".join(p)}</g>
{brilho}{feixe}</g></svg>
'''
(AQUI / "bucky-rabisco.svg").write_text(desenha(False), encoding="utf-8", newline="\n")
(AQUI / "bucky-rabisco-pequeno.svg").write_text(desenha(True), encoding="utf-8", newline="\n")
