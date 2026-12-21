// Helpers puros do mapinha do roteiro: projeção, enquadramento, curvas pelo mar e rótulos sem sobrepor.
import { portCoord } from "./ports";

export type Pt = [number, number];
export interface Stop { name: string; day?: number }
export interface MapStop { name: string; n: number; embark: boolean; coord: Pt | null }

export const SEA = "Navegação";

/** Equiretangular com correção cos(lat): [lon·k, −lat] (y cresce pro sul, como no SVG). */
export const project = ([lon, lat]: Pt, k: number): Pt => [lon * k, -lat];

/** Função que leva os pontos (já projetados) pra dentro de w×h com `pad` de folga, mesma escala nos dois eixos, centralizados.
 * `minSpan`: menor vão mostrado (um porto só não vira zoom infinito). */
export function fit(pts: Pt[], w: number, h: number, pad: number, minSpan: number): (p: Pt) => Pt {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const s = Math.min((w - 2 * pad) / Math.max(x1 - x0, minSpan), (h - 2 * pad) / Math.max(y1 - y0, minSpan));
  return ([x, y]) => [w / 2 + (x - cx) * s, h / 2 + (y - cy) * s];
}

export interface Pin { x: number; y: number; r: number; w: number; side: 1 | -1 }
export interface Label { x: number; y: number; side: 1 | -1 }
type Box = [number, number, number, number];
const hit = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Rótulos sem sobrepor: cada um tenta o lado preferido e o outro, empurrando na vertical (0, ±15, ±30…) até não
 * cobrir outro rótulo nem bolinha e caber em w×h. Em ordem (o embarque primeiro). y = linha de base do texto. */
export function placeLabels(pins: Pin[], w: number, h: number, gap = 15): Label[] {
  const dots: Box[] = pins.map((p) => [p.x - p.r - 1, p.y - p.r - 1, p.x + p.r + 1, p.y + p.r + 1]);
  const taken: Box[] = [];
  return pins.map((p, i) => {
    let first: [Label, Box] | null = null;
    for (const dy of [0, -1, 1, -2, 2, -3, 3].map((k) => k * gap))
      for (const side of [p.side, -p.side as 1 | -1]) {
        const x = p.x + side * (p.r + 6), y = p.y + 4 + dy;
        const box: Box = side > 0 ? [x, y - 11, x + p.w, y + 3] : [x - p.w, y - 11, x, y + 3];
        const ok = box[0] >= 2 && box[2] <= w - 2 && box[1] >= 2 && box[3] <= h - 2
          && !taken.some((b) => hit(b, box)) && !dots.some((b, j) => j !== i && hit(b, box));
        first ??= [{ x, y, side }, box];
        if (ok) { taken.push(box); return { x, y, side }; }
      }
    taken.push(first![1]);
    return first![0];
  });
}

/** Ponto dentro de algum dos polígonos (par-ímpar). */
export function inside([x, y]: Pt, rings: Pt[][]): boolean {
  let hit = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit;
  return hit;
}

const f = (n: number) => String(Math.round(n * 10) / 10);

/** Curva quadrática de a até b pelo mar: entre os dois lados e algumas curvaturas, a que menos passa por terra
 * (amostrada fora das pontas, já que o porto fica na costa); empate: menos curvada, depois a do leste. */
export function curve(a: Pt, b: Pt, land: Pt[][]): { d: string; c: Pt } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const at = (c: Pt, t: number): Pt => [0, 1].map((i) => (1 - t) ** 2 * a[i] + 2 * (1 - t) * t * c[i] + t * t * b[i]) as Pt;
  let best: { c: Pt; hits: number } | null = null;
  for (const bend of [0.18, 0.3, 0.45, 0.6])
    for (const c of ([1, -1].map((s) => [(a[0] + b[0]) / 2 - dy * bend * s, (a[1] + b[1]) / 2 + dx * bend * s]) as Pt[]).sort((p, q) => q[0] - p[0])) {
      const hits = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].filter((t) => inside(at(c, t), land)).length;
      if (!best || hits < best.hits) best = { c, hits };
    }
  const c = best!.c;
  return { d: `M${f(a[0])} ${f(a[1])}Q${f(c[0])} ${f(c[1])} ${f(b[0])} ${f(b[1])}`, c };
}

/** Portos numerados na ordem da 1ª visita (só os que estão no mapa; fora da tabela fica n = 0) (dias no mar fora; voltar a um porto reaproveita o número)
 * e a rota em ordem, sem repetir o mesmo porto em seguida. */
export function stops(ports: Stop[]): { list: MapStop[]; route: MapStop[] } {
  const list: MapStop[] = [], route: MapStop[] = [];
  for (const p of ports) {
    if (p.name === SEA) continue;
    let s = list.find((x) => x.name === p.name);
    if (!s) {
      const coord = portCoord(p.name);
      list.push((s = { name: p.name, n: coord ? list.filter((x) => x.coord).length + 1 : 0, embark: !list.length, coord }));
    }
    if (route[route.length - 1] !== s) route.push(s);
  }
  return { list, route };
}
