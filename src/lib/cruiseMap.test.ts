import { expect, test } from "vitest";
import { curve, fit, inside, placeLabels, project, stops } from "./cruiseMap";
import { portCoord } from "./ports";

test("projeção equiretangular com correção cos(lat)", () => {
  const k = Math.cos((27 * Math.PI) / 180);
  const [x, y] = project([-48, -27], k);
  expect(x).toBeCloseTo(-48 * k);
  expect(y).toBe(27);
});

test("enquadra os pontos dentro da área útil sem distorcer", () => {
  const to = fit([[0, 0], [10, 20]], 300, 200, 20, 1);
  const [a, b] = [to([0, 0]), to([10, 20])];
  for (const [x, y] of [a, b]) {
    expect(x).toBeGreaterThanOrEqual(20); expect(x).toBeLessThanOrEqual(280);
    expect(y).toBeGreaterThanOrEqual(20); expect(y).toBeLessThanOrEqual(180);
  }
  expect((b[0] - a[0]) / (b[1] - a[1])).toBeCloseTo(0.5); // mesma escala nos dois eixos
  expect(b[1] - a[1]).toBeCloseTo(160); // a altura é o limite
  expect((a[0] + b[0]) / 2).toBeCloseTo(150); // centralizado
});

test("um ponto só usa o vão mínimo (sem NaN/Infinity)", () => {
  const p = fit([[5, 5]], 300, 200, 20, 4)([5, 5]);
  expect(p).toEqual([150, 100]);
  const q = fit([[5, 5]], 300, 200, 20, 4)([6, 5]);
  expect(q[0] - p[0]).toBeCloseTo(40); // 160px / 4 unidades
});

test("rótulos não cobrem outro rótulo nem bolinha; empurram na vertical", () => {
  const pin = (x: number, y: number, side: 1 | -1 = 1) => ({ x, y, r: 8, w: 60, side });
  // sozinho: do lado preferido, na altura do ponto
  expect(placeLabels([pin(100, 100)], 400, 250)).toEqual([{ x: 114, y: 104, side: 1 }]);
  // vizinho colado: o segundo não cabe no mesmo lugar e sobe 15px
  const [a, b] = placeLabels([pin(100, 100), pin(100, 104)], 400, 250);
  expect(a.y).toBe(104);
  expect(b.side === -1 || Math.abs(b.y - a.y) >= 14).toBe(true);
  // uma bolinha no caminho do lado preferido: vai pro outro lado
  expect(placeLabels([pin(100, 100), { ...pin(150, 100), w: 0 }], 400, 250)[0].side).toBe(-1);
  // não sai da área: perto da borda direita, troca de lado
  expect(placeLabels([pin(380, 100)], 400, 250)[0].side).toBe(-1);
});

test("ponto dentro de polígono", () => {
  const sq = [[[0, 0], [10, 0], [10, 10], [0, 10]]] as [number, number][][];
  expect(inside([5, 5], sq)).toBe(true);
  expect(inside([15, 5], sq)).toBe(false);
});

test("a curva vai pro lado do mar", () => {
  const terraEsq = [[[-100, -100], [0, -100], [0, 100], [-100, 100]]] as [number, number][][];
  const c1 = curve([10, 0], [10, 50], terraEsq);
  expect(c1.c[0]).toBeGreaterThan(10);
  expect(c1.d).toMatch(/^M10 0Q[\d.]+ 25 10 50$/);
  const terraDir = [[[12, -100], [100, -100], [100, 100], [12, 100]]] as [number, number][][];
  expect(curve([10, 0], [10, 50], terraDir).c[0]).toBeLessThan(10);
});

test("paradas numeradas (só as do mapa; fora da tabela = 0): sem dias no mar, volta ao porto reaproveita o número", () => {
  const { list, route } = stops([
    { name: "Itajaí", day: 1 }, { name: "Santos", day: 2 }, { name: "Navegação", day: 3 },
    { name: "Atlântida", day: 4 }, { name: "Itajaí", day: 5 },
  ]);
  expect(list.map((x) => [x.name, x.n, x.embark, !!x.coord])).toEqual([
    ["Itajaí", 1, true, true], ["Santos", 2, false, true], ["Atlântida", 0, false, false],
  ]);
  expect(route.map((x) => x.name)).toEqual(["Itajaí", "Santos", "Atlântida", "Itajaí"]);
});

test("tabela de portos ignora acento, caixa e o estado entre parênteses", () => {
  expect(portCoord("Santos (São Paulo)")).toEqual(portCoord("santos"));
  expect(portCoord("Montevideo")).toEqual(portCoord("Montevidéu"));
  expect(portCoord("Punta Del Este")).not.toBeNull();
  expect(portCoord("Lugar Nenhum")).toBeNull();
});
