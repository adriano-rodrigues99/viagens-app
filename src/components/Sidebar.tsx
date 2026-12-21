import { Activity, BedDouble, Clock, Plane, Search, Settings, Ship } from "lucide-react";
import type { Sidebar as SidebarData } from "../lib/api";
import type { View } from "../App";

const same = (a: View | null, b: View) => JSON.stringify(a) === JSON.stringify(b);

type At = { x: number; y: number };

export default function Sidebar({ data, view, next, onSelect, onSearch, onSettings, onTripMenu, onMonitorMenu }: {
  data: SidebarData | null;
  next?: string | null;
  view: View | null;
  onSelect: (v: View) => void;
  onSearch?: () => void;
  onSettings?: () => void;
  onTripMenu?: (id: number, at: At) => void;
  onMonitorMenu?: (id: number, at: At) => void;
}) {
  const item = (v: View, label: string, count: number, lead: React.ReactNode, menu?: (at: At) => void) => (
    <button type="button" key={JSON.stringify(v)} className="side-item" aria-current={same(view, v) || undefined} onClick={() => onSelect(v)}
      onContextMenu={menu && ((e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }); })}>
      {lead}<span className="side-label">{label}</span><span className="side-count num">{count}</span>
    </button>
  );
  return (
    <aside className="sidebar">
      <button type="button" className="side-search" aria-keyshortcuts="Meta+K" onClick={onSearch}>
        <Search size={16} strokeWidth={1.5} aria-hidden />
        <span className="side-search-text">Buscar ou criar…</span>
        <kbd>⌘K</kbd>
      </button>
      {item({ type: "summary" }, "Resumo 24h", data?.summary_count ?? 0, <Activity size={16} strokeWidth={1.5} aria-hidden />)}
      {!!data?.trips.length && <p className="side-heading t-caption">VIAGENS</p>}
      {data?.trips.map((t) => item({ type: "trip", id: t.id }, t.name, t.count, <span className={`dot dot-${t.trend}`} aria-hidden />,
        onTripMenu && ((at) => onTripMenu(t.id, at))))}
      {!!data?.standalone.length && (
        <button type="button" className="side-heading t-caption" onClick={() => onSelect({ type: "standalone" })}>AVULSOS</button>
      )}
      {data?.standalone.map((m) => {
        const Icon = m.kind === "cruise" ? Ship : m.kind === "hotel" ? BedDouble : Plane;
        return item({ type: "monitor", id: m.id }, m.title, m.count, <Icon size={16} strokeWidth={1.5} aria-hidden />,
          onMonitorMenu && ((at) => onMonitorMenu(m.id, at)));
      })}
      <div className="side-foot">
        {next && <p className="side-next"><Clock size={14} strokeWidth={1.5} aria-hidden />{next}</p>}
        {onSettings && (
          <button type="button" className="icon-btn side-gear" aria-label="Ajustes" title="Ajustes" onClick={onSettings}>
            <Settings size={16} strokeWidth={1.5} aria-hidden />
          </button>
        )}
      </div>
    </aside>
  );
}
