// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { OfferRow } from "../lib/api";
import CruiseRoute from "./CruiseRoute";

const offer = (ports: unknown): OfferRow => ({
  option_key: "costa|Costa Diadema|A partir de|2027-02-20", price_pp: 4900, price_total: 9800, summary: "", link: null, sold_out: false,
  details: { ship: "Costa Diadema", embark: "2027-02-20", nights: 7, ports },
});
const N = "Navegação";
afterEach(cleanup);
const d = (...n: string[]) => n.map((name, i) => ({ name, day: i + 1 }));

test("resumo, mapa numerado e dia a dia com datas", () => {
  const { container } = render(<CruiseRoute o={offer(d("Itajaí", "Santos", N, N, "Buenos Aires", "Montevidéu", N, "Itajaí"))} ship="Costa Diadema" />);
  expect(screen.getByText("Costa Diadema · 20/02 · 7 noites")).toBeInTheDocument();
  expect(screen.getByText("Itajaí → Santos → Buenos Aires → Montevidéu → Itajaí")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Mapa do roteiro/ })).toBeInTheDocument();
  expect(container.querySelectorAll(".route-pin")).toHaveLength(4);
  expect(container.querySelectorAll(".route-leg")).toHaveLength(4);
  expect(screen.getByText("Dia 1 · 20/02")).toBeInTheDocument();
  expect(screen.getByText("Dia 8 · 27/02")).toBeInTheDocument();
  expect(screen.getAllByText(N)).toHaveLength(3);
  expect(screen.getByText("· embarque")).toBeInTheDocument();
  expect(screen.getByText("· desembarque")).toBeInTheDocument();
});

test("sem roteiro", () => {
  render(<CruiseRoute o={offer(undefined)} ship="Costa Diadema" />);
  expect(screen.getByText("Roteiro indisponível para esta saída.")).toBeInTheDocument();
});

test("porto fora da tabela fica na lista e some do mapa", () => {
  const { container } = render(<CruiseRoute o={offer(d("Itajaí", "Porto Inventado", "Itajaí"))} ship="Costa Diadema" />);
  expect(screen.getByText("Porto Inventado")).toBeInTheDocument();
  expect(container.querySelectorAll(".route-pin")).toHaveLength(1);
  expect(container.querySelectorAll(".route-leg")).toHaveLength(0);
});

test("bate e volta de um porto só", () => {
  const { container } = render(<CruiseRoute o={offer(d("Itajaí", N, "Itajaí"))} ship="Costa Diadema" />);
  expect(screen.getByText("Sai e volta para Itajaí, sem outras paradas")).toBeInTheDocument();
  expect(container.querySelectorAll(".route-pin")).toHaveLength(1);
});
