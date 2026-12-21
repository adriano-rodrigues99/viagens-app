import { Check } from "lucide-react";
import type { Kind, TripTotal as Total } from "../lib/api";
import { brl } from "../lib/format";

const NOUN: Record<Kind, string> = { flight: "Passagem", cruise: "Cruzeiro", hotel: "Hospedagem" };
const OF: Record<Kind, string> = { flight: "da passagem", cruise: "do cruzeiro", hotel: "da hospedagem" };

/** Total da viagem: o que já foi comprado + o mais barato de cada tipo. */
export default function TripTotal({ t, limit }: { t: Total; limit?: number | null }) {
  const paid = t.parts.every((p) => p.bought) && !t.missing.length;
  return (
    <section className="panel trip-total" aria-label="Total da viagem">
      <div className="trip-total-parts">
        <p className="panel-title">Total da viagem</p>
        {t.parts.map((p, i) => (
          <p key={i} className="trip-total-part t-small">
            <span className="trip-total-name" title={p.title}>{NOUN[p.kind]} <span className="muted">· {p.title}</span></span>
            {p.bought && <span className="trip-total-paid"><Check size={12} strokeWidth={2} aria-hidden />comprado</span>}
            <span className="num">{brl(p.price)}</span>
          </p>
        ))}
        {t.missing.length > 0 && <p className="t-small muted">Falta o preço {t.missing.map((k) => OF[k]).join(" e ")}.</p>}
      </div>
      <div className="trip-total-sum">
        <p className="t-small muted">{paid ? "tudo pago" : t.missing.length ? "até agora" : "a partir de"}</p>
        <p className="detail-price-value num">{brl(t.total)}</p>
        {!!limit && !paid && <p className={`t-small num ${!t.missing.length && t.total <= limit ? "down" : "muted"}`}>
          {!t.missing.length && t.total <= limit ? `abaixo de ${brl(limit)}` : `aviso em ${brl(limit)}`}</p>}
      </div>
    </section>
  );
}
