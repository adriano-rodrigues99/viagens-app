// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MonitorRowData, Trip } from "../lib/api";

vi.mock("../lib/api", () => ({
  refresh: vi.fn(() => Promise.resolve()),
  listSidebar: vi.fn(),
  getTrip: vi.fn(),
  getMonitor: vi.fn(),
  listStandalone: vi.fn(() => Promise.resolve([])),
  getSettings: vi.fn(() => Promise.resolve({ interval_hours: 2, summary_hour: 9, last_round_at: null })),
  onCheckStarted: vi.fn(() => Promise.resolve(() => {})),
  onCheckFinished: vi.fn(() => Promise.resolve(() => {})),
  onRoundFinished: vi.fn(() => Promise.resolve(() => {})),
  onOpenMonitor: vi.fn(() => Promise.resolve(() => {})),
  getSummary: vi.fn(() => new Promise(() => {})),
  updateTrip: vi.fn(() => Promise.resolve()),
  updateMonitor: vi.fn(() => Promise.resolve()),
  pauseMonitor: vi.fn(() => Promise.resolve()),
  archiveMonitor: vi.fn(() => Promise.resolve()),
  setTripCover: vi.fn(() => Promise.resolve()),
  setTripCoverPhoto: vi.fn(() => Promise.resolve("/x/capas/1-1.jpg")),
  pickImage: vi.fn(() => Promise.resolve(null)),
  photoSrc: vi.fn((p: string) => `asset://${p}`),
}));

import * as api from "../lib/api";
import App from "../App";
import TripCover, { defaultCover } from "./TripCover";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const trip = (id: number, name: string, cover: string | null = null): Trip =>
  ({ id, name, starts_on: null, ends_on: null, note: null, created_at: "", archived_at: null, cover });
const row = (p: Partial<MonitorRowData> = {}): MonitorRowData => ({
  id: 7, kind: "flight", title: "FLN → GIG", subtitle: "06 → 10/05 · Gol · direto", price_pp: 740,
  badge: null, status: "ok", error: null, last_ok_at: "2026-12-14T10:00:00", paused: false, ...p,
});

beforeEach(() => {
  vi.mocked(api.listSidebar).mockResolvedValue({
    summary_count: 0, standalone: [],
    trips: [{ id: 1, name: "Argentina", count: 2, trend: "none" }, { id: 2, name: "Chile", count: 0, trend: "none" }],
  });
  vi.mocked(api.getTrip).mockImplementation((id) => Promise.resolve({
    trip: trip(id, id === 1 ? "Argentina" : "Chile"),
    monitors: id === 1 ? [row(), row({ id: 8, title: "FLN → AEP", paused: true })] : [],
  }));
  vi.mocked(api.getMonitor).mockResolvedValue({
    monitor: { id: 7, trip_id: 1, kind: "flight", title: "FLN → GIG", params: { origin: "FLN" }, limit_pp: null, paused: false },
    price: 740, last_change: null, daily: [], options_today: [], changes: [], checks_count: 1, since: null, status: "ok",
  });
});

const openTrip = () => { render(<App />); return screen.findByRole("heading", { name: "Argentina" }); };
const tripMenu = () => fireEvent.click(screen.getByRole("button", { name: "Mais ações da viagem" }));

describe("capa", () => {
  it("capa pronta pelo nome é estável e está entre as 6", () => {
    expect(defaultCover("Argentina")).toBe(defaultCover("Argentina"));
    expect(["praia", "montanha", "cidade", "neve", "mar", "campo"]).toContain(defaultCover("Bolívia e Colômbia"));
  });

  it("foto que não abre cai na capa pronta", () => {
    const { container } = render(<TripCover trip={trip(1, "Rio", "file:/sumiu.jpg")} />);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("src", "asset:///sumiu.jpg");
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg.cover-art")).toBeInTheDocument();
  });

  it("'Trocar capa' abre o seletor; escolher uma capa pronta chama setTripCover", async () => {
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "Trocar capa" }));
    const dialog = screen.getByRole("dialog", { name: "Trocar capa" });
    const current = defaultCover("Argentina");
    expect(within(dialog).getAllByRole("button", { pressed: true })).toHaveLength(1);
    expect(within(dialog).queryByRole("button", { name: "Tirar foto" })).toBeNull();
    const other = current === "neve" ? "Montanha" : "Neve";
    fireEvent.click(within(dialog).getByRole("button", { name: other }));
    await waitFor(() => expect(api.setTripCover).toHaveBeenCalledWith(1, other.toLowerCase()));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Escolher foto… usa o seletor do Mac e copia a foto", async () => {
    vi.mocked(api.pickImage).mockResolvedValueOnce("/Users/a/praia.jpg");
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "Trocar capa" }));
    fireEvent.click(screen.getByRole("button", { name: "Escolher foto…" }));
    await waitFor(() => expect(api.setTripCoverPhoto).toHaveBeenCalledWith(1, "/Users/a/praia.jpg"));
  });
});

describe("menu da viagem", () => {
  it("⋯ abre o menu com as 3 ações; Esc fecha e setas andam", async () => {
    await openTrip();
    tripMenu();
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Editar viagem", "Trocar capa", "Apagar viagem"]);
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(items[2]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("clique fora fecha", async () => {
    await openTrip();
    tripMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("botão direito na viagem da barra lateral abre o mesmo menu", async () => {
    await openTrip();
    fireEvent.contextMenu(screen.getByRole("button", { name: /Chile/ }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem")).toHaveLength(3);
  });

  it("'Apagar viagem' confirma e só arquiva no Apagar", async () => {
    await openTrip();
    tripMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Apagar viagem" }));
    const dialog = screen.getByRole("dialog", { name: "Apagar Argentina?" });
    expect(within(dialog).getByText("Os 2 monitores dela param de buscar.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(api.updateTrip).not.toHaveBeenCalled();
    tripMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Apagar viagem" }));
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    await waitFor(() => expect(api.updateTrip).toHaveBeenCalledWith(expect.objectContaining({ id: 1, archived_at: expect.any(String) })));
  });

  it("Trocar capa… dentro de Editar viagem volta pro diálogo com o que foi digitado", async () => {
    await openTrip();
    tripMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Editar viagem" }));
    fireEvent.change(await screen.findByLabelText("Nome"), { target: { value: "Argentina 2027" } });
    fireEvent.change(screen.getByLabelText("Nota · opcional"), { target: { value: "2 pessoas" } });
    fireEvent.click(screen.getByRole("button", { name: "Trocar capa…" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Trocar capa" })).getByRole("button", { name: "Mar" }));
    expect(await screen.findByLabelText("Nome")).toHaveValue("Argentina 2027");
    expect(screen.getByLabelText("Nota · opcional")).toHaveValue("2 pessoas");
    expect(api.setTripCover).toHaveBeenCalledWith(1, "mar");
    fireEvent.click(screen.getByRole("button", { name: "Trocar capa…" }));
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(await screen.findByLabelText("Nome")).toHaveValue("Argentina 2027");
  });

  it("⋯ abre e fecha (aria-expanded); Esc devolve o foco ao ⋯", async () => {
    await openTrip();
    const btn = screen.getByRole("button", { name: "Mais ações da viagem" });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    fireEvent.mouseDown(btn);
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    fireEvent.mouseDown(btn);
    fireEvent.click(btn);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(btn);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(btn).toHaveFocus();
  });

  it("'Editar viagem' salva com updateTrip", async () => {
    await openTrip();
    tripMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Editar viagem" }));
    const name = await screen.findByLabelText("Nome");
    expect(name).toHaveValue("Argentina");
    fireEvent.change(name, { target: { value: "Argentina 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(api.updateTrip).toHaveBeenCalledWith(expect.objectContaining({ id: 1, name: "Argentina 2027", archived_at: null })));
  });
});

describe("menu do monitor", () => {
  const rowMenu = (title: string) => fireEvent.contextMenu(screen.getByRole("button", { name: title }));

  it("pausado: esmaecido com etiqueta, sem spinner; menu oferece Retomar", async () => {
    await openTrip();
    const paused = screen.getByRole("button", { name: "FLN → AEP" }).closest(".monitor-row")!;
    expect(paused).toHaveClass("monitor-row-paused");
    expect(within(paused as HTMLElement).getByText("pausado")).toBeInTheDocument();
    rowMenu("FLN → AEP");
    fireEvent.click(screen.getByRole("menuitem", { name: "Retomar buscas" }));
    await waitFor(() => expect(api.pauseMonitor).toHaveBeenCalledWith(8, false));
  });

  it("Pausar buscas chama pauseMonitor e o foco volta ao ⋯", async () => {
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "FLN → GIG" }));
    const btn = await screen.findByRole("button", { name: "Mais ações" });
    fireEvent.click(btn);
    fireEvent.click(screen.getByRole("menuitem", { name: "Pausar buscas" }));
    await waitFor(() => expect(api.pauseMonitor).toHaveBeenCalledWith(7, true));
    expect(btn).toHaveFocus();
  });

  it("'Atualizar agora' da lista pula os pausados", async () => {
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: /Atualizar agora/ }));
    expect(api.refresh).toHaveBeenCalledWith([7]);
  });

  it("sem viagem pra onde ir, o avulso não oferece 'Mover pra viagem…'; na única viagem só 'Avulso'", async () => {
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [{ id: 1, name: "Argentina", count: 2, trend: "none" }],
      standalone: [{ id: 30, kind: "flight", title: "FLN → POA", count: 1, trend: "none", paused: false }] });
    await openTrip();
    rowMenu("FLN → GIG");
    fireEvent.click(screen.getByRole("menuitem", { name: "Mover pra viagem…" }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Avulso"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    vi.mocked(api.listSidebar).mockResolvedValue({ summary_count: 0, trips: [],
      standalone: [{ id: 30, kind: "flight", title: "FLN → POA", count: 1, trend: "none", paused: false }] });
    cleanup();
    render(<App />);
    fireEvent.contextMenu(await screen.findByRole("button", { name: /FLN → POA/ }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Marcar como comprado", "Pausar buscas", "Apagar monitor"]);
  });

  it("Mover pra viagem… lista as outras viagens e Avulso; mover mantém os params", async () => {
    await openTrip();
    rowMenu("FLN → GIG");
    fireEvent.click(screen.getByRole("menuitem", { name: "Mover pra viagem…" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["Chile", "Avulso"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Chile" }));
    await waitFor(() => expect(api.updateMonitor).toHaveBeenCalledWith(expect.objectContaining({ id: 7, trip_id: 2, params: { origin: "FLN" } })));
  });

  it("Apagar monitor confirma e arquiva", async () => {
    await openTrip();
    rowMenu("FLN → GIG");
    fireEvent.click(screen.getByRole("menuitem", { name: "Apagar monitor" }));
    const dialog = screen.getByRole("dialog", { name: "Apagar FLN → GIG?" });
    expect(within(dialog).getByText("Para de buscar e some da lista. O histórico fica guardado.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Apagar" }));
    await waitFor(() => expect(api.archiveMonitor).toHaveBeenCalledWith(7));
  });

  it("⋯ na tela do monitor abre o menu dele", async () => {
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "FLN → GIG" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mais ações" }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent))
      .toEqual(["Marcar como comprado", "Pausar buscas", "Mover pra viagem…", "Apagar monitor"]);
  });
});
