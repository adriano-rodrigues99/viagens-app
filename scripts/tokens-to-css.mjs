import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const t = JSON.parse(readFileSync("design/project/tokens.json", "utf8"));
const vars = (mode) => t.color.tokens.map((c) => `  --${c.name}: ${c.value[mode]};`).join("\n");
const plain = [...t.spacing.tokens, ...t.radius.tokens, ...t.shadow.tokens, ...t.layout.tokens]
  .map((x) => `  --${x.name}: ${x.value};`).join("\n");
const fams = Object.entries(t.type.families).map(([k, v]) => `  --font-${k}: ${v};`).join("\n");

const classes = t.type.groups.flatMap((g) =>
  g.styles.map((s) => {
    const ls = s.letterSpacing ? ` letter-spacing: ${s.letterSpacing};` : "";
    return `.t-${s.name} { font-family: var(--font-${g.family}); font-size: ${s.fontSize}; line-height: ${s.lineHeight}; font-weight: ${s.fontWeight};${ls} }`;
  })).join("\n");

const css = `/* Gerado por scripts/tokens-to-css.mjs a partir de design/project/tokens.json. Nao editar. */
:root {
${vars("light")}
${plain}
${fams}
}

@media (prefers-color-scheme: dark) {
  :root {
${vars("dark").replace(/^/gm, "  ")}
  }
}

${classes}
`;
mkdirSync("src/styles", { recursive: true });
writeFileSync("src/styles/tokens.css", css);
