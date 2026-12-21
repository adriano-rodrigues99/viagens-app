import { AlertCircle } from "lucide-react";
import { refresh, type ChangeRow, type Summary as SummaryData } from "../lib/api";
import { brl, dataCurta, plural } from "../lib/format";
import PriceBadge from "./PriceBadge";

const delta = (c: ChangeRow) => Math.abs((c.old_pp ?? 0) - (c.new_pp ?? 0));

/** "R$ 12" com 1 mudança, "maior queda R$ 79" com várias. */
function biggest(changes: ChangeRow[], kind: "down" | "up", label: string): string {
  const ds = changes.filter((c) => c.kind === kind).map(delta);
  if (!ds.length) return "";
  return ds.length === 1 ? brl(ds[0]) : `${label} ${brl(Math.max(...ds))}`;
}

function janela(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const h = `${p(now.getHours())}h${p(now.getMinutes())}`;
  const ontem = new Date(now.getTime() - 86400000);
  return `${dataCurta(`${ontem.getFullYear()}-${p(ontem.getMonth() + 1)}-${p(ontem.getDate())}`)} ${h} → hoje ${h}`;
}

/** Tela 5: o que mexeu nas últimas 24h. */
export default function Summary({ data, summaryHour, onOpen }: { data: SummaryData; summaryHour?: number; onOpen: (id: number) => void }) {
  return (
    <div className="content summary">
      <div className="summary-head">
        <div className="summary-title">
          <h1 className="t-trip-title">Últimas 24 horas</h1>
          <p className="t-body muted num">{janela()}</p>
        </div>
        {summaryHour != null && <p className="t-small muted">Resumo diário chega às {summaryHour}h</p>}
      </div>

      <div className="summary-cards">
        <div className="summary-card card-down">
          <p className="t-price num">{plural(data.down, "caiu", "caíram")}</p>
          <p className="t-small num">{biggest(data.changes, "down", "maior queda")}</p>
        </div>
        <div className="summary-card card-up">
          <p className="t-price num">{plural(data.up, "subiu", "subiram")}</p>
          <p className="t-small num">{biggest(data.changes, "up", "maior alta")}</p>
        </div>
        <div className="summary-card">
          <p className="t-price num">{plural(data.equal, "igual", "iguais")}</p>
          <p className="t-small muted">sem notificação</p>
        </div>
      </div>

      <section className="panel">
        <p className="t-caption muted panel-title-pad">O QUE MEXEU</p>
        {data.changes.length === 0 && <p className="summary-none t-body muted">Nada mexeu nas últimas 24h</p>}
        {data.changes.map((c, i) => (
          <button type="button" key={i} className="summary-row" onClick={() => onOpen(c.monitor_id)}>
            <span className="row-main">
              <span className="summary-row-title num">{c.title}</span>
              <span className="t-small row-sub">{c.subtitle}</span>
            </span>
            <PriceBadge badge={c.badge} />
            <span className="summary-row-price num">{c.new_pp != null ? brl(c.new_pp) : "sem preço"}</span>
          </button>
        ))}
      </section>

      {data.source_alerts.map((a) => (
        <section key={a} className="summary-alert" role="alert">
          <AlertCircle size={18} strokeWidth={1.5} aria-hidden />
          <p className="t-small">{a}</p>
          <button type="button" className="btn btn-sm" onClick={() => refresh().catch(console.error)}>Tentar de novo</button>
        </section>
      ))}
    </div>
  );
}
