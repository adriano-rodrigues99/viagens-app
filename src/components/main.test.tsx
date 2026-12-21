// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MonitorRowData } from "../lib/api";

const on = vi.hoisted(() => ({} as Record<string, (e?: unknown) => void>));
const listen = (name: string) => (cb: (e?: unknown) => void) => { on[name] = cb; return Promise.resolve(() => {}); };
vi.mock("../lib/api", () => ({
  refresh: vi.fn(() => Promise.resolve()),
  listSidebar: vi.fn(() => Promise.resolve({ summary_count: 0, trips: [], standalone: [] })),
  getTrip: vi.fn(),
  getMonitor: vi.fn(),
  listStandalone: vi.fn(() => Promise.resolve([])),
  getSettings: vi.fn(() => Promise.resolve({ interval_hours: 2, summary_hour: 9, last_round_at: null })),
  onCheckStarted: vi.fn((cb) => listen("started")(cb)),
  onCheckFinished: vi.fn((cb) => listen("finished")(cb)),
  onRoundFinished: vi.fn((cb) => listen("round")(cb)),
  onOpenMonitor: vi.fn((cb) => listen("open")(cb)),
  getSummary: vi.fn(),
}));

import * as api from "../lib/api";
import MonitorRow from "./MonitorRow";
import TripView from "./TripView";
import App from "../App";
import { proximaChecagem } from "../lib/format";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

const row = (p: Partial<MonitorRowData> = {}): MonitorRowData => ({
  id: 7, kind: "flight", title: "FLN → GIG", subtitle: "06 → 10/05 · Gol · direto", price_pp: 740,
  badge: null, status: "ok", error: null, last_ok_at: "2026-12-14T10:00:00", paused: false, ...p,
});

describe("MonitorRow", () => {
  it("selo de queda mostra texto e seta", () => {
    render(<MonitorRow row={row({ badge: { kind: "down", text: "caiu R$ 40" } })} />);
    expect(screen.getByText("caiu R$ 40")).toBeInTheDocument();
    expect(screen.getByTestId("badge-arrow-down")).toBeInTheDocument();
  });

  it("carregando mantém a classe de altura fixa e aria-busy", () => {
    const { container } = render(<MonitorRow row={row({ status: "loading" })} />);
    const el = container.firstElementChild!;
    expect(el).toHaveClass("monitor-row");
    expect(el).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("R$ 740")).toBeInTheDocument();
  });

  it("erro mostra a mensagem e 'Tentar agora' chama refresh", () => {
    render(<MonitorRow row={row({ status: "error", error: "O buscador falhou" })} />);
    expect(screen.getByText("O buscador falhou")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar agora" }));
    expect(api.refresh).toHaveBeenCalledWith([7]);
  });

  it("mensagem de erro é anunciada", () => {
    render(<MonitorRow row={row({ status: "error", error: "O buscador falhou" })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("O buscador falhou");
  });
});

describe("TripView", () => {
  it("'Atualizar agora' desabilita com linha carregando", () => {
    render(<TripView trip={null} rows={[row(), row({ id: 8, status: "loading" })]} onOpen={() => {}} />);
    expect(screen.getByRole("button", { name: "Atualizar agora" })).toBeDisabled();
  });

  it("'Atualizar agora' desabilita enquanto o refresh não volta", async () => {
    let done!: () => void;
    vi.mocked(api.refresh).mockReturnValueOnce(new Promise<void>((r) => { done = r; }));
    render(<TripView trip={null} rows={[row()]} onOpen={() => {}} />);
    const btn = screen.getByRole("button", { name: "Atualizar agora" });
    fireEvent.click(btn);
    expect(btn).toBeDisabled();
    await act(async () => done());
    expect(btn).toBeEnabled();
  });
});

describe("próxima checagem", () => {
  it("soma o intervalo à última rodada", () => {
    const now = new Date(2026, 11, 14, 16, 0);
    expect(proximaChecagem(new Date(2026, 11, 14, 15, 30).toISOString(), 2, now)).toBe("Próxima checagem às 17h30");
    expect(proximaChecagem(null, 2, now)).toBeNull();
    expect(proximaChecagem(new Date(2026, 11, 14, 10, 0).toISOString(), 2, now)).toBeNull();
  });
});

describe("App", () => {
  it("sidebar vazia mostra o estado de primeira vez", async () => {
    render(<App />);
    expect(await screen.findByText("Pra onde você quer ir?")).toBeInTheDocument();
  });

  it("5 eventos seguidos geram uma recarga só", async () => {
    render(<App />);
    await wait(10);
    vi.mocked(api.listSidebar).mockClear();
    for (let i = 0; i < 5; i++) { act(() => on.finished({ monitor_id: 1, status: "ok" })); await wait(20); }
    await wait(300);
    expect(api.listSidebar).toHaveBeenCalledTimes(1);
  });

  it("check-started marca a linha carregando sem recarregar", async () => {
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [{ id: 1, name: "Argentina", count: 1, trend: "none" }], standalone: [] });
    vi.mocked(api.getTrip).mockResolvedValue({
      trip: { id: 1, name: "Argentina", starts_on: null, ends_on: null, note: null, created_at: "", archived_at: null },
      monitors: [row()],
    });
    const { container } = render(<App />);
    await screen.findByText("FLN → GIG");
    vi.mocked(api.listSidebar).mockClear();
    act(() => on.started({ monitor_id: 7 }));
    expect(container.querySelector(".monitor-row")).toHaveAttribute("aria-busy", "true");
    await wait(300);
    expect(api.listSidebar).not.toHaveBeenCalled();
  });

  it("volta para a primeira viagem se a escolhida sumiu", async () => {
    const trip = (id: number, name: string) => ({ id, name, count: 1, trend: "none" as const });
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [trip(1, "Argentina"), trip(2, "Chile")], standalone: [] });
    vi.mocked(api.getTrip).mockImplementation((id) => Promise.resolve({
      trip: { id, name: id === 1 ? "Argentina" : "Chile", starts_on: null, ends_on: null, note: null, created_at: "", archived_at: null },
      monitors: [row()],
    }));
    render(<App />);
    await screen.findByRole("heading", { name: "Argentina" });
    fireEvent.click(screen.getByRole("button", { name: /Chile/ }));
    await screen.findByRole("heading", { name: "Chile" });
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [trip(1, "Argentina")], standalone: [] });
    act(() => on.round());
    expect(await screen.findByRole("heading", { name: "Argentina" })).toBeInTheDocument();
  });

  it("monitor avulso aberto sem origem: voltar diz Avulsos e vai para os avulsos", async () => {
    window.history.pushState({}, "", "/?monitor=20");
    vi.mocked(api.listSidebar).mockResolvedValue({
      summary_count: 0, trips: [{ id: 1, name: "Argentina", count: 1, trend: "none" }],
      standalone: [{ id: 20, kind: "cruise", title: "Cruzeiros", count: 1, trend: "none" }],
    });
    vi.mocked(api.listStandalone).mockResolvedValue([row({ id: 20, title: "Cruzeiros fev" })]);
    vi.mocked(api.getMonitor).mockResolvedValue({
      monitor: { id: 20, trip_id: null, kind: "cruise", title: "Cruzeiros", params: {}, limit_pp: null, paused: false },
      price: null, last_change: null, daily: [], options_today: [], changes: [], checks_count: 0, since: null,
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Avulsos" }));
    expect(await screen.findByText("Cruzeiros fev")).toBeInTheDocument();
    window.history.pushState({}, "", "/");
  });

  it("'Resumo 24h' mostra o resumo e o painel da barra de menu abre o monitor", async () => {
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [{ id: 1, name: "Argentina", count: 1, trend: "none" }], standalone: [] });
    vi.mocked(api.getSummary).mockResolvedValue({ down: 0, up: 0, equal: 1, changes: [], source_alerts: [] });
    vi.mocked(api.getMonitor).mockResolvedValue({
      monitor: { id: 9, trip_id: 1, kind: "flight", title: "FLN → EZE", params: {}, limit_pp: null, paused: false },
      price: null, last_change: null, daily: [], options_today: [], changes: [], checks_count: 0, since: null,
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Resumo 24h/ }));
    expect(await screen.findByText("1 igual")).toBeInTheDocument();
    act(() => on.open(9));
    expect(await screen.findByText("FLN → EZE")).toBeInTheDocument();
  });
});
