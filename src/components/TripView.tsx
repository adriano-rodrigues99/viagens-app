import { Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { refresh, type MonitorRowData, type Trip, type TripTotal as Total } from "../lib/api";
import { atualizado, intervalo } from "../lib/format";
import EmptyState from "./EmptyState";
import MonitorRow from "./MonitorRow";
import TripCover from "./TripCover";
import TripTotal from "./TripTotal";

/** Viagem aberta (com capa) ou a lista de avulsos (`trip` null). */
type At = { x: number; y: number; align?: "right"; trigger?: HTMLElement };

export default function TripView({ trip, total, rows, onOpen, onNew, onTripMenu, tripMenuOpen, onCover, onMonitorMenu }: {
  trip: Trip | null;
  total?: Total | null;
  rows: MonitorRowData[];
  onOpen: (id: number) => void;
  onNew?: (kind?: "flight" | "cruise") => void;
  onTripMenu?: (at: At) => void;
  tripMenuOpen?: boolean;
  onCover?: () => void;
  onMonitorMenu?: (id: number, at: At) => void;
}) {
  const meta = trip && [trip.starts_on && trip.ends_on ? intervalo(trip.starts_on, trip.ends_on) : null, trip.note]
    .filter(Boolean).join(" · ");
  const last = rows.map((r) => r.last_ok_at).filter((x): x is string => !!x).sort().pop();
  const down = rows.filter((r) => r.badge?.kind === "down").length;
  const up = rows.filter((r) => r.badge?.kind === "up").length;
  const [pending, setPending] = useState(false);
  const busy = pending || rows.some((r) => r.status === "loading" && !r.paused);
  const refreshAll = () => {
    setPending(true);
    refresh(rows.filter((r) => !r.paused && (!r.bought || r.bought.option_key)).map((r) => r.id)).catch(console.error).finally(() => setPending(false));
  };

  return (
    <div className="content">
      {trip ? <TripCover trip={trip} meta={meta || undefined} onChangeCover={onCover} onMenu={onTripMenu} menuOpen={tripMenuOpen} /> : <h1 className="t-trip-title">Avulsos</h1>}
      {trip && rows.length === 0 ? <EmptyState trip={trip.name} onNew={onNew} /> : (
        <>
          {trip && total && <TripTotal t={total} limit={trip.limit_total} />}
          <div className="toolbar">
            <p className="t-small muted">
              {rows.length} {rows.length === 1 ? "monitor" : "monitores"}
              {last && ` · ${atualizado(last)}`}
              {down > 0 && <> · <span className="down">{down} caiu</span></>}
              {up > 0 && <> · <span className="up">{up} subiu</span></>}
            </p>
            <button type="button" className="btn toolbar-first" onClick={() => onNew?.()}><Plus size={16} strokeWidth={1.5} aria-hidden />Monitor</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={refreshAll}>
              <RefreshCw size={16} strokeWidth={1.5} aria-hidden />Atualizar agora
            </button>
          </div>
          <div className="rows">
            {rows.map((r) => <MonitorRow key={r.id} row={r} onOpen={onOpen} onMenu={onMonitorMenu} />)}
          </div>
        </>
      )}
    </div>
  );
}
