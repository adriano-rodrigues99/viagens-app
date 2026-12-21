// Wrappers tipados dos comandos Tauri (src-tauri/src/commands.rs). Campos em snake_case, como o serde manda.
import { convertFileSrc, invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";
import { listen as tauriListen, type EventCallback, type UnlistenFn } from "@tauri-apps/api/event";

// No `pnpm dev` aberto no navegador (fora do Tauri) usa dados de exemplo; o import some do build.
const mocked = import.meta.env.DEV && typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window);
const invoke = <T>(cmd: string, args?: InvokeArgs): Promise<T> =>
  mocked ? import("./mock").then((m) => m.mockInvoke(cmd, args) as T) : tauriInvoke<T>(cmd, args);
const listen = <T>(event: string, cb: EventCallback<T>): Promise<UnlistenFn> =>
  mocked ? Promise.resolve(() => {}) : tauriListen<T>(event, cb);

export type Kind = "flight" | "cruise" | "hotel";
export type Trend = "down" | "up" | "none";
export type ChangeKind = "first" | "down" | "up" | "sold_out" | "back";

export interface Trip {
  id: number;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
  note: string | null;
  created_at: string;
  archived_at: string | null;
  /** id da capa pronta ou `file:<caminho>`; null = capa pelo nome */
  cover?: string | null;
  /** avisa quando o total da viagem chegar aqui */
  limit_total?: number | null;
}

/** option_key: hospedagem reservada que segue vigiada */
export interface Bought { at: string; paid_total: number; option_key: string | null }

export interface Monitor {
  id: number;
  trip_id: number | null;
  kind: Kind;
  title: string;
  params: Record<string, unknown>;
  limit_pp: number | null;
  paused: boolean;
  /** só muda por setBought */
  bought?: Bought | null;
}

export interface OfferRow {
  option_key: string | null;
  price_pp: number | null;
  price_total: number | null;
  summary: string;
  details: Record<string, unknown>;
  link: string | null;
  sold_out: boolean;
}

export interface Change {
  id: number | null;
  monitor_id: number;
  check_id: number;
  option_key: string | null;
  kind: ChangeKind;
  old_pp: number | null;
  new_pp: number | null;
  at: string;
  notified_at: string | null;
}

export interface TripItem { id: number; name: string; count: number; trend: Trend }
/** count: opções com preço no cruzeiro, 1 na passagem. */
export interface MonitorItem { id: number; kind: Kind; title: string; count: number; trend: Trend; paused?: boolean; bought?: boolean }
export interface Sidebar { summary_count: number; trips: TripItem[]; standalone: MonitorItem[] }

export interface Badge { kind: "down" | "up" | "limit" | "first" | "sold_out"; text: string }

export interface MonitorRowData {
  id: number;
  kind: Kind;
  title: string;
  subtitle: string;
  price_pp: number | null;
  /** hospedagem: total da estadia (price_pp é por noite) */
  price_total?: number | null;
  badge: Badge | null;
  status: "ok" | "loading" | "error";
  error: string | null;
  last_ok_at: string | null;
  paused: boolean;
  bought?: Bought | null;
}

/** missing: tipos ainda sem preço (total incompleto) */
export interface TripTotal { total: number; parts: { kind: Kind; title: string; price: number; bought: boolean }[]; missing: Kind[] }
export interface TripView { trip: Trip; monitors: MonitorRowData[]; total?: TripTotal | null }

export interface MonitorDetail {
  monitor: Monitor;
  price: number | null;
  last_change: Change | null;
  daily: [string, number][];
  options_today: OfferRow[];
  /** mais nova primeiro */
  changes: Change[];
  checks_count: number;
  since: string | null;
  /** situação da última checagem */
  status?: "ok" | "loading" | "error";
}

export interface ChangeRow {
  monitor_id: number;
  kind: ChangeKind;
  title: string;
  subtitle: string;
  badge: Badge;
  new_pp: number | null;
  old_pp: number | null;
  at: string;
}

export interface Summary { down: number; up: number; equal: number; changes: ChangeRow[]; source_alerts: string[] }
export interface Settings {
  interval_hours: number;
  summary_hour: number;
  /** só leitura, RFC 3339 */ last_round_at?: string | null;
  open_at_login: boolean;
  /** "Mandar avisos no Telegram" */ telegram_notify?: boolean;
  /** Código do aeroporto ou cidade de origem; sugerido nos voos novos. */ home_airport?: string | null;
}
/** Estado do bot: token salvo (só os 4 últimos), conexão e conversa vinculada. */
export interface TelegramInfo {
  token_tail: string | null;
  state: "off" | "connecting" | "ok" | "invalid" | "offline";
  bot: string | null;
  /** t.me/<bot>?start=<código secreto>: só aparece enquanto nenhuma conversa está ligada. */
  link?: string | null;
  chat: string | null;
}

export type TripInput = Pick<Trip, "name"> & Partial<Pick<Trip, "starts_on" | "ends_on" | "note" | "limit_total">>;
export type MonitorInput = Omit<Monitor, "id" | "paused"> & { paused?: boolean };

export const listSidebar = () => invoke<Sidebar>("list_sidebar");
export const getTrip = (id: number) => invoke<TripView>("get_trip", { id });
export const listStandalone = () => invoke<MonitorRowData[]>("list_standalone");
export const getMonitor = (id: number) => invoke<MonitorDetail>("get_monitor", { id });
export const createTrip = (trip: TripInput) => invoke<number>("create_trip", { trip });
export const updateTrip = (trip: Trip) => invoke<void>("update_trip", { trip });
export const setTripCover = (tripId: number, preset: string) => invoke<void>("set_trip_cover", { tripId, preset });
/** Copia a foto pra pasta do app; devolve o caminho da cópia. */
export const setTripCoverPhoto = (tripId: number, path: string) => invoke<string>("set_trip_cover_photo", { tripId, path });
/** Seletor de arquivo do Mac; null se cancelar (ou fora do Tauri). */
export const pickImage = async (): Promise<string | null> => {
  if (mocked) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  return open({ multiple: false, directory: false, filters: [{ name: "Imagens", extensions: ["png", "jpg", "jpeg", "heic", "webp"] }] });
};
/** URL que o webview consegue abrir pra uma foto local (protocolo asset). */
export const photoSrc = (path: string) => (mocked ? path : convertFileSrc(path));
/** Enfileira a primeira checagem. */
export const createMonitor = (monitor: MonitorInput) => invoke<number>("create_monitor", { monitor });
export const updateMonitor = (monitor: Monitor) => invoke<void>("update_monitor", { monitor });
export const pauseMonitor = (id: number, paused: boolean) => invoke<void>("pause_monitor", { id, paused });
/** Marca como comprado; null desfaz. */
export const setBought = (id: number, bought: Omit<Bought, "at"> | null) => invoke<void>("set_bought", { id, bought });
export const archiveMonitor = (id: number) => invoke<void>("archive_monitor", { id });
/** Sem ids = todos os monitores não pausados. */
export const refresh = (ids?: number[]) => invoke<void>("refresh", { ids: ids ?? null });
export const getSummary = () => invoke<Summary>("get_summary");
export const getSettings = () => invoke<Settings>("get_settings");
export const setSettings = (settings: Settings) => invoke<void>("set_settings", { settings });
/** Mostra a janela principal e esconde o painel da barra de menu; com id, abre aquele monitor. */
export const getTelegram = () => invoke<TelegramInfo>("get_telegram");
export const setTelegramToken = (token: string) => invoke<void>("set_telegram_token", { token });
export const clearTelegramChat = () => invoke<void>("clear_telegram_chat");
export const showMain = (monitorId?: number) => invoke<void>("show_main", { monitorId: monitorId ?? null });
export const onOpenMonitor = (cb: (id: number) => void): Promise<UnlistenFn> =>
  listen<number>("open-monitor", (e) => cb(e.payload));

export const onCheckStarted = (cb: (e: { monitor_id: number }) => void): Promise<UnlistenFn> =>
  listen<{ monitor_id: number }>("check-started", (e) => cb(e.payload));
export const onCheckFinished = (cb: (e: { monitor_id: number; status: "ok" | "error" | "empty" }) => void): Promise<UnlistenFn> =>
  listen<{ monitor_id: number; status: "ok" | "error" | "empty" }>("check-finished", (e) => cb(e.payload));
export const onRoundFinished = (cb: () => void): Promise<UnlistenFn> => listen("round-finished", () => cb());
