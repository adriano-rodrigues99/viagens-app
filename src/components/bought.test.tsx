// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Bought, MonitorDetail, OfferRow } from "../lib/api";

vi.mock("../lib/api", () => ({ setBought: vi.fn(() => Promise.resolve()), refresh: vi.fn(() => Promise.resolve()) }));
import * as api from "../lib/api";
import BoughtDialog from "./BoughtDialog";
import MonitorRow from "./MonitorRow";
import TripTotal from "./TripTotal";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const key = (n: string) => `hotel|${n}|2027-05-07|3`;
const offer = (name: string, pp: number, note: string | null = null): OfferRow => ({ option_key: key(name), price_pp: pp, price_total: pp * 3, summary: name,
  link: null, sold_out: false, details: { name, nights: 3, rooms: [{ provider: "Booking.com", price_night: pp, note }] } });
const detail = (kind: "flight" | "hotel", options_today: OfferRow[], bought: Bought | null = null): MonitorDetail => ({
  monitor: { id: 9, trip_id: 1, kind, title: "Barra", params: { adults: 1 }, limit_pp: null, paused: false, bought },
  price: 100, last_change: null, daily: [], options_today, changes: [], checks_count: 1, since: null, status: "ok" });
const show = (d: MonitorDetail) => render(<BoughtDialog detail={d} onClose={() => {}} onSaved={() => {}} />);
const save = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

describe("Marcar como comprado", () => {
  it("passagem: pede o valor e salva", async () => {
    show(detail("flight", []));
    await save("Marcar como comprado");
    expect(screen.getByText("Escreva quanto você pagou.")).toBeInTheDocument();
    expect(api.setBought).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Quanto você pagou no total"), { target: { value: "R$ 1.260,50" } });
    await save("Marcar como comprado");
    expect(api.setBought).toHaveBeenCalledWith(9, { paid_total: 1260, option_key: null });
  });

  it("hotel com cancelamento grátis já vem de olho; sem cancelamento ou fora da lista, não", async () => {
    show(detail("hotel", [offer("Fixo", 100), offer("Livre", 120, "Cancelamento gratuito até 1 de mai.")]));
    const hotel = screen.getByLabelText("Qual hotel você reservou"), watch = screen.getByRole("checkbox");
    expect(watch).toBeDisabled();
    fireEvent.change(hotel, { target: { value: key("Fixo") } });
    expect(watch).not.toBeChecked();
    fireEvent.change(hotel, { target: { value: key("Livre") } });
    expect(watch).toBeChecked();
    await save("Marcar como comprado");
    expect(api.setBought).toHaveBeenCalledWith(9, { paid_total: 360, option_key: key("Livre") });
  });

  it("editar mantém a reserva mesmo se o hotel sumiu da busca", async () => {
    show(detail("hotel", [offer("Outro", 100)], { at: "2026-12-15T10:00:00", paid_total: 500, option_key: key("Sumiu") }));
    expect(screen.getByLabelText("Qual hotel você reservou")).toHaveDisplayValue("Sumiu");
    await save("Salvar");
    expect(api.setBought).toHaveBeenCalledWith(9, { paid_total: 500, option_key: key("Sumiu") });
  });

  it("linha comprada mostra o valor pago", () => {
    render(<MonitorRow row={{ id: 1, kind: "flight", title: "FLN → RIO", subtitle: "07 → 10/05", price_pp: null, badge: null, status: "ok", error: null,
      last_ok_at: null, paused: false, bought: { at: "2026-12-15T10:00:00", paid_total: 660, option_key: null } }} />);
    expect(screen.getByText("comprado")).toBeInTheDocument();
    expect(screen.getByText("R$ 660")).toBeInTheDocument();
    expect(screen.getByText("pago no total")).toBeInTheDocument();
  });
});

describe("Total da viagem", () => {
  const p = (kind: "flight" | "hotel", price: number, bought = false) => ({ kind, title: kind, price, bought });
  it("a partir de, incompleto e tudo pago", () => {
    const { rerender } = render(<TripTotal t={{ total: 1200, parts: [p("flight", 660, true), p("hotel", 540)], missing: [] }} limit={1200} />);
    expect(screen.getByText("a partir de")).toBeInTheDocument();
    expect(screen.getByText("abaixo de R$ 1.200")).toBeInTheDocument();
    rerender(<TripTotal t={{ total: 660, parts: [p("flight", 660)], missing: ["hotel"] }} limit={1200} />);
    expect(screen.getByText("Falta o preço da hospedagem.")).toBeInTheDocument();
    expect(screen.getByText("aviso em R$ 1.200")).toBeInTheDocument(); // incompleto não conta como abaixo
    rerender(<TripTotal t={{ total: 1200, parts: [p("flight", 660, true), p("hotel", 540, true)], missing: [] }} limit={1200} />);
    expect(screen.getByText("tudo pago")).toBeInTheDocument();
  });
});
