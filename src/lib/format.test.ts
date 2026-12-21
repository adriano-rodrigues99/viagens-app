import { expect, test } from "vitest";
import { brl, dataCurta, intervalo, hora } from "./format";

test("format", () => {
  expect(brl(1952)).toBe("R$ 1.952");
  expect(brl(740)).toBe("R$ 740");
  expect(brl(12345)).toBe("R$ 12.345");
  expect(dataCurta("2027-05-06")).toBe("06/05");
  expect(intervalo("2027-05-06", "2027-05-10")).toBe("06 → 10/05");
  expect(intervalo("2027-02-27", "2027-03-06")).toBe("27/02 → 06/03");
  expect(hora("04:35")).toBe("04h35");
});

test("tempo relativo", async () => {
  const { atualizado, deQuando } = await import("./format");
  const now = new Date(2026, 11, 14, 15, 30);
  expect(atualizado("2026-12-14T15:29:40", now)).toBe("atualizado agora");
  expect(atualizado("2026-12-14T15:18:00", now)).toBe("atualizado há 12 min");
  expect(atualizado("2026-12-14T12:10:00", now)).toBe("atualizado há 3h");
  expect(atualizado("2026-12-12T12:10:00", now)).toBe("atualizado em 12/12");
  expect(deQuando("2026-12-14T14:10:00", now)).toBe("de hoje 14h10");
  expect(deQuando("2026-12-13T21:30:00", now)).toBe("de ontem 21h30");
  expect(deQuando("2026-12-10T08:05:00", now)).toBe("de 10/12 08h05");
});
