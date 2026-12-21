import { useCallback, useEffect, useState } from "react";
import {
  archiveMonitor, getMonitor, getSettings, getSummary, getTrip, listSidebar, listStandalone, onCheckFinished, onCheckStarted, onOpenMonitor,
  onRoundFinished, pauseMonitor, refresh, setBought, updateMonitor, updateTrip,
  type Monitor, type Summary as SummaryData,
  type MonitorDetail as DetailData, type MonitorRowData, type Settings, type Sidebar as SidebarData, type Trip, type TripTotal,
} from "./lib/api";
import { proximaChecagem } from "./lib/format";
import Sidebar from "./components/Sidebar";
import TripView from "./components/TripView";
import MonitorDetail from "./components/MonitorDetail";
import EmptyState from "./components/EmptyState";
import NewMonitorDialog, { type NewMonitorInitial } from "./components/NewMonitorDialog";
import TripDialog, { type TripDraft } from "./components/TripDialog";
import CommandPalette from "./components/CommandPalette";
import Summary from "./components/Summary";
import SettingsDialog from "./components/Settings";
import Menu, { type MenuAt, type MenuItem } from "./components/Menu";
import ConfirmDialog from "./components/ConfirmDialog";
import CoverPicker from "./components/CoverPicker";
import BoughtDialog from "./components/BoughtDialog";
import "./styles/app.css";

export type View = { type: "trip"; id: number } | { type: "standalone" } | { type: "summary" } | { type: "monitor"; id: number };

type Modal = { type: "monitor"; initial?: NewMonitorInitial; monitor?: Monitor } | { type: "trip"; trip?: Trip; draft?: TripDraft } | { type: "palette"; q?: string }
  | { type: "settings" } | { type: "bought"; detail: DetailData } | { type: "cover"; trip: Trip; draft?: TripDraft }
  | { type: "confirm"; title: string; text: string; onConfirm: () => Promise<unknown> } | null;

/** Hora local no formato do banco (YYYY-MM-DDTHH:MM:SS). */
const nowLocal = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
};

/** dev: ?ajustes (Ajustes), ?novo=rio (formulário com a lista aberta), ?novo=cruzeiro, ?novo=hospedagem, ?k=floripa rio (⌘K), ?viagem (nova viagem). */
function devModal(): Modal {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(location.search);
  const novo = q.get("novo");
  if (novo === "hospedagem") return { type: "monitor", initial: { kind: "hotel", place: "Palermo, Buenos Aires", tripId: 2 } };
  if (novo !== null) return { type: "monitor", initial: novo === "cruzeiro" ? { kind: "cruise" } : { toText: novo, tripId: 1 } };
  if (q.has("ajustes")) return { type: "settings" };
  if (q.has("k")) return { type: "palette", q: q.get("k") ?? "" };
  return q.has("viagem") ? { type: "trip" } : null;
}

const firstView = (s: SidebarData): View | null =>
  s.trips.length ? { type: "trip", id: s.trips[0].id } : s.standalone.length ? { type: "standalone" } : null;

/** A viagem ou os avulsos escolhidos podem ter sumido (arquivados); aí volta para o primeiro. */
const stillThere = (v: View, s: SidebarData) =>
  v.type === "trip" ? s.trips.some((t) => t.id === v.id) : v.type === "standalone" ? s.standalone.length > 0 : true;

export default function App() {
  const [sidebar, setSidebar] = useState<SidebarData | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [chosen, setView] = useState<View | null>(() => {
    const q = new URLSearchParams(import.meta.env.DEV ? location.search : "");
    const id = Number(q.get("monitor")); // dev: ?monitor=<id> abre direto; ?resumo abre o Resumo 24h
    return id ? { type: "monitor", id } : q.has("resumo") ? { type: "summary" } : null;
  });
  const [back, setBack] = useState<View | null>(null); // de onde o monitor foi aberto
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [list, setList] = useState<{ trip: Trip | null; rows: MonitorRowData[]; total?: TripTotal | null } | null>(null);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [checking, setChecking] = useState<Set<number>>(new Set());
  const [tick, setTick] = useState(0);
  const [modal, setModal] = useState<Modal>(devModal);
  const [menu, setMenu] = useState<{ label: string; owner: string; at: MenuAt; items: MenuItem[] } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const reload = () => setTick((n) => n + 1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const k = e.key.toLowerCase();
      // ⌘K e ⌘⇧N não trocam um formulário já aberto (perderia o que foi digitado); o ⌘K pode virar Nova viagem
      if (k === "k") { e.preventDefault(); setModal((m) => m ?? { type: "palette" }); }
      else if (k === "n" && e.shiftKey) { e.preventDefault(); setModal((m) => (!m || m.type === "palette" ? { type: "trip" } : m)); }
      else if (k === "r" && !e.shiftKey) { e.preventDefault(); refresh().catch(console.error); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    // Uma rodada dispara um evento por monitor: junta tudo numa recarga só.
    let t: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(t); t = setTimeout(() => setTick((n) => n + 1), 150); };
    const offs = [
      onCheckStarted(({ monitor_id }) => setChecking((s) => new Set(s).add(monitor_id))),
      onCheckFinished(bump),
      onRoundFinished(bump),
      onOpenMonitor((id) => { setModal(null); setBack(null); setView({ type: "monitor", id }); }), // clique no painel da barra de menu
    ];
    return () => { clearTimeout(t); offs.forEach((p) => p.then((off) => off())); };
  }, []);

  useEffect(() => {
    let stale = false;
    listSidebar().then((s) => !stale && setSidebar(s)).catch(console.error);
    getSettings().then((s) => !stale && setSettings(s)).catch(console.error);
    return () => { stale = true; };
  }, [tick]);

  const ok = (v: View | null) => (v && sidebar && stillThere(v, sidebar) ? v : null);
  const monitorId = chosen?.type === "monitor" ? chosen.id : null;
  // Com um monitor aberto a lista continua sendo a de onde ele veio.
  // Origem do monitor aberto: a viagem dele (ou os avulsos), mesmo sem ter vindo de uma lista.
  const owner: View | null = detail && detail.monitor.id === monitorId
    ? detail.monitor.trip_id != null ? { type: "trip", id: detail.monitor.trip_id } : { type: "standalone" } : null;
  const view = sidebar && (monitorId !== null ? ok(owner) ?? ok(back) : ok(chosen)) || (sidebar && firstView(sidebar));
  const key = JSON.stringify(view);

  useEffect(() => {
    let stale = false;
    if (monitorId === null) { setDetail(null); return; }
    getMonitor(monitorId).then((d) => !stale && setDetail(d)).catch(console.error);
    return () => { stale = true; };
  }, [monitorId, tick]);
  useEffect(() => {
    let stale = false;
    const show = (trip: Trip | null, rows: MonitorRowData[], total?: TripTotal | null) => {
      if (stale) return;
      setList({ trip, rows, total });
      setChecking(new Set());
    };
    if (view?.type === "trip") getTrip(view.id).then((t) => show(t.trip, t.monitors, t.total)).catch(console.error);
    else if (view?.type === "standalone") listStandalone().then((rows) => show(null, rows)).catch(console.error);
    else setList(null);
    if (view?.type === "summary") getSummary().then((s) => !stale && setSummary(s)).catch(console.error);
    return () => { stale = true; };
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const empty = sidebar && !sidebar.trips.length && !sidebar.standalone.length;
  const rows = list?.rows.map((r) => (checking.has(r.id) ? { ...r, status: "loading" as const } : r));
  const next = settings && proximaChecagem(settings.last_round_at, settings.interval_hours);
  const open = (v: View) => { setBack(null); setView(v); };
  const newMonitor = (initial: NewMonitorInitial = {}) =>
    setModal({ type: "monitor", initial: { tripId: view?.type === "trip" ? view.id : null, from: settings?.home_airport ?? undefined, ...initial } });

  // ---- menus da viagem e do monitor (⋯ e botão direito) ----
  const fail = (e: unknown) => console.error(e);
  const withTrip = (id: number, f: (t: Trip) => void) => {
    if (list?.trip?.id === id) f(list.trip);
    else getTrip(id).then((v) => f(v.trip)).catch(fail);
  };
  /** Apagou o que estava aberto: volta pra primeira viagem, avulsos ou vazio. */
  const leaveIf = (gone: boolean) => { if (gone) { setBack(null); setView(null); } };
  const deleteTrip = (t: Trip) => {
    const n = sidebar?.trips.find((x) => x.id === t.id)?.count ?? 0;
    setModal({
      type: "confirm", title: `Apagar ${t.name}?`,
      text: n === 0 ? "Ela some da lista." : n === 1 ? "O monitor dela para de buscar." : `Os ${n} monitores dela param de buscar.`,
      onConfirm: () => updateTrip({ ...t, archived_at: nowLocal() }).then(() => {
        leaveIf((view?.type === "trip" && view.id === t.id) || detail?.monitor.trip_id === t.id);
        reload();
      }),
    });
  };
  /** Abre o menu; o mesmo ⋯ clicado de novo fecha. */
  const showMenu = (m: NonNullable<typeof menu>) =>
    setMenu((cur) => (m.at.trigger && cur?.at.trigger === m.at.trigger ? null : m));
  const tripMenu = (id: number, at: MenuAt) => showMenu({
    label: "Viagem", owner: `trip:${id}`, at, items: [
      { label: "Editar viagem", onSelect: () => withTrip(id, (trip) => setModal({ type: "trip", trip })) },
      { label: "Trocar capa", onSelect: () => withTrip(id, (trip) => setModal({ type: "cover", trip })) },
      { label: "Apagar viagem", danger: true, onSelect: () => withTrip(id, deleteTrip) },
    ],
  });
  const monitorMenu = (id: number, at: MenuAt) => {
    const listed = list?.rows.find((r) => r.id === id);
    const solo = sidebar?.standalone.find((m) => m.id === id);
    const m = detail?.monitor.id === id ? { title: detail.monitor.title, paused: detail.monitor.paused, trip: detail.monitor.trip_id, bought: !!detail.monitor.bought }
      : listed ? { title: listed.title, paused: listed.paused, trip: list!.trip?.id ?? null, bought: !!listed.bought }
      : solo ? { title: solo.title, paused: !!solo.paused, trip: null, bought: !!solo.bought } : null;
    if (!m) return;
    const move = (trip_id: number | null) =>
      getMonitor(id).then((d) => updateMonitor({ ...d.monitor, trip_id })).then(reload, fail); // params iguais: a base fica
    const targets: MenuItem[] = [
      ...(sidebar?.trips ?? []).filter((t) => t.id !== m.trip).map((t) => ({ label: t.name, onSelect: () => move(t.id) })),
      ...(m.trip !== null ? [{ label: "Avulso", onSelect: () => move(null) }] : []),
    ];
    showMenu({
      label: "Monitor", owner: `monitor:${id}`, at, items: [
        { label: m.bought ? "Editar compra" : "Marcar como comprado", onSelect: () => getMonitor(id).then((d) => setModal({ type: "bought", detail: d }), fail) },
        ...(m.bought ? [{ label: "Desfazer compra", onSelect: () => setBought(id, null).then(reload, fail) }] : []),
        { label: m.paused ? "Retomar buscas" : "Pausar buscas", onSelect: () => pauseMonitor(id, !m.paused).then(reload, fail) },
        ...(targets.length ? [{ label: "Mover pra viagem…", onSelect: () => setMenu({ label: "Mover pra viagem", owner: `monitor:${id}`, at, items: targets }) }] : []),
        { label: "Apagar monitor", danger: true, onSelect: () => setModal({
          type: "confirm", title: `Apagar ${m.title}?`, text: "Para de buscar e some da lista. O histórico fica guardado.",
          onConfirm: () => archiveMonitor(id).then(() => { leaveIf(monitorId === id); reload(); }),
        }) },
      ],
    });
  };

  return (
    <div className="app">
      <Sidebar data={sidebar} view={view} next={next} onSelect={open} onSearch={() => setModal({ type: "palette" })}
        onSettings={settings ? () => setModal({ type: "settings" }) : undefined} onTripMenu={tripMenu} onMonitorMenu={monitorMenu} />
      <main className={`main${monitorId !== null ? " main-detail" : ""}`}>
        {monitorId !== null ? detail && detail.monitor.id === monitorId && (
          <MonitorDetail key={detail.monitor.id} menuOpen={menu?.owner === `monitor:${monitorId}` && !!menu.at.trigger} detail={checking.has(monitorId) ? { ...detail, status: "loading" } : detail} backLabel={(view?.type === "trip" && sidebar?.trips.find((t) => t.id === view.id)?.name) || "Avulsos"} onBack={() => setView(view)}
            onEdit={() => setModal({ type: "monitor", monitor: detail.monitor })} onMenu={(at) => monitorMenu(monitorId, at)} intervalHours={settings?.interval_hours} />
        ) : empty ? <div className="content content-empty"><EmptyState onNew={(kind) => newMonitor({ kind })} /></div>
          : view?.type === "summary" ? summary && <Summary data={summary} summaryHour={settings?.summary_hour}
            onOpen={(id) => { setBack(view); setView({ type: "monitor", id }); }} />
          : list && rows && <TripView trip={list.trip} total={list.total} rows={rows} onOpen={(id) => { setBack(view); setView({ type: "monitor", id }); }}
            onNew={(kind) => newMonitor({ kind })} onMonitorMenu={monitorMenu}
            onTripMenu={list.trip ? (at) => tripMenu(list.trip!.id, at) : undefined}
            tripMenuOpen={!!list.trip && menu?.owner === `trip:${list.trip.id}` && !!menu.at.trigger}
            onCover={list.trip ? () => setModal({ type: "cover", trip: list.trip! }) : undefined} />}
      </main>
      {modal?.type === "monitor" && (
        <NewMonitorDialog
          trips={sidebar?.trips ?? []} monitor={modal.monitor} initial={modal.initial} intervalHours={settings?.interval_hours}
          onClose={() => setModal(null)}
          onSaved={(tripId) => {
            setModal(null);
            // criou: vai para a lista onde ele mora (o backend já enfileirou a 1ª checagem); editou: fica no monitor
            if (!modal.monitor) open(tripId != null ? { type: "trip", id: tripId } : { type: "standalone" });
            reload();
          }}
        />
      )}
      {modal?.type === "trip" && (
        <TripDialog trip={modal.trip} draft={modal.draft} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); open({ type: "trip", id }); reload(); }}
          onCover={modal.trip && ((draft) => setModal({ type: "cover", trip: modal.trip!, draft }))} />
      )}
      {modal?.type === "cover" && (
        // aberto de dentro de Editar viagem: volta pro diálogo com o que já estava digitado
        <CoverPicker trip={modal.trip} onClose={() => setModal(modal.draft ? { type: "trip", trip: modal.trip, draft: modal.draft } : null)}
          onSaved={() => { setModal(modal.draft ? { type: "trip", trip: modal.trip, draft: modal.draft } : null); reload(); }} />
      )}
      {modal?.type === "bought" && (
        <BoughtDialog detail={modal.detail} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />
      )}
      {modal?.type === "confirm" && (
        <ConfirmDialog title={modal.title} text={modal.text} action="Apagar" onConfirm={modal.onConfirm} onClose={() => setModal(null)} />
      )}
      {menu && <Menu key={menu.label} label={menu.label} at={menu.at} items={menu.items} onClose={closeMenu} />}
      {modal?.type === "settings" && settings && (
        <SettingsDialog initial={settings} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />
      )}
      {modal?.type === "palette" && (
        <CommandPalette
          sidebar={sidebar} home={settings?.home_airport} initialQuery={modal.q} onClose={() => setModal(null)}
          onCreate={newMonitor}
          onOpen={(id) => { setModal(null); setBack(view); setView({ type: "monitor", id }); }}
          onRefreshAll={() => { setModal(null); refresh().catch(console.error); }}
          onNewTrip={() => setModal({ type: "trip" })}
        />
      )}
    </div>
  );
}
