// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Change, MonitorDetail as Detail, OfferRow } from "../lib/api";

vi.mock("../lib/api", () => ({ refresh: vi.fn(() => Promise.resolve()) }));

import * as api from "../lib/api";
import MonitorDetail from "./MonitorDetail";
import PriceChart from "./PriceChart";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("PriceChart", () => {
  const pts: [string, number][] = [["2026-12-01", 860], ["2026-12-08", 800], ["2026-12-14", 740]];

  it("3 pontos: 1 polyline com 3 pares e aria-label", () => {
    const { container } = render(<PriceChart points={pts} range={0} />);
    const lines = container.querySelectorAll("polyline");
    expect(lines).toHaveLength(1);
    expect(lines[0].getAttribute("points")!.trim().split(" ")).toHaveLength(3);
    expect(screen.getByRole("img")).toHaveAttribute("aria-label", "Preço caiu de R$ 860 para R$ 740 em 13 dias");
  });

  it("sem pontos mostra 'Ainda sem histórico'", () => {
    render(<PriceChart points={[]} range={30} />);
    expect(screen.getByText("Ainda sem histórico")).toBeInTheDocument();
  });

  it("7 dias corta os pontos antigos; limite aparece", () => {
    const { container } = render(<PriceChart points={pts} limit={680} range={7} />);
    expect(container.querySelector("polyline")!.getAttribute("points")!.trim().split(" ")).toHaveLength(2);
    expect(screen.getByText("limite R$ 680")).toBeInTheDocument();
  });

  it("hover mostra dia, preço e quanto mudou; setas andam; sair esconde", () => {
    render(<PriceChart points={pts} limit={820} range={0} />);
    const svg = screen.getByRole("img");
    svg.getBoundingClientRect = () => ({ left: 0, width: 640 } as DOMRect);
    fireEvent.pointerMove(svg, { clientX: 320 }); // meio = 2º ponto
    const tip = () => screen.getByRole("status");
    expect(tip()).toHaveTextContent("ter, 08/12R$ 800↓ R$ 60 desde 01/12R$ 20 abaixo do limite");
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(tip()).toHaveTextContent("hoje, 14/12R$ 740");
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(tip()).toHaveTextContent("ter, 01/12R$ 860R$ 40 acima do limite");
    expect(tip()).not.toHaveTextContent("desde");
    fireEvent.pointerLeave(svg);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

const offer = (p: Partial<OfferRow>): OfferRow => ({
  option_key: null, price_pp: 4000, price_total: 8000, summary: "Varanda", details: {}, link: null, sold_out: false, ...p,
});
const change = (p: Partial<Change>): Change => ({
  id: 1, monitor_id: 20, check_id: 1, option_key: null, kind: "down", old_pp: 4200, new_pp: 4000,
  at: new Date(Date.now() - 3600000).toISOString().slice(0, 19), notified_at: null, ...p,
});
const cabin = (ship: string, cab: string, embark: string, pp: number | null): OfferRow => offer({
  option_key: `msc|${ship}|${cab}|${embark}`, summary: `${ship} · ${cab}`, price_pp: pp, price_total: pp && pp * 2, sold_out: pp === null,
  details: { ship, cabin: cab, embark },
});
// MSC Musica: 8 com preço (R$ 5.024 a R$ 6.474) + 3 esgotadas; Seaview: 1 opção; Costa: tudo esgotado
const musica = [
  cabin("MSC Musica", "Interna", "2027-02-14", 5024), cabin("MSC Musica", "Vista para o mar", "2027-02-14", 5254),
  cabin("MSC Musica", "Interna", "2027-02-07", 5324), cabin("MSC Musica", "Vista para o mar", "2027-02-07", 5514),
  cabin("MSC Musica", "Varanda", "2027-02-14", 5834), cabin("MSC Musica", "Varanda", "2027-02-21", 6104),
  cabin("MSC Musica", "Varanda", "2027-02-28", 6114), cabin("MSC Musica", "Varanda", "2027-02-07", 6474),
  cabin("MSC Musica", "Suíte", "", null), cabin("MSC Musica", "Interna", "", null), cabin("MSC Musica", "Vista para o mar", "", null),
];
const seaview = cabin("MSC Seaview", "Interna", "2027-02-08", 6254);
const costa = offer({ option_key: "costa|Costa Diadema|A partir de|", summary: "Costa Diadema · A partir de", price_pp: null, sold_out: true, details: { ship: "Costa Diadema" } });
const cruise = (over: Partial<Detail> = {}): Detail => ({
  monitor: { id: 20, trip_id: null, kind: "cruise", title: "Cruzeiros fevereiro", params: {}, limit_pp: null, paused: false },
  price: 5024, last_change: null, daily: [["2026-12-14", 5024]], checks_count: 5, since: "2026-12-01T10:00:00", changes: [],
  options_today: [costa, seaview, ...musica], status: "ok",
  ...over,
});
const shipButton = (name: RegExp) => screen.getByRole("button", { name });

describe("MonitorDetail", () => {
  const show = (d: Detail) => render(<MonitorDetail detail={d} backLabel="Avulsos" onBack={() => {}} />);

  it("navios recolhidos: faixa, contagem, mais barato primeiro", () => {
    show(cruise());
    const groups = screen.getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["MSC Musica", "MSC Seaview", "Costa Diadema"]);
    const musicaBtn = shipButton(/MSC Musica/);
    expect(musicaBtn).toHaveAttribute("aria-expanded", "false");
    expect(within(groups[0]).getByText("11 opções, 3 esgotadas")).toBeInTheDocument();
    expect(within(groups[0]).getByText("entre R$ 5.024 e R$ 6.474")).toBeInTheDocument();
    expect(within(groups[1]).getByText("R$ 6.254")).toBeInTheDocument();
    expect(within(groups[1]).getByText("1 opção")).toBeInTheDocument();
    expect(within(groups[2]).getByText("tudo esgotado")).toBeInTheDocument();
    expect(screen.queryByText(/Varanda/)).toBeNull();
    expect(screen.queryByText("1ª cotação")).toBeNull();
  });

  it("navios todo esgotados empatam pelo nome; sem preço não é 'esgotada'", () => {
    const so = (ship: string) => offer({ option_key: `msc|${ship}|x|`, price_pp: null, sold_out: true, details: { ship } });
    const unread = offer({ option_key: "msc|MSC Seaview|Varanda|2027-02-08", price_pp: null, sold_out: false, details: { ship: "MSC Seaview" } });
    show(cruise({ options_today: [so("MSC Poesia"), seaview, unread, so("Costa Favolosa")] }));
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["MSC Seaview", "Costa Favolosa", "MSC Poesia"]);
    expect(within(screen.getAllByRole("group")[0]).getByText("2 opções")).toBeInTheDocument();
  });

  it("abrir o navio mostra cabine · data, esgotadas por último", () => {
    show(cruise());
    fireEvent.click(shipButton(/MSC Musica/));
    expect(shipButton(/MSC Musica/)).toHaveAttribute("aria-expanded", "true");
    const g = screen.getAllByRole("group")[0];
    expect(within(g).getByText("Varanda · 14/02")).toBeInTheDocument();
    const labels = within(g).getAllByText(/ · \d\d\/\d\d$|^(Suíte|Interna|Vista para o mar)$/).map((e) => e.textContent);
    expect(labels[0]).toBe("Interna · 14/02");
    expect(labels.slice(-3)).toEqual(["Suíte", "Interna", "Vista para o mar"]);
    expect(within(g).getAllByText("esgotado")).toHaveLength(3);
    fireEvent.click(shipButton(/MSC Musica/));
    expect(screen.queryByText("Varanda · 14/02")).toBeNull();
  });

  it("Ver roteiro abre o painel abaixo da saída; abrir outra fecha a primeira", () => {
    const ports = [{ name: "Itajaí", day: 1 }, { name: "Santos", day: 2 }, { name: "Itajaí", day: 3 }];
    show(cruise({ options_today: [offer({ ...seaview, details: { ...seaview.details, nights: 2, ports } }), cabin("MSC Seaview", "Varanda", "2027-02-15", 7000)] }));
    fireEvent.click(shipButton(/MSC Seaview/));
    const [a, b] = screen.getAllByRole("button", { name: /Ver roteiro/ });
    fireEvent.click(a);
    expect(screen.getByText("MSC Seaview · 08/02 · 2 noites")).toBeInTheDocument();
    expect(screen.getByText("Itajaí → Santos → Itajaí")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ocultar roteiro/ })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(b);
    expect(screen.queryByText("Itajaí → Santos → Itajaí")).toBeNull();
    expect(screen.getByText("Roteiro indisponível para esta saída.")).toBeInTheDocument();
  });

  it("navio recolhido avisa o que mexeu; selo só nas opções que mexeram", () => {
    const first = change({ id: 9, kind: "first", option_key: seaview.option_key, old_pp: null, new_pp: 6254 });
    show(cruise({ changes: [change({ option_key: seaview.option_key, old_pp: 6454, new_pp: 6254 }), first] }));
    const [m, s] = screen.getAllByRole("group");
    expect(within(s).getByText("↓ 1 caiu")).toBeInTheDocument();
    expect(within(m).queryByText(/caiu|subiu|voltou/)).toBeNull();
    fireEvent.click(shipButton(/MSC Seaview/));
    expect(within(s).getByText("caiu R$ 200")).toBeInTheDocument();
    expect(screen.queryByText("1ª cotação")).toBeNull();
  });

  it("mudança antiga não vira selo nem aviso", () => {
    show(cruise({ changes: [change({ option_key: seaview.option_key, old_pp: 6454, new_pp: 6254, at: "2026-01-01T10:00:00" })] }));
    expect(screen.queryByText(/caiu/)).toBeNull();
  });

  it("mais nova por data vence, mesmo fora de ordem", () => {
    const k = seaview.option_key;
    const h = (m: number) => new Date(Date.now() - m * 60000).toISOString().slice(0, 19);
    show(cruise({ changes: [change({ id: 1, option_key: k, old_pp: 6454, new_pp: 6254, at: h(300) }), change({ id: 2, option_key: k, kind: "up", old_pp: 6154, new_pp: 6254, at: h(10) })] }));
    expect(screen.getByText("↑ 1 subiu")).toBeInTheDocument();
    fireEvent.click(shipButton(/MSC Seaview/));
    expect(screen.getByText("subiu R$ 100")).toBeInTheDocument();
    expect(screen.queryByText("caiu R$ 200")).toBeNull();
  });

  it("primeira busca vira um cartão só; opção nova depois continua própria", () => {
    const at = "2026-12-14T16:24:00";
    const prices = [4900, 12474, ...Array.from({ length: 15 }, (_, i) => 5000 + i * 10)];
    const firsts = prices.map((pp, i) => change({ id: 100 + i, kind: "first", check_id: 1, option_key: `k${i}`, old_pp: null, new_pp: pp, at, notified_at: at }));
    const later = change({ id: 200, kind: "first", check_id: 2, option_key: "nova", old_pp: null, new_pp: 5300, at: "2026-12-14T18:24:00", notified_at: null });
    show(cruise({ changes: [later, ...firsts], checks_count: 1 }));
    expect(screen.getByText("Primeira busca")).toBeInTheDocument();
    expect(screen.getByText(/17 opções, de R\$ 4\.900 a R\$ 12\.474$/)).toBeInTheDocument();
    expect(screen.getByText("opção nova R$ 5.300")).toBeInTheDocument();
    expect(screen.queryAllByText(/1ª cotação/)).toHaveLength(0);
    expect(screen.getByText(/1 checagem desde/)).toBeInTheDocument();
  });

  it("mostra 8 mudanças e 'Ver todas (N)' abre o resto", () => {
    const many = Array.from({ length: 11 }, (_, i) => change({ id: i + 1, old_pp: 5000 + i, new_pp: 4000 + i, at: `2026-12-${String(13 - i).padStart(2, "0")}T10:00:00` }));
    const { container } = show(cruise({ changes: many }));
    expect(container.querySelectorAll(".change-card")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Ver todas (11)" }));
    expect(container.querySelectorAll(".change-card")).toHaveLength(11);
    expect(screen.queryByRole("button", { name: /Ver todas/ })).toBeNull();
  });

  it("sem mudanças: texto de vazio; checagens no plural", () => {
    show(cruise({ changes: [], checks_count: 3 }));
    expect(screen.getByText("Nenhuma mudança ainda.")).toBeInTheDocument();
    expect(screen.getByText(/3 checagens desde/)).toBeInTheDocument();
  });

  it("primeira checagem rodando: cabeçalho 'buscando…' no lugar de 'sem preço'", () => {
    show(cruise({ price: null, options_today: [], status: "loading", checks_count: 1 }));
    expect(screen.getByText("buscando…")).toBeInTheDocument();
    expect(screen.queryByText("sem preço")).toBeNull();
  });

  it("botões de período e atualizar", () => {
    show(cruise());
    fireEvent.click(screen.getByRole("button", { name: "Tudo" }));
    expect(screen.getByRole("button", { name: "Tudo" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Atualizar agora/ }));
    expect(api.refresh).toHaveBeenCalledWith([20]);
  });

  it("Editar só aparece com onEdit", () => {
    show(cruise());
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
    cleanup();
    render(<MonitorDetail detail={cruise()} backLabel="x" onBack={() => {}} onEdit={() => {}} />);
    expect(screen.getByRole("button", { name: "Editar" })).toBeInTheDocument();
  });

  const flight = (): Detail => cruise({
    monitor: { id: 3, trip_id: 1, kind: "flight", title: "FLN → GIG", params: {}, limit_pp: null, paused: false },
    price: 740, last_change: change({ old_pp: 780, new_pp: 740, at: new Date(Date.now() - new Date().getTimezoneOffset() * 60000 - 60000).toISOString().slice(0, 19) }),
    options_today: [
      offer({ option_key: "a", summary: "Gol · direto", price_pp: 740, details: { airline: "Gol", stops: 0 } }),
      offer({ option_key: "b", summary: "Azul · 1 parada", price_pp: 812, details: { airline: "Azul", stops: 1 } }),
    ],
    changes: [
      change({ id: 3, old_pp: 780, new_pp: 740 }),
      change({ id: 2, kind: "up", option_key: "b", old_pp: 765, new_pp: 780 }),
    ],
  });

  it("voo: texto colorido no cabeçalho e companhia nas mudanças", () => {
    show(flight());
    expect(screen.getByText("↓ caiu R$ 40 desde hoje")).toBeInTheDocument();
    expect(screen.getByText(/Gol direto/)).toBeInTheDocument();
    expect(screen.getByText(/Azul 1 parada/)).toBeInTheDocument();
  });
});
