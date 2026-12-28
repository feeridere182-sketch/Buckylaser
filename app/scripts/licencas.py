"""Junta os textos de licença de tudo o que vai dentro do app em src-tauri/licencas/TERCEIROS.txt.

    npm run licencas

Rode quando mudar uma dependência. Para com erro se alguma biblioteca não tiver texto de licença:
nesse caso, ponha o texto do repositório dela em src-tauri/licencas/faltantes/<nome>.txt.
"""
import html, json, re, subprocess, sys
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
OUT = APP / "src-tauri" / "licencas"
EXTRA = {p.stem: p for p in (OUT / "faltantes").glob("*.txt")}
SAME = {"webview2-com-sys": "webview2-com", "webview2-com-macros": "webview2-com"}
NAME = re.compile(r"(licen[sc]e|copying|notice|copyright|unlicense)|licen[sc]e(\.\w+)?$", re.I)
# o que a biblioteca padrão do Rust leva junto num programa de Windows
STD = {"addr2line", "adler2", "cfg-if", "compiler_builtins", "gimli", "hashbrown", "libm", "memchr", "miniz_oxide", "object", "rustc-demangle", "std_detect"}


def run(*a):
    return subprocess.run(a, cwd=APP / "src-tauri", capture_output=True, check=True).stdout.decode("utf-8")


def texts(folder):
    files = [f for f in Path(folder).rglob("*") if f.is_file() and NAME.match(f.name) or f.is_file() and re.search(r"_LICENSE(\.txt)?$", f.name)]
    files = [f for f in files if "node_modules" not in f.relative_to(folder).parts and f.suffix not in (".rs", ".js", ".ts", ".spdx")]
    return [f.read_text(encoding="utf-8-sig", errors="replace") for f in sorted(files)]


def main():
    meta = json.loads(run("cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc"))
    pkgs = {p["id"]: p for p in meta["packages"]}
    nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
    todo, seen = [p["id"] for p in meta["packages"] if p["name"] == "app"], set()
    while todo:
        i = todo.pop()
        if i not in seen:
            seen.add(i)
            todo += [d["pkg"] for d in nodes[i]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    items = [(p["name"], p["version"], p["license"], p["repository"] or f"https://crates.io/crates/{p['name']}", Path(p["manifest_path"]).parent)
             for p in (pkgs[i] for i in seen) if p["source"]]
    lock = json.loads((APP / "package-lock.json").read_text(encoding="utf-8"))["packages"]
    for path, v in lock.items():
        if path and not v.get("dev"):
            name = path.split("node_modules/")[-1]
            items.append((name, v["version"], v["license"], f"https://www.npmjs.com/package/{name}", APP / path))

    groups, missing = {}, []
    for name, version, lic, url, folder in sorted(items, key=lambda x: (x[0].lower(), x[1])):
        found = texts(folder)
        extra = EXTRA.get(SAME.get(name, name))
        if not found and extra:
            found = [extra.read_text(encoding="utf-8-sig")]
        if not found and name == "@tauri-apps/plugin-dialog":
            found = texts(APP / "node_modules/@tauri-apps/api")
        if not found:
            missing.append(name)
        for t in found:
            clean = "\n".join(x.rstrip() for x in t.replace("\r\n", "\n").strip("\n").split("\n"))
            groups.setdefault(" ".join(clean.split()), (clean, []))[1].append(f"{name} {version}")
    if missing:
        sys.exit("Sem texto de licença: " + ", ".join(missing))

    page = Path(run("rustc", "--print", "sysroot").strip()) / "share/doc/rust/COPYRIGHT-library.html"
    std = html.unescape(re.sub(r"<[^>]+>", "", page.read_text(encoding="utf-8")))
    head, *crates = std.split("📦 ")
    keep = [c for c in crates if re.match(r"(.+?)-\d", c.strip()) and re.match(r"(.+?)-\d", c.strip())[1] in STD]
    std = re.sub(r"\n\s*\n+", "\n\n", head + "\n\n".join(keep)).strip()

    line = "=" * 78
    out = [
        "Bucky Laser - third-party software notices", "",
        "Bucky Laser itself is under the GNU GPL version 3 (see LICENSE.txt).",
        "It includes the libraries below, each under its own license. Where a library offers",
        "more than one license, Bucky Laser uses one that is compatible with the GPL version 3.",
        "The unmodified source of every library, including those under MPL-2.0, is at the address",
        "next to its name, and also at https://crates.io or https://www.npmjs.com.", "",
        line, "LIBRARIES", line, "",
        *[f"{n} {v} - {l}\n    {u}" for n, v, l, u, _ in sorted(items, key=lambda x: (x[0].lower(), x[1]))], "",
        line, "LICENSE TEXTS", line, "",
    ]
    for text, names in groups.values():
        out += ["-" * 78, "Applies to: " + ", ".join(dict.fromkeys(names)), "-" * 78, "", text, ""]
    out += [line, "MICROSOFT WEBVIEW2 SDK (loader)", line, "", EXTRA["webview2-sdk"].read_text(encoding="utf-8-sig").strip(), "",
            line, "RUST STANDARD LIBRARY", line, "", std, ""]
    data = "\n".join(out).replace("\r", "")
    (OUT / "TERCEIROS.txt").write_text(data, encoding="utf-8", newline="\n")
    print(f"{len(items)} bibliotecas, {len(groups)} textos, {len(data) // 1024} kB")


main()
