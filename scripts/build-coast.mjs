// Gera src/lib/coast.json: contorno da América do Sul (Natural Earth 1:110m land, domínio público),
// recortado à costa leste. Uso: node scripts/build-coast.mjs [ne_110m_land.geojson local]
import { readFileSync, writeFileSync } from "node:fs";

const URL_NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson";
const geo = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : await (await fetch(URL_NE)).json();
// região do spec (lat -56..0, lon -75..-30) com folga pra margem do mapa não mostrar a borda do recorte
const [W, E, S, N] = [-82, -25, -60, 6];

// Sutherland–Hodgman contra o retângulo: o polígono continua fechado (bom pra preencher)
function clip(ring) {
  const edges = [
    [(p) => p[0] >= W, (a, b) => [W, a[1] + ((b[1] - a[1]) * (W - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= E, (a, b) => [E, a[1] + ((b[1] - a[1]) * (E - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= S, (a, b) => [a[0] + ((b[0] - a[0]) * (S - a[1])) / (b[1] - a[1]), S]],
    [(p) => p[1] <= N, (a, b) => [a[0] + ((b[0] - a[0]) * (N - a[1])) / (b[1] - a[1]), N]],
  ];
  let out = ring;
  for (const [inside, cut] of edges) {
    const src = out;
    out = [];
    src.forEach((b, i) => {
      const a = src[(i + src.length - 1) % src.length];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); }
      else if (inside(a)) out.push(cut(a, b));
    });
    if (!out.length) break;
  }
  return out;
}

const r1 = (x) => Math.round(x * 10) / 10;
const rings = geo.features
  .flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates))
  .map((poly) => clip(poly[0]).map(([x, y]) => [r1(x), r1(y)]))
  .map((ring) => ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1]))
  .filter((ring) => ring.length >= 3);

writeFileSync(new URL("../src/lib/coast.json", import.meta.url), JSON.stringify(rings));
console.log(`${rings.length} contornos, ${rings.reduce((n, r) => n + r.length, 0)} pontos`);
