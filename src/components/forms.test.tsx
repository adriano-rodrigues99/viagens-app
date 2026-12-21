// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("../lib/api", () => ({
  refresh: vi.fn(() => Promise.resolve()),
  createMonitor: vi.fn(() => Promise.resolve(99)),
  updateMonitor: vi.fn(() => Promise.resolve()),
  createTrip: vi.fn(() => Promise.resolve(5)),
  listSidebar: vi.fn(() => Promise.resolve({ summary_count: 0, trips: [], standalone: [] })),
  getTrip: vi.fn(),
  getMonitor: vi.fn(),
  listStandalone: vi.fn(() => Promise.resolve([])),
  getSettings: vi.fn(() => Promise.resolve({ interval_hours: 2, summary_hour: 9, last_round_at: null, home_airport: "FLN" })),
  onCheckStarted: vi.fn(() => Promise.resolve(() => {})),
  onCheckFinished: vi.fn(() => Promise.resolve(() => {})),
  onRoundFinished: vi.fn(() => Promise.resolve(() => {})),
  onOpenMonitor: vi.fn(() => Promise.resolve(() => {})),
  getSummary: vi.fn(() => new Promise(() => {})),
}));

import * as api from "../lib/api";
import NewMonitorDialog, { parseLimit } from "./NewMonitorDialog";
import TripDialog from "./TripDialog";
import App from "../App";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const trips = [{ id: 1, name: "ESL Rio 2027", count: 0, trend: "none" as const }];
const dialog = (p: Partial<Parameters<typeof NewMonitorDialog>[0]> = {}) =>
  render(<NewMonitorDialog trips={trips} onClose={() => {}} onSaved={() => {}} {...p} />);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Salvar e buscar" })); });

describe("NewMonitorDialog", () => {
  it("'rio' no destino lista RIO, GIG, SDU, RBR e Enter escolhe RIO", () => {
    dialog();
    type("Para", "rio");
    const codes = within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.getAttribute("data-code"));
    expect(codes.slice(0, 4)).toEqual(["RIO", "GIG", "SDU", "RBR"]);
    fireEvent.keyDown(screen.getByLabelText("Para"), { key: "Enter" });
    expect(screen.getByLabelText("Para")).toHaveValue("Rio de Janeiro · RIO");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("sem destino: 'Escolha o destino' e não cria", async () => {
    dialog();
    await save();
    expect(screen.getByText("Escolha o destino")).toBeInTheDocument();
    expect(api.createMonitor).not.toHaveBeenCalled();
  });

  it("volta antes da ida: avisa e não cria", async () => {
    dialog({ initial: { to: "RIO" } });
    type("Ida", "2027-05-10");
    type("Volta", "2027-05-06");
    await save();
    expect(screen.getByText("A volta tem que ser depois da ida")).toBeInTheDocument();
    expect(api.createMonitor).not.toHaveBeenCalled();
  });

  it("salva passagem com datas fixas na viagem escolhida", async () => {
    const onSaved = vi.fn();
    dialog({ initial: { from: "FLN", to: "RIO", tripId: 1 }, onSaved });
    type("Ida", "2027-05-06");
    type("Volta", "2027-05-10");
    type("Me avisa abaixo de (por pessoa)", "R$ 680");
    await save();
    expect(api.createMonitor).toHaveBeenCalledWith({
      kind: "flight", trip_id: 1, title: "FLN → RIO", limit_pp: 680,
      params: { origin: "FLN", destination: "RIO", adults: 1, depart: "2027-05-06", return: "2027-05-10", flex_days: 0 },
    });
    expect(onSaved).toHaveBeenCalledWith(1);
  });

  it("período manda window e durations (padrão 6, 7, 8)", async () => {
    dialog({ initial: { from: "FLN", to: "BOG" } });
    fireEvent.click(screen.getByRole("button", { name: "Período" }));
    type("Período de", "2027-03-01");
    type("Até", "2027-05-31");
    await save();
    expect(api.createMonitor).toHaveBeenCalledWith(expect.objectContaining({
      trip_id: null,
      params: { origin: "FLN", destination: "BOG", adults: 1, window: { from: "2027-03-01", to: "2027-05-31" }, durations: [6, 7, 8] },
    }));
  });

  it("cruzeiro: título 'Cruzeiros <mês>'", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 14), toFake: ["Date"] }); // a lista de meses começa no mês atual
    dialog({ initial: { kind: "cruise" } });
    type("Mês", "2027-02");
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Santos" }));
    await save();
    expect(api.createMonitor).toHaveBeenCalledWith({
      kind: "cruise", trip_id: null, title: "Cruzeiros fevereiro", limit_pp: null,
      params: { lines: ["msc", "costa"], ports: ["SSZ"], month: "2027-02", guests: 2 },
    });
  });

  it("limite: só a parte inteira, ponto de milhar some", () => {
    expect(parseLimit("1.700")).toBe(1700);
    expect(parseLimit("1.700,00")).toBe(1700);
    expect(parseLimit("680,50")).toBe(680);
    expect(parseLimit("R$ 680")).toBe(680);
    expect(parseLimit("")).toBeNull();
  });

  it("cruzeiro: escolhe portos da lista, sem travar a Costa em Itajaí", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 14), toFake: ["Date"] });
    dialog({ initial: { kind: "cruise" } });
    type("Mês", "2027-02");
    vi.useRealTimers();
    const porto = (name: string) => screen.getByRole("button", { name });
    expect(["Itajaí", "Balneário Camboriú", "São Francisco do Sul", "Paranaguá", "Santos", "Rio de Janeiro"]
      .map((n) => porto(n).getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "false", "false", "false"]);
    await save();
    expect(await screen.findByText("Escolha pelo menos um porto")).toBeInTheDocument();
    expect(api.createMonitor).not.toHaveBeenCalled();
    fireEvent.click(porto("Itajaí"));
    fireEvent.click(porto("Santos"));
    await save();
    expect(api.createMonitor).toHaveBeenCalledWith(expect.objectContaining({
      params: { lines: ["msc", "costa"], ports: ["ITJ", "SSZ"], month: "2027-02", guests: 2 },
    }));
  });

  it("editar: preenche do monitor, trava o tipo e salva com updateMonitor", async () => {
    const onSaved = vi.fn();
    const monitor = { id: 3, trip_id: 1, kind: "flight" as const, title: "FLN → GIG", limit_pp: 700, paused: false,
      params: { origin: "FLN", destination: "GIG", adults: 2, depart: "2027-05-06", return: "2027-05-10", flex_days: 1 } };
    dialog({ monitor, onSaved });
    expect(screen.getByRole("heading", { name: "Editar monitor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cruzeiro" })).toBeDisabled();
    expect(screen.getByLabelText("Para")).toHaveValue("Rio De Janeiro · GIG");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Salvar" })); });
    expect(api.updateMonitor).toHaveBeenCalledWith({ ...monitor });
    expect(api.createMonitor).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(1);
  });

  it("Esc fecha", () => {
    const onClose = vi.fn();
    dialog({ onClose });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("TripDialog", () => {
  it("sem nome avisa; com nome cria", async () => {
    const onSaved = vi.fn();
    render(<TripDialog onClose={() => {}} onSaved={onSaved} />);
    const create = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar viagem" })); });
    await create();
    expect(screen.getByText("Dê um nome pra viagem")).toBeInTheDocument();
    expect(api.createTrip).not.toHaveBeenCalled();
    type("Nome", "Chile");
    await create();
    expect(api.createTrip).toHaveBeenCalledWith({ name: "Chile", starts_on: null, ends_on: null, limit_total: null, note: null });
    expect(onSaved).toHaveBeenCalledWith(5);
  });
});

describe("⌘K", () => {
  it("'floripa rio': primeiro item Monitorar FLN → RIO e Enter abre o formulário preenchido", async () => {
    render(<App />);
    await screen.findByText("Pra onde você quer ir?");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByRole("combobox", { name: "Buscar" });
    fireEvent.change(input, { target: { value: "floripa rio" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Monitorar FLN → RIO");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("heading", { name: "Novo monitor" })).toBeInTheDocument();
    expect(screen.getByLabelText("De")).toHaveValue("Florianópolis · FLN");
    expect(screen.getByLabelText("Para")).toHaveValue("Rio de Janeiro · RIO");
  });

  it("'cruzeiro' cria monitor de cruzeiro sem virar busca de lugar", async () => {
    render(<App />);
    await screen.findByText("Pra onde você quer ir?");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByRole("combobox", { name: "Buscar" });
    fireEvent.change(input, { target: { value: "cruzeiros em fevereiro" } });
    const opts = screen.getAllByRole("option");
    expect(opts[0]).toHaveTextContent("Monitorar cruzeiro");
    expect(opts.some((o) => /Monitorar FLN/.test(o.textContent ?? ""))).toBe(false); // não vira busca de lugar
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("heading", { name: "Novo monitor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cruzeiro" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Ações: Novo monitor de hospedagem abre o formulário de hospedagem", async () => {
    render(<App />);
    await screen.findByText("Pra onde você quer ir?");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.click(screen.getByRole("option", { name: "Novo monitor de hospedagem" }));
    expect(screen.getByRole("button", { name: "Hospedagem" })).toHaveAttribute("aria-pressed", "true");
  });

  it("sem origem nos Ajustes: 'rio' vira 'voo para RIO' e o De fica vazio", async () => {
    vi.mocked(api.getSettings).mockResolvedValueOnce({ interval_hours: 2, summary_hour: 9, last_round_at: null, open_at_login: true });
    render(<App />);
    await screen.findByText("Pra onde você quer ir?");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByRole("combobox", { name: "Buscar" });
    fireEvent.change(input, { target: { value: "rio" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Monitorar voo para RIO");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByLabelText("De")).toHaveValue("");
    expect(screen.getByLabelText("Para")).toHaveValue("Rio de Janeiro · RIO");
  });

  it("Ações: Atualizar tudo chama refresh de todos; Esc fecha", async () => {
    render(<App />);
    await screen.findByText("Pra onde você quer ir?");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.click(screen.getByRole("option", { name: /Atualizar tudo/ }));
    expect(api.refresh).toHaveBeenCalledWith();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Buscar" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("'Criar primeiro monitor' abre o formulário; ⌘⇧N abre Nova viagem", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar primeiro monitor" }));
    expect(screen.getByRole("heading", { name: "Novo monitor" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.keyDown(window, { key: "N", metaKey: true, shiftKey: true });
    expect(screen.getByRole("heading", { name: "Nova viagem" })).toBeInTheDocument();
  });

  it("⌘⇧N com o ⌘K aberto abre Nova viagem", async () => {
    render(<App />);
    await screen.findByText("Pra onde você quer ir?");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.keyDown(window, { key: "N", metaKey: true, shiftKey: true });
    expect(screen.getByRole("heading", { name: "Nova viagem" })).toBeInTheDocument();
  });

  it("depois de criar fecha e abre a viagem escolhida", async () => {
    const trip = (id: number, name: string) => ({ id, name, count: 1, trend: "none" as const });
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [trip(1, "Argentina"), trip(2, "Chile")], standalone: [] });
    vi.mocked(api.getTrip).mockImplementation((id) => Promise.resolve({
      trip: { id, name: id === 1 ? "Argentina" : "Chile", starts_on: null, ends_on: null, note: null, created_at: "", archived_at: null },
      monitors: [],
    }));
    render(<App />);
    await screen.findByRole("heading", { name: "Argentina" });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByRole("combobox", { name: "Buscar" });
    fireEvent.change(input, { target: { value: "rio" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByLabelText("Dentro da viagem")).toHaveValue("1"); // a viagem aberta vem escolhida
    type("Ida", "2027-05-06");
    type("Volta", "2027-05-10");
    type("Dentro da viagem", "2");
    await save();
    expect(api.createMonitor).toHaveBeenCalledWith(expect.objectContaining({ trip_id: 2, title: "FLN → RIO" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Chile" })).toBeInTheDocument();
  });
});
