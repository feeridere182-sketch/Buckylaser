"""Gera tokens.css e tailwind.tokens.js a partir de tokens.json.
Rodar depois de qualquer mudança em tokens.json:
    python build_tokens.py
"""
import json, os
here = os.path.dirname(os.path.abspath(__file__))
t = json.load(open(os.path.join(here, "tokens.json"), encoding="utf-8"))
c = t["color"]

def block(sel, d):
    return sel + " {\n" + "".join(f"  --color-{k}: {v};\n" for k, v in d.items()) + "}\n"

css = ["/* Gerado por build_tokens.py a partir de tokens.json. Não editar à mão. */\n"]
root = [":root {\n"]
root += [f"  --layer-{k}: {v};\n" for k, v in c["layer"].items()]
root.append(f"  --font-sans: {t['font']['sans']};\n  --font-mono: {t['font']['mono']};\n")
for k, v in t["type"].items():
    root.append(f"  --text-{k}: {v['size']}px;\n  --leading-{k}: {v['line']}px;\n  --weight-{k}: {v['weight']};\n")
for i, v in enumerate(t["space"]):
    root.append(f"  --space-{i}: {v}px;\n")
for k, v in t["size"].items():
    root.append(f"  --size-{k}: {v}px;\n")
for k, v in t["radius"].items():
    root.append(f"  --radius-{k}: {v}px;\n")
for k, v in t["border-width"].items():
    root.append(f"  --border-{k}: {v}px;\n")
for k, v in t["shadow"].items():
    root.append(f"  --shadow-{k}: {v};\n")
for k, v in t["motion"].items():
    root.append(f"  --motion-{k}: {v};\n")
for k, v in t["z"].items():
    root.append(f"  --z-{k}: {v};\n")
root.append("}\n")
css.append("".join(root))
css.append(block(":root, [data-theme='dark']", c["dark"]))
css.append(block("[data-theme='light']", c["light"]))
css.append("@media (prefers-color-scheme: light) {\n" + block("  :root:not([data-theme])", c["light"]).replace("\n  --", "\n    --") + "}\n")
css.append("@media (prefers-reduced-motion: reduce) {\n  :root { --motion-fast: 0ms; --motion-base: 0ms; }\n}\n")
open(os.path.join(here, "tokens.css"), "w", encoding="utf-8").write("\n".join(css))

colors = {k: f"var(--color-{k})" for k in c["dark"]}
colors["layer"] = {k: f"var(--layer-{k})" for k in c["layer"]}
tw = {
    "colors": colors,
    "fontFamily": {"sans": "var(--font-sans)", "mono": "var(--font-mono)"},
    "fontSize": {k: [f"var(--text-{k})", {"lineHeight": f"var(--leading-{k})", "fontWeight": f"var(--weight-{k})"}] for k in t["type"]},
    "spacing": {str(i): f"var(--space-{i})" for i in range(len(t["space"]))} | {k: f"var(--size-{k})" for k in t["size"]},
    "borderRadius": {k: f"var(--radius-{k})" for k in t["radius"]} | {"none": "0"},
    "borderWidth": {k: f"var(--border-{k})" for k in t["border-width"]} | {"0": "0", "DEFAULT": "var(--border-hair)"},
    "boxShadow": {k: f"var(--shadow-{k})" for k in t["shadow"]} | {"none": "none"},
    "transitionDuration": {"fast": "var(--motion-fast)", "base": "var(--motion-base)"},
    "transitionTimingFunction": {"DEFAULT": "var(--motion-ease)"},
    "zIndex": {k: f"var(--z-{k})" for k in t["z"]},
}
js = ("// Gerado por build_tokens.py a partir de tokens.json. Não editar à mão.\n"
      "// Uso em tailwind.config: theme: require('./tailwind.tokens.js') — substitui o tema padrão,\n"
      "// então só existem as classes do sistema (bg-surface, text-muted, p-4, rounded-sm...).\n"
      "module.exports = " + json.dumps(tw, ensure_ascii=False, indent=2) + ";\n")
open(os.path.join(here, "tailwind.tokens.js"), "w", encoding="utf-8").write(js)
print("ok: tokens.css, tailwind.tokens.js")
