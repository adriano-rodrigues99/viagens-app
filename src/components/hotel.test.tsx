// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Monitor, MonitorDetail as Detail, OfferRow } from "../lib/api";

vi.mock("../lib/api", () => ({
  refresh: vi.fn(() => Promise.resolve()),
  createMonitor: vi.fn(() => Promise.resolve(99)),
  updateMonitor: vi.fn(() => Promise.resolve()),
}));

import * as api from "../lib/api";
import { hotelQuery } from "./CommandPalette";
import { hotelInitial, validateHotel } from "./HotelFields";
import MonitorDetail from "./MonitorDetail";
import MonitorRow from "./MonitorRow";
import NewMonitorDialog from "./NewMonitorDialog";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("validação da hospedagem", () => {
  const h = (p: Partial<ReturnType<typeof hotelInitial>>) => ({ ...hotelInitial({}, "Palermo"), checkin: "2027-04-21", checkout: "2027-04-28", ...p });
  it("datas fixas ok; saída antes da entrada; sem lugar", () => {
    expect(validateHotel(h({}))).toEqual({});
    expect(validateHotel(h({ checkout: "2027-04-20" })).checkout).toBe("A saída precisa ser depois da entrada.");
    expect(validateHotel(h({ place: "  " })).place).toBe("Escreva a cidade ou o bairro.");
  });
  it("criança sem idade diz qual", () => {
    expect(validateHotel(h({ ages: [7, null] })).ages).toBe("Falta a idade da criança 2. O preço do quarto muda com a idade.");
    expect(validateHotel(h({ ages: [7, 0] })).ages).toBeUndefined();
  });
  it("período: noites precisam caber", () => {
    expect(validateHotel(h({ period: true, from: "2027-04-01", to: "2027-04-05", nights: 7 })).to).toBe("As 7 noites precisam caber dentro do período.");
    expect(validateHotel(h({ period: true, from: "2027-04-01", to: "2027-04-30", nights: 7 }))).toEqual({});
  });
});

describe("⌘K entende hospedagem", () => {
  it("hotel buenos aires", () => {
    expect(hotelQuery("hotel buenos aires")).toBe("Buenos Aires");
    expect(hotelQuery("hospedagem em palermo, buenos aires")).toBe("Palermo, Buenos Aires");
    expect(hotelQuery("hotéis rio de janeiro")).toBe("Rio de Janeiro");
    expect(hotelQuery("floripa rio")).toBeNull();
  });
});

describe("Novo monitor · Hospedagem", () => {
  const trips = [{ id: 2, name: "Argentina", count: 0, trend: "none" as const }];
  const save = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Salvar e buscar" })); });
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("criança sem idade bloqueia; com idade salva os parâmetros", async () => {
    render(<NewMonitorDialog trips={trips} initial={{ kind: "hotel", place: "Palermo, Buenos Aires", tripId: 2 }} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByRole("button", { name: "Hospedagem" })).toHaveAttribute("aria-pressed", "true");
    type("Entrada", "2027-04-21");
    type("Saída", "2027-04-28");
    expect(screen.getByText("7 noites")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mais crianças" }));
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("Falta a idade da criança 1.");
    expect(screen.getByLabelText("Idade da criança 1")).toHaveAttribute("aria-invalid", "true");
    expect(api.createMonitor).not.toHaveBeenCalled();
    type("Idade da criança 1", "7");
    type("Me avisa abaixo de (por noite)", "R$ 450");
    type("Perto de (opcional)", " Estádio Monumental ");
    type("Nota mínima", "4");
    fireEvent.click(screen.getByRole("button", { name: "Apartamento" }));
    await save();
    expect(api.createMonitor).toHaveBeenCalledWith({
      kind: "hotel", trip_id: 2, limit_pp: 450, title: "Palermo, Buenos Aires",
      params: { place: "Palermo, Buenos Aires", near: "Estádio Monumental", checkin: "2027-04-21", checkout: "2027-04-28", adults: 2, children_ages: [7],
        min_rating: 4, types: ["apartamento"] },
    });
  });

  it("sem campo de quartos; entrada no passado não salva", async () => {
    render(<NewMonitorDialog trips={trips} initial={{ kind: "hotel", place: "Palermo" }} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.queryByLabelText("Quartos")).not.toBeInTheDocument();
    type("Entrada", "2020-01-01");
    type("Saída", "2020-01-05");
    await save();
    expect(screen.getByText("A entrada precisa ser depois de hoje.")).toBeInTheDocument();
    expect(api.createMonitor).not.toHaveBeenCalled();
  });
});

const hotelMon: Monitor = { id: 30, trip_id: 2, kind: "hotel", title: "Palermo, Buenos Aires", limit_pp: 450, paused: false,
  params: { place: "Palermo, Buenos Aires", checkin: "2027-04-21", checkout: "2027-04-28", adults: 2, children_ages: [], min_rating: 4.5, types: ["hotel"] } };
const hotel = (name: string, rooms: { provider: string; price_night: number }[], pp?: number | null): OfferRow => {
  const p = pp !== undefined ? pp : rooms.length ? Math.min(...rooms.map((r) => r.price_night)) : null;
  return { option_key: `hotel|${name}|2027-04-21|7`, price_pp: p, price_total: p && p * 7, summary: name, link: "https://g", sold_out: p === null,
    details: { name, rating: 4.3, rooms, nights: 7, checkin: "2027-04-21", checkout: "2027-04-28" } };
};
const detail = (opts: OfferRow[]): Detail => ({ monitor: hotelMon, price: opts.length ? Math.min(...opts.filter((o) => o.price_pp !== null).map((o) => o.price_pp!)) : null, last_change: null, daily: [], options_today: opts,
  changes: [], checks_count: 3, since: null, status: "ok" });

describe("Monitor de hospedagem aberto", () => {
  const show = (opts: OfferRow[]) => render(<MonitorDetail detail={detail(opts)} backLabel="Argentina" onBack={() => {}} onEdit={() => {}} />);

  it("hotéis recolhidos com faixa; abrir mostra os sites com total", () => {
    show([hotel("Magnolia", [{ provider: "Booking.com", price_night: 455 }, { provider: "Expedia", price_night: 690 }]),
      hotel("Clásico", [{ provider: "Hoteis.com", price_night: 412 }]), hotel("Legado Mítico", [])]);
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label")).filter((n) => n !== "Ordenar")).toEqual(["Clásico", "Magnolia", "Legado Mítico"]);
    expect(document.querySelector(".detail-price-value")).toHaveTextContent("R$ 412/noite");
    expect(screen.getByText("R$ 2.884 no total")).toBeInTheDocument();
    const magnolia = screen.getByRole("group", { name: "Magnolia" });
    expect(within(magnolia).getByText("entre R$ 455 e R$ 690")).toBeInTheDocument();
    fireEvent.click(within(magnolia).getByRole("button"));
    expect(within(magnolia).getByText("Expedia")).toBeInTheDocument();
    expect(within(magnolia).getByText("R$ 4.830")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Legado Mítico" })).getByText("sem quarto nessas datas")).toBeInTheDocument();
    expect(screen.getByText("Aviso abaixo de R$ 450 por noite")).toBeInTheDocument();
  });

  it("muitos: 6 primeiros + mostrar os outros", () => {
    show(Array.from({ length: 9 }, (_, i) => hotel(`H${i}`, [{ provider: "x", price_night: 400 + i * 10 }])));
    expect(document.querySelectorAll(".hotel")).toHaveLength(6);
    expect(screen.getByText("de R$ 460 a R$ 480 /noite")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar os outros 3 hotéis" }));
    expect(document.querySelectorAll(".hotel")).toHaveLength(9);
  });

  it("filtros: site, tipo, preço, cancelamento e ordem", () => {
    const of = (o: OfferRow, d: object) => ({ ...o, details: { ...o.details, ...d } });
    show([
      of(hotel("Caro", [{ provider: "Agoda", price_night: 300 }, { provider: "Booking.com", price_night: 320, note: "Cancelamento gratuito até 19 de abr." } as never]), { rating: 4.8 }),
      of(hotel("Pousada Sol", [{ provider: "Booking.com", price_night: 200 }], 180), { type: "pousada", rating: 4.0 }),
      hotel("Sem quarto", []),
    ]);
    const names = () => screen.queryAllByRole("group").map((g) => g.getAttribute("aria-label")).filter((n) => n !== "Tipo" && n !== "Ordenar");
    const site = screen.getByLabelText("Site"), max = screen.getByLabelText("Preço máximo por noite");
    expect(names()).toEqual(["Pousada Sol", "Caro", "Sem quarto"]);
    fireEvent.click(screen.getByRole("button", { name: "Melhor nota" }));
    expect(names()).toEqual(["Caro", "Sem quarto", "Pousada Sol"]);
    fireEvent.change(site, { target: { value: "Booking.com" } });
    expect(names()).toEqual(["Caro", "Pousada Sol"]);
    expect(within(screen.getByRole("group", { name: "Caro" })).getByText("R$ 320")).toBeInTheDocument(); // faixa só do site
    fireEvent.change(site, { target: { value: "" } });
    fireEvent.change(max, { target: { value: "190" } });
    expect(names()).toEqual(["Pousada Sol"]); // o preço do Google Hotels conta
    fireEvent.change(max, { target: { value: "" } });
    fireEvent.click(screen.getByLabelText("Cancelamento grátis"));
    expect(names()).toEqual(["Caro"]);
    expect(screen.getByText("1 de 3 hotéis · por noite")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pousada" }));
    expect(screen.getByText("Nenhum hotel com esses filtros")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    expect(names()).toHaveLength(3);
  });

  it("ponto de referência: km na linha, ordem e filtro por distância", () => {
    const at = (name: string, pp: number, distance_km: number) => {
      const o = hotel(name, [{ provider: "x", price_night: pp }]);
      return { ...o, details: { ...o.details, distance_km } };
    };
    show([at("Longe", 200, 5.4), at("Perto", 300, 0.41)]);
    const names = () => [...document.querySelectorAll(".hotel")].map((g) => g.getAttribute("aria-label"));
    expect(screen.getByRole("group", { name: "Perto" })).toHaveTextContent("410 m");
    expect(screen.getByRole("group", { name: "Longe" })).toHaveTextContent("5,4 km");
    expect(names()).toEqual(["Longe", "Perto"]);
    fireEvent.click(screen.getByRole("button", { name: "Mais perto" }));
    expect(names()).toEqual(["Perto", "Longe"]);
    fireEvent.change(screen.getByLabelText("Distância"), { target: { value: "2" } });
    expect(names()).toEqual(["Perto"]);
  });

  it("sem ponto de referência não mostra distância", () => {
    show([hotel("A", [{ provider: "x", price_night: 1 }]), hotel("B", [{ provider: "x", price_night: 2 }])]);
    expect(screen.queryByLabelText("Distância")).toBeNull();
    expect(screen.queryByRole("button", { name: "Mais perto" })).toBeNull();
  });

  it("sem resultado diz o filtro que tirou tudo", () => {
    show([]);
    expect(screen.getByText("Nenhum hotel com essas condições")).toBeInTheDocument();
    expect(screen.getByText(/Nota 4,5\+ e só hotel deixaram tudo de fora\. Continua checando a cada 2 horas\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar filtros" })).toBeInTheDocument();
  });
});

describe("linha de hospedagem", () => {
  it("por noite e total em segundo plano", () => {
    render(<MonitorRow row={{ id: 30, kind: "hotel", title: "Palermo, Buenos Aires", subtitle: "21 → 28/04 · 7 noites", price_pp: 412, price_total: 2884,
      badge: null, status: "ok", error: null, last_ok_at: null, paused: false }} />);
    expect(screen.getByText("por noite")).toBeInTheDocument();
    expect(screen.getByText("R$ 2.884 no total")).toBeInTheDocument();
  });
});
