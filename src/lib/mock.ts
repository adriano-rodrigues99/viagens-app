// Dados de exemplo para ver a janela no navegador (pnpm dev sem Tauri). ?vazio = primeira vez; ?semmonitor = viagem vazia.
import type { Change, Monitor, MonitorDetail, MonitorInput, MonitorRowData, Sidebar, TelegramInfo, TripInput, TripView } from "./api";

const q = new URLSearchParams(location.search);
const ago = (min: number) => {
  const d = new Date(Date.now() - min * 60000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
};
const row = (p: Partial<MonitorRowData> & Pick<MonitorRowData, "id" | "title" | "subtitle">): MonitorRowData => ({
  kind: "flight", price_pp: null, badge: null, status: "ok", error: null, last_ok_at: ago(12), paused: false, ...p,
});

const sidebar: Sidebar = q.has("vazio") ? { summary_count: 0, trips: [], standalone: [] } : {
  summary_count: 3,
  trips: [
    { id: 1, name: "Chile e Peru", count: 5, trend: "down" },
    { id: 2, name: "Lisboa e Porto", count: 3, trend: "up" },
  ],
  standalone: [{ id: 20, kind: "cruise", title: "Cruzeiro de verão", count: 14, trend: "none", paused: false }],
};

const trips: Record<number, TripView> = {
  1: {
    trip: { id: 1, name: "Chile e Peru", starts_on: "2027-03-01", ends_on: "2027-05-31", note: "3 pessoas", created_at: "", archived_at: null, cover: null },
    monitors: q.has("semmonitor") ? [] : [
      row({ id: 3, title: "GRU → SCL", subtitle: "06 → 13/03 · Sky · direto · sai 06h10", price_pp: 1452, badge: { kind: "down", text: "caiu R$ 40" } }),
      row({ id: 4, title: "GRU → LIM", subtitle: "08 → 15/04 · LATAM · direto", price_pp: 1835, badge: { kind: "up", text: "subiu R$ 12" } }),
      row({ id: 5, title: "GRU → CUZ", subtitle: "02 → 09/05 · LATAM · 1 parada em LIM · sai 05h45", price_pp: 1690, badge: { kind: "limit", text: "abaixo de R$ 1.700" } }),
      row({ id: 6, title: "GRU → PUQ", subtitle: "10 → 17/03 · JetSMART · 1 parada em SCL", price_pp: 2480, status: "loading" }),
      row({ id: 7, title: "GRU → ATA", subtitle: "12 → 19/04 · Sky · 1 parada em SCL", price_pp: 2210, status: "error",
            error: "Não deu pra falar com o Google Flights. Tento de novo às 17h30.", last_ok_at: ago(60 * 20) }),
    ],
  },
  2: {
    trip: { id: 2, name: "Lisboa e Porto", starts_on: "2027-04-19", ends_on: "2027-05-02", note: null, created_at: "", archived_at: null, cover: "cidade" },
    monitors: [
      row({ id: 1, title: "GRU → LIS", subtitle: "19/04 → 02/05 · TAP · direto · sai 23h40", price_pp: 3740, badge: { kind: "first", text: "1ª cotação" } }),
      row({ id: 2, title: "GRU → OPO", subtitle: "19/04 → 02/05 · 12 a 14 dias", price_pp: 3995, paused: true }),
      row({ id: 30, kind: "hotel", title: "Alfama, Lisboa", subtitle: "21 → 28/04 · 7 noites · Hotel Miradouro Alfama · nota 4,3 · 2 adultos",
            price_pp: 412, price_total: 2884, badge: { kind: "down", text: "caiu R$ 18" } }),
      ...(q.has("hotelestados") ? [
        row({ id: 31, kind: "hotel", title: "Alfama, Lisboa", subtitle: "", price_pp: 412, status: "error",
              error: "Não deu para buscar no Google Hotels às 14h30. Tenta de novo às 16h30.", last_ok_at: ago(120) }),
        row({ id: 32, kind: "hotel", title: "Baixa e Chiado, Lisboa",
              subtitle: "21 → 28/04 · 7 noites · Lisbon Lofts Baixa Apartments & Suites by Tejo Stays · nota 4,2 · 2 adultos",
              price_pp: 498, price_total: 3486 }),
      ] : []),
    ],
  },
};

// ?foto: capa com "foto" clara (svg em data URL) pra conferir o degradê atrás do título
if (q.has("foto")) trips[1].trip.cover = "file:data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="300"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#cfe7f5"/><stop offset=".6" stop-color="#fff8e8"/><stop offset="1" stop-color="#e9d2a8"/></linearGradient></defs><rect width="800" height="300" fill="url(#g)"/></svg>');

const standalone: MonitorRowData[] = [
  row({ id: 20, kind: "cruise", title: "Cruzeiro de verão", subtitle: "MSC Seaview · 27/02 → 06/03 · Varanda", price_pp: 4120 }),
  row({ id: 21, kind: "cruise", title: "MSC Seaview · Vista para o mar", subtitle: "Santos · 7 noites · fevereiro",
        badge: { kind: "sold_out", text: "esgotado" } }),
];

const day = (n: number) => ago(n * 1440).slice(0, 10);
const flightDaily: [string, number][] = [860, 855, 870, 850, 860, 868, 862, 845, 840, 836, 830, 842, 835, 828, 820, 826, 815, 810, 818, 806, 800, 805, 798, 790, 785, 795, 780, 765, 780, 740]
  .map((p, i, a) => [day(a.length - 1 - i), p]);
const ch = (p: Partial<Change>): Change => ({ id: null, monitor_id: 3, check_id: 1, option_key: null, kind: "down", old_pp: 0, new_pp: 0, at: ago(0), notified_at: null, ...p });
const flightDetail: MonitorDetail = {
  monitor: { id: 3, trip_id: 1, kind: "flight", title: "GRU → REC", limit_pp: 680,
    params: { origin: "GRU", destination: "REC", adults: 1, depart: "2027-05-06", return: "2027-05-10", flex_days: 1 }, paused: false },
  price: 740, last_change: ch({ old_pp: 780, new_pp: 740 }), daily: flightDaily, checks_count: 41, since: ago(29 * 1440),
  options_today: [
    { option_key: "a", price_pp: 740, price_total: 740, summary: "Gol · direto · 04h35 → 06h00", details: { airline: "Gol", stops: 0, depart: "2027-05-06", return: "2027-05-10" }, link: "https://www.google.com/travel/flights", sold_out: false },
    { option_key: "b", price_pp: 812, price_total: 812, summary: "Azul · 1 parada em VCP · 06h10 → 10h25", details: { airline: "Azul", stops: 1 }, link: "https://www.google.com/travel/flights", sold_out: false },
    { option_key: "c", price_pp: 868, price_total: 868, summary: "LATAM · 1 parada em GRU · 09h40 → 13h55", details: {}, link: "https://www.google.com/travel/flights", sold_out: false },
  ],
  changes: [ch({ id: 3, old_pp: 780, new_pp: 740, at: ago(30) }), ch({ id: 2, kind: "up", old_pp: 765, new_pp: 780, at: ago(1440 + 60) }), ch({ id: 1, old_pp: 798, new_pp: 765, at: ago(3 * 1440) })],
};
// Roteiros de exemplo no formato que o worker lê: Costa pelos tiles, MSC pelo "Ver Roteiro".
const N = "Navegação";
const dias = (...names: string[]) => names.map((name, i) => ({ name, day: i + 1 }));
const ROTEIROS: Record<string, { name: string; day: number }[]> = {
  "Costa Diadema": dias("Santos", "Ilhabela", N, N, "Buenos Aires", "Montevidéu", N, "Santos"),
  "MSC Seaview": dias("Santos", N, "Punta Del Este", "Buenos Aires", N, N, "Rio de Janeiro", "Santos"),
  "MSC Musica": dias("Santos", "Ilhabela", "Rio de Janeiro", "Búzios", "Ilha Grande", N, "Paranaguá", "Santos"),
};
// Cruzeiro de exemplo: 3 navios, MSC + Costa por cabine (worker de 14/12), primeira busca às 16h24 + uma queda depois.
const cab = (ship: string, cabin: string, embark: string, pp: number | null): MonitorDetail["options_today"][number] => ({
  option_key: `${ship.startsWith("Costa") ? "costa" : "msc"}|${ship}|${cabin}|${embark}`, price_pp: pp, price_total: pp && pp * 2,
  summary: `${ship} · ${cabin}`, details: { ship, cabin, embark, nights: 7, ports: ROTEIROS[ship] }, link: pp ? "https://www.msccruzeiros.com.br" : null, sold_out: pp === null,
});
const cruiseOptions = [
  cab("MSC Seaview", "Interna", "2027-02-08", 6254), cab("MSC Seaview", "Varanda", "2027-02-08", 8334), cab("MSC Seaview", "Suíte", "2027-02-15", 9844),
  cab("MSC Seaview", "Suíte", "2027-02-08", 10644), cab("MSC Seaview", "Suíte", "2027-02-22", 12474), cab("MSC Seaview", "Vista para o mar", "", null),
  cab("MSC Musica", "Interna", "2027-02-14", 5024), cab("MSC Musica", "Vista para o mar", "2027-02-14", 5254), cab("MSC Musica", "Interna", "2027-02-07", 5324),
  cab("MSC Musica", "Vista para o mar", "2027-02-07", 5514), cab("MSC Musica", "Varanda", "2027-02-14", 5834), cab("MSC Musica", "Varanda", "2027-02-21", 6104),
  cab("MSC Musica", "Varanda", "2027-02-28", 6114), cab("MSC Musica", "Varanda", "2027-02-07", 6474), cab("MSC Musica", "Suíte", "", null),
  cab("MSC Musica", "Interna", "", null), cab("MSC Musica", "Vista para o mar", "", null),
  cab("Costa Diadema", "Interna", "2027-02-20", 4900), cab("Costa Diadema", "Vista para o mar", "2027-02-20", 6801), cab("Costa Diadema", "Varanda", "2027-02-20", 9847),
  cab("Costa Diadema", "Suíte", "2027-02-20", 16552), cab("Costa Diadema", "Interna", "2027-02-06", 5191), cab("Costa Diadema", "Vista para o mar", "2027-02-06", 7012),
  cab("Costa Diadema", "Varanda", "2027-02-06", 7364), cab("Costa Diadema", "Suíte", "2027-02-06", 14041), cab("Costa Diadema", "Interna", "2027-02-27", 5530),
  cab("Costa Diadema", "Vista para o mar", "2027-02-27", 5996), cab("Costa Diadema", "Varanda", "2027-02-27", 7766), cab("Costa Diadema", "Suíte", "2027-02-27", 13361),
  cab("Costa Diadema", "Interna", "2027-02-13", 5681), cab("Costa Diadema", "Vista para o mar", "2027-02-13", 7852), cab("Costa Diadema", "Varanda", "2027-02-13", 10308),
  cab("Costa Diadema", "Suíte", "2027-02-13", 17260),
];
const firstAt = ago(160);
const cruiseDetail: MonitorDetail = {
  monitor: { id: 20, trip_id: null, kind: "cruise", title: "Cruzeiro de verão", params: {}, limit_pp: null, paused: false },
  price: 4900, last_change: null, daily: [[day(0), 4900]], checks_count: 2, since: firstAt, status: "ok",
  options_today: cruiseOptions,
  changes: [
    ch({ id: 40, monitor_id: 20, check_id: 2, option_key: "msc|MSC Musica|Varanda|2027-02-14", old_pp: 5990, new_pp: 5834, at: ago(30) }),
    ...cruiseOptions.filter((o) => o.price_pp).map((o, i) => ch({ id: 20 + i, monitor_id: 20, check_id: 1, kind: "first", option_key: o.option_key,
      old_pp: null, new_pp: o.price_pp, at: firstAt, notified_at: firstAt })),
  ],
};

// Hospedagem (canvas R3-Hosp-Monitor): ?hotel=vazio = filtros tiraram tudo; ?hotel=muitos = 43 hotéis; ?hotel=perto = com ponto de referência
const site = (provider: string, price_night: number, note: string | null = null) => ({ provider, price_night, note });
const hotelOpt = (name: string, rating: number | null, rooms: ReturnType<typeof site>[], type = "hotel", pp?: number | null): MonitorDetail["options_today"][number] => {
  const p = pp !== undefined ? pp : rooms.length ? Math.min(...rooms.map((r) => r.price_night)) : null;
  return { option_key: `hotel|${name}|2027-04-21|7`, price_pp: p, price_total: p && p * 7, summary: name, sold_out: p === null,
    link: p ? "https://www.google.com/travel/search" : null,
    details: { name, rating, type, rooms, checkin: "2027-04-21", checkout: "2027-04-28", nights: 7 } };
};
const hotels = [
  hotelOpt("Hotel Miradouro Alfama", 4.3, [site("Booking.com", 412, "Cancelamento gratuito até 19 de abr."), site("Hoteis.com", 455), site("site do hotel", 538)]),
  hotelOpt("Casa do Elétrico Boutique", 4.6, [site("Booking.com", 455, "Cancelamento gratuito até 18 de abr."), site("Hoteis.com", 471), site("site do hotel", 588), site("Expedia", 690)]),
  hotelOpt("Apartamento Rua das Flores", 4.4, [], "apartamento", 470),
  hotelOpt("Lisbon Lofts Baixa Apartments & Suites by Tejo Stays", 4.2, [site("Booking.com", 498), site("Airbnb", 612)], "apartamento"),
  hotelOpt("Hotel Azulejo", 4.5, [site("Booking.com", 512), site("Hoteis.com", 540), site("Trip.com", 600), site("site do hotel", 690), site("Expedia", 760)]),
  hotelOpt("Pátio da Sé Hotel", 4.7, [site("site do hotel", 598), site("Booking.com", 820)]),
  hotelOpt("Hotel Graça Vista", 4.6, [site("Booking.com", 640), site("Hoteis.com", 702), site("site do hotel", 905)]),
  hotelOpt("Palácio do Castelo", 4.7, []),
  ...(q.get("hotel") === "muitos" ? Array.from({ length: 35 }, (_, i) => hotelOpt(`Hotel Lisboa ${i + 1}`, 4, [], "hotel", 660 + i * 48)) : []),
];
const hotelDetail: MonitorDetail = {
  monitor: { id: 30, trip_id: 2, kind: "hotel", title: "Alfama, Lisboa", limit_pp: 450, paused: false,
    params: q.get("hotel") === "vazio"
      ? { place: "Alfama, Lisboa", checkin: "2027-04-21", checkout: "2027-04-28", adults: 2, children_ages: [], min_rating: 4.5, types: ["hotel"] }
      : { place: "Alfama, Lisboa", checkin: "2027-04-21", checkout: "2027-04-28", adults: 2, children_ages: [], min_rating: 4, types: [], ...(q.get("hotel") === "perto" ? { near: "Castelo de São Jorge" } : {}) } },
  price: q.get("hotel") === "vazio" ? null : 412, last_change: q.get("hotel") === "vazio" ? null : ch({ monitor_id: 30, old_pp: 430, new_pp: 412, option_key: "hotel|Hotel Miradouro Alfama|2027-04-21|7" }),
  daily: [470, 466, 474, 460, 455, 458, 449, 446, 452, 444, 438, 441, 436, 440, 432, 437, 430, 428, 433, 425, 430, 422, 418, 424, 430, 426, 420, 430, 430, 412]
    .map((p, i, a) => [day(a.length - 1 - i), p]),
  options_today: q.get("hotel") === "vazio" ? [] : q.get("hotel") === "perto"
    ? hotels.map((o, i) => ({ ...o, details: { ...o.details, distance_km: [1.9, 0.41, 5.4, 2.1, 1, 0.78, 3.2, 1.3][i] } })) : hotels, checks_count: 38, since: ago(30 * 1440), status: "ok",
  changes: [
    ch({ id: 52, monitor_id: 30, option_key: "hotel|Hotel Miradouro Alfama|2027-04-21|7", old_pp: 430, new_pp: 412, at: ago(40) }),
    ch({ id: 51, monitor_id: 30, option_key: "hotel|Casa do Elétrico Boutique|2027-04-21|7", old_pp: 477, new_pp: 455, at: ago(280) }),
    ch({ id: 50, monitor_id: 30, kind: "up", option_key: "hotel|Hotel Azulejo|2027-04-21|7", old_pp: 498, new_pp: 512, at: ago(1440 + 200) }),
  ],
};

/** ?nada = resumo e painel sem mudanças. */
const summary = q.has("nada") ? { down: 0, up: 0, equal: 22, changes: [], source_alerts: [] } : {
  down: 2, up: 1, equal: 19, source_alerts: ["A Costa falhou nas 2 últimas checagens."],
  changes: [
    { monitor_id: 20, kind: "down", title: "Costa Diadema · 8 dias", subtitle: "Cruzeiro de verão · Santos · 27/02 → 06/03 · cabine a partir de",
      badge: { kind: "down", text: "caiu R$ 79" }, new_pp: 4725, old_pp: 4804, at: ago(40) },
    { monitor_id: 3, kind: "down", title: "GRU → REC", subtitle: "Férias em Recife · 06 → 10/05 · Gol direto",
      badge: { kind: "down", text: "caiu R$ 40" }, new_pp: 740, old_pp: 780, at: ago(90) },
    { monitor_id: 4, kind: "up", title: "CGH → REC", subtitle: "Férias em Recife · 06 → 10/05 · LATAM direto",
      badge: { kind: "up", text: "subiu R$ 12" }, new_pp: 735, old_pp: 723, at: ago(200) },
  ],
};

let nextId = 100;
/** Cria de mentira: entra nas listas em memória (some ao recarregar a página). */
function createMonitor(m: MonitorInput): number {
  const id = nextId++;
  const r = row({ id, kind: m.kind, title: m.title, subtitle: "buscando o primeiro preço…", status: "loading", last_ok_at: null });
  const trip = m.trip_id != null ? trips[m.trip_id] : null;
  if (trip) {
    trip.monitors.push(r);
    const item = sidebar.trips.find((t) => t.id === m.trip_id);
    if (item) item.count++;
  } else {
    standalone.push(r);
    sidebar.standalone.push({ id, kind: m.kind, title: m.title, count: 0, trend: "none" });
  }
  return id;
}
function createTrip(t: TripInput): number {
  const id = nextId++;
  trips[id] = { trip: { id, name: t.name, starts_on: t.starts_on ?? null, ends_on: t.ends_on ?? null, note: t.note ?? null, created_at: "", archived_at: null }, monitors: [] };
  sidebar.trips.push({ id, name: t.name, count: 0, trend: "none" });
  return id;
}

const tripOf = (id: number) => trips[id]?.trip;
const allRows = () => [...Object.values(trips).flatMap((t) => t.monitors), ...standalone];

// ?telegram=novo: token salvo esperando o /start; ?telegram=off: desligado; senão conectado com conversa
const telegram: TelegramInfo = q.get("telegram") === "off" ? { token_tail: null, state: "off", bot: null, chat: null }
  : { token_tail: "x9Qk", state: "ok", bot: "@viagens_marina_bot", chat: q.get("telegram") === "novo" ? null : "Marina Souza",
      link: q.get("telegram") === "novo" ? "https://t.me/viagens_marina_bot?start=exemplo" : null };

export function mockInvoke(cmd: string, args?: unknown): unknown {
  const a = args as Record<string, unknown>;
  if (cmd === "set_trip_cover") { const t = tripOf(a.tripId as number); if (t) t.cover = a.preset as string; return null; }
  if (cmd === "update_trip") {
    const t = a.trip as TripView["trip"];
    if (t.archived_at) { delete trips[t.id]; sidebar.trips = sidebar.trips.filter((x) => x.id !== t.id); }
    else if (trips[t.id]) { trips[t.id].trip = { ...t, cover: trips[t.id].trip.cover }; sidebar.trips.find((x) => x.id === t.id)!.name = t.name; }
    return null;
  }
  if (cmd === "pause_monitor") { const r = allRows().find((x) => x.id === a.id); if (r) r.paused = a.paused as boolean; return null; }
  if (cmd === "set_bought") {
    const b = a.bought as Monitor["bought"];
    const bought = b && { ...b, at: ago(0) };
    const r = allRows().find((x) => x.id === a.id); if (r) r.bought = bought;
    if (a.id === hotelDetail.monitor.id) hotelDetail.monitor = { ...hotelDetail.monitor, bought };
    if (a.id === 1) flightDetail.monitor = { ...flightDetail.monitor, bought };
    return null;
  }
  if (cmd === "archive_monitor") {
    for (const t of Object.values(trips)) t.monitors = t.monitors.filter((x) => x.id !== a.id);
    sidebar.standalone = sidebar.standalone.filter((x) => x.id !== a.id);
    return null;
  }
  if (cmd === "create_monitor") return createMonitor((args as { monitor: MonitorInput }).monitor);
  if (cmd === "create_trip") return createTrip((args as { trip: TripInput }).trip);
  if (cmd === "update_monitor") {
    const m = (args as { monitor: Monitor }).monitor;
    if (m.id === flightDetail.monitor.id) flightDetail.monitor = m;
    return null;
  }
  if (cmd === "list_sidebar") return sidebar;
  if (cmd === "get_trip") {
    const t = trips[(args as { id: number }).id];
    const parts = (["flight", "hotel"] as const).flatMap((kind) => {
      const ms = t.monitors.filter((m) => m.kind === kind && !m.paused), got = ms.filter((m) => m.bought);
      const best = [...ms].sort((x, y) => (x.price_total ?? x.price_pp ?? 1e9) - (y.price_total ?? y.price_pp ?? 1e9)).slice(0, 1);
      return (got.length ? got : best).map((m) => ({ kind, title: m.title, price: m.bought?.paid_total ?? m.price_total ?? m.price_pp ?? 0, bought: !!m.bought }));
    });
    return { ...t, total: parts.length > 1 ? { total: parts.reduce((s, p) => s + p.price, 0), parts, missing: [] } : null };
  }
  if (cmd === "get_monitor") { const id = (args as { id: number }).id; return id === 20 ? cruiseDetail : id >= 30 && id < 40 ? hotelDetail : flightDetail; }
  if (cmd === "list_standalone") return standalone;
  if (cmd === "get_settings") return { interval_hours: 2, summary_hour: 9, last_round_at: new Date(Date.now() - 30 * 60000).toISOString(), open_at_login: true, telegram_notify: true, home_airport: q.has("semorigem") ? null : "GRU" };
  if (cmd === "get_summary") return summary;
  if (cmd === "get_telegram") return telegram;
  if (cmd === "set_telegram_token") { const t = String(a.token ?? ""); Object.assign(telegram, { token_tail: t ? t.slice(-4) : null, state: t ? "ok" : "off", bot: t ? "@viagens_bot" : null, chat: null }); return null; }
  if (cmd === "clear_telegram_chat") { telegram.chat = null; return null; }
  return null;
}
