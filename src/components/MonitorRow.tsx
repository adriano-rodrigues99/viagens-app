import { RefreshCw } from "lucide-react";
import { refresh, type MonitorRowData } from "../lib/api";
import { brl, deQuando } from "../lib/format";
import PriceBadge from "./PriceBadge";
import PriceSwap from "./PriceSwap";

export default function MonitorRow({ row, onOpen, onMenu }: {
  row: MonitorRowData;
  onOpen?: (id: number) => void;
  /** botão direito: menu do monitor */
  onMenu?: (id: number, at: { x: number; y: number }) => void;
}) {
  const loading = row.status === "loading" && !row.paused; // pausado não busca: nada de spinner
  const error = row.status === "error";
  const sub = loading
    ? `${row.subtitle.split(" · ")[0]} · ${row.kind === "flight" ? "buscando no Google Flights…" : row.kind === "hotel" ? "buscando no Google Hotels…" : "buscando…"}`
    : error ? row.error ?? "Não deu pra buscar agora." : row.subtitle;
  const bought = row.bought;
  const caption = bought ? "pago no total" : row.price_pp === null
    ? row.badge?.kind === "sold_out" ? "avisa se voltar" : ""
    : loading ? "preço anterior"
    : error ? (row.last_ok_at ? deQuando(row.last_ok_at) : "")
    : row.kind === "hotel" ? "por noite" : "por pessoa";

  return (
    <div className={`monitor-row${row.paused ? " monitor-row-paused" : ""}`} aria-busy={loading}
      onContextMenu={onMenu && ((e) => { e.preventDefault(); onMenu(row.id, { x: e.clientX, y: e.clientY }); })}>
      <div className="row-main">
        <button type="button" className={`row-open ${row.kind === "flight" ? "t-price route num" : "t-title"}`} title={row.title} onClick={() => onOpen?.(row.id)}>
          {row.title}
        </button>
        <p className={`t-small row-sub${error ? " row-error" : ""}`} role={error ? "alert" : undefined} title={sub}>{sub}</p>
      </div>
      {loading && <RefreshCw className="spin" size={16} strokeWidth={1.5} role="img" aria-label="Atualizando" />}
      {error && !row.paused && <button type="button" className="btn btn-sm row-retry" onClick={() => refresh([row.id])}>Tentar agora</button>}
      {bought && <span className="badge badge-bought">comprado</span>}
      {row.paused ? <span className="badge badge-paused">pausado</span> : !loading && !error && row.badge && <PriceBadge badge={row.badge} />}
      <div className="row-price">
        {bought ? <p className="t-price num">{brl(bought.paid_total)}</p> : row.price_pp === null
          ? <p className="t-price-sm muted">sem preço</p>
          : <p className={`t-price num${loading ? " muted" : ""}`}><PriceSwap value={row.price_pp} /></p>}
        <p className="row-caption">{caption}</p>
        {row.kind === "hotel" && !!row.price_total && !loading && !error && <p className="row-caption num">{brl(row.price_total)} no total</p>}
      </div>
    </div>
  );
}
