// Lista os textos do app que ainda não têm tradução. `npm run idiomas`
// Os textos do código são em português; src/i18n/en.json e es.json traduzem cada um na hora de mostrar.
import fs from "node:fs";
import ts from "typescript";

const letters = (t) => /[A-Za-zÀ-ú]{2,}/.test(t.replace(/\{\d+\}/g, ""));
const human = (t) => letters(t) && (/[À-ú]/.test(t) || /^[^a-z]*[A-ZÀ-Ú][a-zà-ú]/.test(t) || /[a-z]{2,} [a-z({]/.test(t) || /\} \(?[a-zà-ú]{4,}/.test(t));
const SQL = /^(select|insert|update|delete|begin|alter) /;
const SKIP_ATTR = new Set(["className", "d", "id", "viewBox", "name", "type", "role", "htmlFor", "transform", "style", "key", "points", "autoComplete", "aria-labelledby", "aria-describedby"]);

export function collect() {
  const found = new Map();
  // cada parágrafo é traduzido sozinho, como em src/i18n/index.ts
  const add = (text, where, sure) => {
    for (const p of text.split("\n\n")) {
      const holes = [], t = p.trim().replace(/[ \t]*\n[ \t]+/g, " ").replace(/\{(\d+)\}/g, (_, n) => `{${holes.includes(n) ? holes.indexOf(n) : holes.push(n) - 1}}`);
      if ((sure ? letters(t) : human(t)) && !SQL.test(t)) found.has(t) || found.set(t, where);
    }
  };
  const files = ["src", "src/components"].flatMap((d) => fs.readdirSync(d).filter((f) => /\.tsx?$/.test(f)).map((f) => `${d}/${f}`));
  for (const f of files) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const hasJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n) || !!ts.forEachChild(n, (c) => hasJsx(c) || undefined);
    const jsxText = (s) => {
      if (!/\n/.test(s)) return s;
      const l = s.split(/\r?\n/);
      return l.map((x, i) => (i ? x.trimStart() : x)).map((x, i) => (i < l.length - 1 ? x.trimEnd() : x)).filter((x) => x).join(" ");
    };
    const parts = (n) => {
      if (ts.isParenthesizedExpression(n)) return parts(n.expression);
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [n.text];
      if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.flatMap((s) => [null, s.literal.text])];
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return [...parts(n.left), ...parts(n.right)];
      return [null];
    };
    const key = (ps) => { let i = 0; return ps.map((p) => (p === null ? `{${i++}}` : p)).join(""); };
    const visit = (n) => {
      const where = () => `${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      if (ts.isImportDeclaration(n) || ts.isTypeNode(n)) return;
      if (ts.isJsxAttribute(n) && SKIP_ATTR.has(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer)) return;
      if (ts.isJsxAttribute(n) && n.name.getText() === "className") return;
      if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
        let run = [];
        const flush = () => { if (run.some((p) => p !== null)) add(key(run), where(), true); run = []; };
        for (const c of n.children) {
          if (ts.isJsxText(c)) { const t = jsxText(c.text); if (t) run.push(t); }
          else if (ts.isJsxExpression(c)) { if (c.expression) hasJsx(c.expression) ? flush() : run.push(...parts(c.expression)); }
          else flush();
        }
        flush();
      }
      const chained = n.parent && ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
      const text = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n) || ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
      if (text && !chained && !ts.isJsxExpression(n.parent) || text && ts.isJsxExpression(n.parent) && ts.isJsxAttribute(n.parent.parent)) {
        const p = parts(n);
        if (p.some((x) => x !== null)) add(key(p), where(), false);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  for (const d of ["../core/src", "src-tauri/src"]) for (const f of fs.readdirSync(d, { recursive: true }).map((x) => x.replaceAll("\\", "/")).filter((x) => x.endsWith(".rs"))) {
    const s = fs.readFileSync(`${d}/${f}`, "utf8").split("#[cfg(test)]")[0].replace(/^\s*\/\/.*$/gm, "");
    for (const m of s.matchAll(/"((?:[^"\\]|\\[\s\S])*)"/g)) {
      let i = 0;
      const t = m[1].replace(/\\\r?\n\s*/g, "").replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\{\{|\}\}/g, "").replace("{OUT_OF_AREA}", "sai da área").replace(/\{[^{}]*\}/g, () => `{${i++}}`);
      if (/[À-ú]/.test(t) || /[a-z]{2,} [a-z({]/.test(t)) add(t, `${d}/${f}`, false);
    }
  }
  return found;
}

if (process.argv[1]?.endsWith("idiomas.mjs")) {
  const found = collect(), ignore = new Set(JSON.parse(fs.readFileSync("src/i18n/ignorar.json", "utf8")));
  let bad = 0;
  for (const lang of ["en", "es"]) {
    const dict = JSON.parse(fs.readFileSync(`src/i18n/${lang}.json`, "utf8"));
    for (const [t, where] of found) if (!(t in dict) && !ignore.has(t)) { bad++; console.log(`${lang}  ${where}  ${JSON.stringify(t)}`); }
    const holes = (t) => [...new Set(t.match(/\{\d+\}/g))].sort().join();
    for (const [k, v] of Object.entries(dict)) if (holes(k) !== holes(v.replace(/!\}/g, "}"))) { bad++; console.log(`${lang}  lacunas diferentes  ${JSON.stringify(k)}`); }
  }
  console.log(bad ? `${bad} para arrumar` : `Tudo traduzido: ${found.size} textos.`);
  process.exit(bad ? 1 : 0);
}
