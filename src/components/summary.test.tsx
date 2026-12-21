// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ChangeRow, Summary as SummaryData } from "../lib/api";

vi.mock("../lib/api", () => ({
  refresh: vi.fn(() => Promise.resolve()),
  getSummary: vi.fn(),
  getSettings: vi.fn(() => Promise.resolve({ interval_hours: 2, summary_hour: 9, last_round_at: null, open_at_login: true })),
  setSettings: vi.fn(() => Promise.resolve()),
  getTelegram: vi.fn(() => Promise.resolve({ token_tail: null, state: "off", bot: null, chat: null })),
  setTelegramToken: vi.fn(() => Promise.resolve()),
  clearTelegramChat: vi.fn(() => Promise.resolve()),
  showMain: vi.fn(() => Promise.resolve()),
  onCheckFinished: vi.fn(() => Promise.resolve(() => {})),
  onRoundFinished: vi.fn(() => Promise.resolve(() => {})),
}));

import * as api from "../lib/api";
import Summary from "./Summary";
import TrayPanel from "./TrayPanel";
import Settings from "./Settings";
import { plural } from "../lib/format";

afterEach(cleanup);

const change = (p: Partial<ChangeRow> = {}): ChangeRow => ({
  monitor_id: 3, kind: "down", title: "FLN → GIG", subtitle: "ESL Rio 2027 · 06 → 10/05 · Gol direto",
  badge: { kind: "down", text: "caiu R$ 40" }, new_pp: 740, old_pp: 780, at: "2026-12-14T10:00:00", ...p,
});
const data = (p: Partial<SummaryData> = {}): SummaryData => ({
  down: 2, up: 1, equal: 19, source_alerts: [],
  changes: [change(), change({ monitor_id: 4, title: "Costa Diadema", new_pp: 4725, old_pp: 4804, badge: { kind: "down", text: "caiu R$ 79" } }),
    change({ monitor_id: 5, kind: "up", title: "FLN → SDU", new_pp: 735, old_pp: 723, badge: { kind: "up", text: "subiu R$ 12" } })],
  ...p,
});

describe("Summary", () => {
  it("conta 2 caíram, 1 subiu, 19 iguais", () => {
    render(<Summary data={data()} summaryHour={9} onOpen={() => {}} />);
    expect(screen.getByText("2 caíram")).toBeInTheDocument();
    expect(screen.getByText("1 subiu")).toBeInTheDocument();
    expect(screen.getByText("19 iguais")).toBeInTheDocument();
    expect(screen.getByText("maior queda R$ 79")).toBeInTheDocument();
  });

  it("aviso de fonte com 'Tentar de novo' chama refresh de todos", () => {
    render(<Summary data={data({ source_alerts: ["A Costa falhou nas 2 últimas checagens."] })} summaryHour={9} onOpen={() => {}} />);
    expect(screen.getByText("A Costa falhou nas 2 últimas checagens.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(api.refresh).toHaveBeenCalledWith();
  });

  it("clicar numa mudança abre o monitor", () => {
    const onOpen = vi.fn();
    render(<Summary data={data()} summaryHour={9} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /Costa Diadema/ }));
    expect(onOpen).toHaveBeenCalledWith(4);
  });
});

describe("plural", () => {
  it("singular só com 1", () => {
    expect(plural(1, "subiu", "subiram")).toBe("1 subiu");
    expect(plural(3, "subiu", "subiram")).toBe("3 subiram");
    expect(plural(0, "caiu", "caíram")).toBe("0 caíram");
    expect(plural(1, "igual", "iguais")).toBe("1 igual");
  });
});

describe("TrayPanel", () => {
  it("sem mudanças mostra 'Nada mexeu nas últimas 24h'", async () => {
    vi.mocked(api.getSummary).mockResolvedValue(data({ down: 0, up: 0, changes: [] }));
    render(<TrayPanel />);
    expect(await screen.findByText("Nada mexeu nas últimas 24h")).toBeInTheDocument();
  });

  it("lista as mudanças e 'Abrir app' chama show_main", async () => {
    vi.mocked(api.getSummary).mockResolvedValue(data());
    render(<TrayPanel />);
    expect(await screen.findByText("3 preços mexeram nas últimas 24h")).toBeInTheDocument();
    expect(screen.getByText("↓ R$ 79")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir app" }));
    expect(api.showMain).toHaveBeenCalledWith();
  });
});

describe("Settings", () => {
  it("salva intervalo, hora do resumo e abrir no login", async () => {
    const onClose = vi.fn();
    render(<Settings initial={{ interval_hours: 2, summary_hour: 9, last_round_at: null, open_at_login: true }} onClose={onClose} onSaved={onClose} />);
    fireEvent.change(screen.getByLabelText("Checar preços a cada"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Abrir quando eu ligar o Mac" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.setSettings).toHaveBeenCalledWith({ interval_hours: 4, summary_hour: 9, last_round_at: null, open_at_login: false });
  });

  it("aeroporto de origem: escolhe na lista e salva o código", async () => {
    const onSaved = vi.fn();
    render(<Settings initial={{ interval_hours: 2, summary_hour: 9, last_round_at: null, open_at_login: true, home_airport: "FLN" }} onClose={() => {}} onSaved={onSaved} />);
    const input = screen.getByLabelText("Aeroporto de origem");
    expect(input).toHaveValue("Florianópolis · FLN");
    fireEvent.change(input, { target: { value: "GRU" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.setSettings).toHaveBeenCalledWith(expect.objectContaining({ home_airport: "GRU" }));
  });

  it("Telegram: salva o token, mostra o bot, pede /start e troca a conversa", async () => {
    const tg = vi.mocked(api.getTelegram);
    render(<Settings initial={{ interval_hours: 2, summary_hour: 9, last_round_at: null, open_at_login: true }} onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByText("Desligado")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salvar token" })).toBeDisabled();
    tg.mockResolvedValue({ token_tail: "KEN1", state: "ok", bot: "@viagens_bot", chat: null, link: "https://t.me/viagens_bot?start=abc123" });
    fireEvent.change(screen.getByLabelText("Token do bot"), { target: { value: " 123:FAKE_TOKEN1 " } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar token" }));
    expect(await screen.findByText("Conectado como @viagens_bot")).toBeInTheDocument();
    expect(api.setTelegramToken).toHaveBeenCalledWith("123:FAKE_TOKEN1");
    expect(screen.getByLabelText("Token do bot")).toHaveValue("");
    expect(screen.getByLabelText("Token do bot")).toHaveAttribute("placeholder", "•••• KEN1");
    expect(screen.getByRole("link", { name: "abra @viagens_bot no Telegram" })).toHaveAttribute("href", "https://t.me/viagens_bot?start=abc123");
    tg.mockResolvedValue({ token_tail: "KEN1", state: "ok", bot: "@viagens_bot", chat: "Marina" });
    await vi.waitFor(() => expect(screen.getByText(/Conversa: Marina/)).toBeInTheDocument(), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "trocar" }));
    expect(api.clearTelegramChat).toHaveBeenCalled();
    tg.mockRejectedValueOnce(new Error("x"));
    vi.mocked(api.setTelegramToken).mockRejectedValueOnce("Token inválido");
    fireEvent.change(screen.getByLabelText("Token do bot"), { target: { value: "lixo" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar token" }));
    expect(await screen.findByText("Token inválido")).toBeInTheDocument();
  });

  it("Telegram: desligar os avisos vai junto no Salvar", async () => {
    const onSaved = vi.fn();
    render(<Settings initial={{ interval_hours: 2, summary_hour: 9, last_round_at: null, open_at_login: true, telegram_notify: true }} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Mandar avisos no Telegram" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ telegram_notify: false }));
  });
});
