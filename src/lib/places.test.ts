import { expect, test } from "vitest";
import { parseRoute, search } from "./places";

test("search", () => {
  const codes = search("rio").map((p) => p.code);
  expect(codes.slice(0, 3)).toEqual(["RIO", "GIG", "SDU"]);
  expect(search("rio", 20).map((p) => p.code)).toContain("RBR");
  expect(search("florian")[0].code).toBe("FLN");
  expect(search("são paulo").map((p) => p.code)).toContain("SAO");
  expect(search("bogotá")[0].code).toBe("BOG");
  expect(search("sampa")[0].code).toBe("SAO");
  expect(search("")).toEqual([]);
});

test("parseRoute", () => {
  const r = parseRoute("floripa rio")!;
  expect([r.from.code, r.to.code]).toEqual(["FLN", "RIO"]);
  const b = parseRoute("bogota", "GRU")!;
  expect([b.from.code, b.to.code]).toEqual(["GRU", "BOG"]);
  expect(parseRoute("bogota")).toBeNull(); // só o destino, sem origem nos Ajustes
  const s = parseRoute("são paulo bogota")!;
  expect([s.from.code, s.to.code]).toEqual(["SAO", "BOG"]);
  expect(parseRoute("xyzzy")).toBeNull();
});

test("parseRoute: só a origem padrão não é rota", () => {
  expect(parseRoute("floripa")).toBeNull();
  expect(parseRoute("fln")).toBeNull();
});

test("hífen e espaços repetidos separam palavras", () => {
  expect(search("são-paulo")[0].code).toBe("SAO");
  expect(search("sao  paulo")[0].code).toBe("SAO");
  const r = parseRoute("floripa  são-paulo")!;
  expect([r.from.code, r.to.code]).toEqual(["FLN", "SAO"]);
});

test("rio: aeroportos do Brasil primeiro", () => {
  expect(search("rio").map((p) => p.code).slice(0, 4)).toEqual(["RIO", "GIG", "SDU", "RBR"]);
});
