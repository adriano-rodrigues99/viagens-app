import { ChevronDown, ChevronLeft, ChevronRight, Ellipsis, RefreshCw } from "lucide-react";
import { Fragment, useState } from "react";
import { refresh, type Badge, type Change, type MonitorDetail as Detail, type OfferRow } from "../lib/api";
import { brl, dataCurta, deQuando, plural } from "../lib/format";
import CruiseRoute from "./CruiseRoute";
import { HotelOptions, hotelSubtitle } from "./HotelDetail";
import PriceBadge from "./PriceBadge";
import PriceChart from "./PriceChart";

const RANGES = [[7, "7 dias"], [30, "30 dias"], [0, "Tudo"]] as const;
const DAY_MS = 86400000;

const shipOf = (o: OfferRow) =>
  (typeof o.details.ship === "string" && o.details.ship) || o.option_key?.split("|")[1] || "Outras opções";

/** Mudança mais recente da opção nas últimas 24h, se foi caiu/subiu/voltou. */
function moved(key: string | null, changes: Change[], now: number): Change | null {
  const c = key ? changes.filter((x) => x.option_key === key && now - new Date(x.at).getTime() < DAY_MS)
    .reduce<Change | null>((a, x) => (!a || x.at > a.at ? x : a), null) : null;
  return c && (c.kind === "down" || c.kind === "up" || c.kind === "back") ? c : null;
}

function optionBadge(c: Change | null): Badge | null {
  if (!c) return null;
  const delta = brl(Math.abs((c.old_pp ?? 0) - (c.new_pp ?? 0)));
  return c.kind === "down" ? { kind: "down", text: `caiu ${delta}` } : c.kind === "up" ? { kind: "up", text: `subiu ${delta}` }
    : { kind: "first", text: "voltou" };
}

/** Esgotadas por último; entre as com preço, mais barata primeiro. */
const byPrice = (a: OfferRow, b: OfferRow) => (a.price_pp ?? Infinity) - (b.price_pp ?? Infinity);

/** "Varanda · 14/02": cabine e embarque do details, senão do option_key (line|ship|cabin|embark). */
function cabinLabel(o: OfferRow) {
  const [, , cab, embark] = o.option_key?.split("|") ?? [];
  const c = (typeof o.details.cabin === "string" && o.details.cabin) || cab || o.summary;
  const e = (typeof o.details.embark === "string" && o.details.embark) || embark;
  return e ? `${c} · ${dataCurta(e)}` : c;
}

function Option({ o, label, badge, route }: { o: OfferRow; label: string; badge: Badge | null; route?: { open: boolean; toggle: () => void } }) {
  return (
    <div className={route ? "option has-route" : "option"}>
      <span className="option-text">{label}</span>
      {route && (
        <button type="button" className="option-route" aria-expanded={route.open} onClick={route.toggle}>
          {route.open ? "Ocultar roteiro" : "Ver roteiro"}<ChevronDown size={12} strokeWidth={1.5} aria-hidden />
        </button>
      )}
      <span className="option-badge">
        {o.sold_out ? <span className="badge badge-sold_out">esgotado</span> : badge && <PriceBadge badge={badge} />}
      </span>
      <span className="num option-price">{o.price_pp !== null && !o.sold_out ? brl(o.price_pp) : ""}</span>
      <span className="option-link">{o.link && !o.sold_out && <a href={o.link} target="_blank" rel="noreferrer" className="t-small">Abrir</a>}</span>
    </div>
  );
}

function Ship({ ship, list, changes, now }: { ship: string; list: OfferRow[]; changes: Change[]; now: number }) {
  const [open, setOpen] = useState(false);
  const [routeOf, setRouteOf] = useState<string | null>(null);
  const priced = list.filter((o) => !o.sold_out && o.price_pp !== null).map((o) => o.price_pp!);
  const sold = list.filter((o) => o.sold_out).length;
  const [lo, hi] = [Math.min(...priced), Math.max(...priced)];
  const range = !priced.length ? "tudo esgotado" : lo === hi ? brl(lo) : `entre ${brl(lo)} e ${brl(hi)}`;
  const moves = list.map((o) => moved(o.option_key, changes, now)?.kind);
  const n = (k: string) => moves.filter((x) => x === k).length;
  const signal = [
    n("down") && `↓ ${plural(n("down"), "caiu", "caíram")}`,
    n("up") && `↑ ${plural(n("up"), "subiu", "subiram")}`,
    n("back") && plural(n("back"), "voltou", "voltaram"),
  ].filter(Boolean).join(" · ");
  return (
    <div role="group" aria-label={ship} className="ship">
      <button type="button" className="ship-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ship-text">
          <span className="ship-name">{ship}</span>
          <span className="ship-sub">
            <span className="ship-meta">{plural(list.length, "opção", "opções")}{sold > 0 && `, ${plural(sold, "esgotada", "esgotadas")}`}</span>
            {signal && <span className={`ship-signal num${n("down") ? " down" : n("up") ? " up" : ""}`}>{signal}</span>}
          </span>
        </span>
        <span className={`ship-range num${priced.length ? "" : " muted"}`}>{range}</span>
        <ChevronRight className="ship-chevron" size={16} strokeWidth={1.5} aria-hidden />
      </button>
      {open && [...list].sort(byPrice).map((o, i) => {
        const k = o.option_key ?? String(i);
        return (
          <Fragment key={k}>
            <Option o={o} label={cabinLabel(o)} badge={optionBadge(moved(o.option_key, changes, now))}
              route={{ open: routeOf === k, toggle: () => setRouteOf(routeOf === k ? null : k) }} />
            {routeOf === k && <CruiseRoute o={o} ship={ship} />}
          </Fragment>
        );
      })}
    </div>
  );
}

const airline = (o?: OfferRow) => {
  const a = o?.details.airline, n = Number(o?.details.stops);
  return typeof a === "string" && a && Number.isFinite(n) ? `${a} ${n === 0 ? "direto" : n === 1 ? "1 parada" : `${n} paradas`}` : "";
};

const desde = (at: string, now = new Date()) => {
  const d = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((d(now) - d(new Date(at))) / DAY_MS);
  return n === 0 ? "hoje" : n === 1 ? "ontem" : dataCurta(at.slice(0, 10));
};

function ChangeCard({ c, cruise, hotel, offers, latest }: { c: Change; cruise: boolean; hotel?: boolean; offers: OfferRow[]; latest: boolean }) {
  const [, ship, , embark] = c.option_key?.split("|") ?? [];
  const cheapest = [...offers].filter((o) => o.price_pp !== null).sort(byPrice)[0];
  const where = hotel ? ship ?? "" : cruise ? (ship ? [ship, embark && dataCurta(embark)].filter(Boolean).join(" ") : "")
    : airline(offers.find((o) => c.option_key && o.option_key === c.option_key) ?? (latest ? cheapest : undefined));
  const when = deQuando(c.at).replace(/^de /, "");
  const unit = hotel ? " /noite" : "";
  const text = (c.kind === "down" || c.kind === "up" ? `${c.kind === "down" ? "↓" : "↑"} ${brl(c.old_pp ?? 0)} → ${brl(c.new_pp ?? 0)}`
    : c.kind === "sold_out" ? "esgotou" : `${c.kind === "back" ? "voltou" : "opção nova"} ${brl(c.new_pp ?? 0)}`) + (c.kind === "sold_out" ? "" : unit);
  return (
    <div className="change-card">
      <p className={`num change-text${c.kind === "down" ? " down" : c.kind === "up" ? " up" : ""}`}>{text}</p>
      <p className="change-sub">{[when, where].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

/** Primeira busca: as First pré-notificadas (notified_at = at) da mesma checagem viram um cartão só. */
function FirstSearch({ list }: { list: Change[] }) {
  const pps = list.map((c) => c.new_pp).filter((x): x is number => x !== null);
  const [lo, hi] = [Math.min(...pps), Math.max(...pps)];
  const what = list.length === 1 ? (pps.length ? brl(lo) : "") : `${plural(list.length, "opção", "opções")}${pps.length ? lo === hi ? `, ${brl(lo)}` : `, de ${brl(lo)} a ${brl(hi)}` : ""}`;
  return (
    <div className="change-card">
      <p className="change-text">Primeira busca</p>
      <p className="change-sub num">{[deQuando(list[0].at).replace(/^de /, ""), what].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

type Item = { first: Change[] } | { change: Change };
const SHOWN = 8;

function changeItems(changes: Change[]): Item[] {
  const items: Item[] = [];
  const groups = new Map<number, Change[]>();
  for (const c of changes) {
    if (c.kind === "first" && c.notified_at !== null && c.notified_at === c.at) {
      const g = groups.get(c.check_id);
      if (g) { g.push(c); continue; }
      groups.set(c.check_id, [c]);
      items.push({ first: groups.get(c.check_id)! });
    } else items.push({ change: c });
  }
  return items;
}

export default function MonitorDetail({ detail, backLabel, onBack, onEdit, onMenu, menuOpen, intervalHours }: {
  detail: Detail;
  backLabel: string;
  onBack: () => void;
  onEdit?: () => void;
  /** "⋯" ao lado de Editar: abre o menu do monitor na posição dada */
  onMenu?: (at: { x: number; y: number; align: "right"; trigger: HTMLElement }) => void;
  /** o menu deste ⋯ está aberto */
  menuOpen?: boolean;
  intervalHours?: number;
}) {
  const { monitor: m, price, last_change: lc, daily, options_today: opts, changes } = detail;
  const [range, setRange] = useState<7 | 30 | 0>(30);
  const [pending, setPending] = useState(false);
  const [all, setAll] = useState(false);
  const cruise = m.kind === "cruise";
  const hotel = m.kind === "hotel";
  const now = Date.now();

  const best = [...opts].sort(byPrice)[0];
  const items = changeItems(changes);
  const searching = detail.status === "loading" && price === null;
  const subtitle = hotel ? hotelSubtitle(m) : cruise ? `${opts.filter((o) => !o.sold_out).length} opções com preço`
    : best?.details.depart && best.details.return ? `ida ${dataCurta(String(best.details.depart))}, volta ${dataCurta(String(best.details.return))}` : "";
  const headDelta = lc && (lc.kind === "down" || lc.kind === "up")
    ? `${lc.kind === "down" ? "↓ caiu" : "↑ subiu"} ${brl(Math.abs((lc.old_pp ?? 0) - (lc.new_pp ?? 0)))}${hotel ? "" : ` desde ${desde(lc.at)}`}` : null;
  const b = m.bought;
  const booked = b?.option_key ? opts.find((o) => o.option_key === b.option_key) : undefined;
  const stopped = m.paused || (!!b && !b.option_key);
  const total = hotel ? best?.price_total ?? null : null;

  const groups = new Map<string, OfferRow[]>();
  if (cruise) for (const o of opts) groups.set(shipOf(o), [...(groups.get(shipOf(o)) ?? []), o]);
  const cheapestOf = (l: OfferRow[]) => Math.min(...l.map((o) => (o.sold_out ? Infinity : o.price_pp ?? Infinity)));
  // todo esgotado = Infinity: empate (Infinity - Infinity é NaN) resolve pelo nome
  const ships = [...groups].sort(([na, a], [nb, b]) => (cheapestOf(a) - cheapestOf(b) || 0) || na.localeCompare(nb));

  const doRefresh = () => { setPending(true); refresh([m.id]).catch(console.error).finally(() => setPending(false)); };
  const gap = price !== null && m.limit_pp ? price - m.limit_pp : null;

  return (
    <div className="detail">
      <header className="detail-bar">
        <button type="button" className="detail-back" onClick={onBack}><ChevronLeft size={16} strokeWidth={1.5} aria-hidden />{backLabel}</button>
        {onEdit && <button type="button" className="btn" onClick={onEdit}>Editar</button>}
        {onMenu && (
          <button type="button" className="btn btn-icon" aria-label="Mais ações" aria-haspopup="menu" aria-expanded={!!menuOpen}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu({ x: r.right, y: r.bottom + 4, align: "right", trigger: e.currentTarget }); }}>
            <Ellipsis size={16} strokeWidth={1.5} aria-hidden />
          </button>
        )}
        <button type="button" className="btn btn-primary" disabled={pending || stopped} title={m.paused ? "Pausado: retome as buscas pra atualizar" : stopped ? "Já comprado: não busca mais" : undefined} onClick={doRefresh}>
          <RefreshCw size={16} strokeWidth={1.5} aria-hidden />Atualizar agora
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-main">
          <div className="detail-head">
            <div className="detail-title">
              <h1 className={`num ${cruise || hotel ? "t-trip-title-sm" : "t-route"}`} title={m.title}>{m.title}</h1>
              {subtitle && <p className="t-body muted">{subtitle}</p>}
            </div>
            <div className="detail-price">
              {b ? (
                <>
                  <p className="num detail-price-value">{brl(b.paid_total)}</p>
                  <p className="detail-total">comprado em {dataCurta(b.at.slice(0, 10))}</p>
                </>
              ) : searching
                ? <p className="detail-searching"><RefreshCw className="spin" size={16} strokeWidth={1.5} aria-hidden />buscando…</p>
                : <p className="num detail-price-value">{price === null ? "sem preço" : brl(price)}{hotel && price !== null && <span className="detail-unit">/noite</span>}</p>}
              {b ? null : hotel && total !== null
                ? <p className="num detail-total">{brl(total)} no total{headDelta && <> · <span className={`detail-delta ${lc!.kind}`}>{headDelta}</span></>}</p>
                : headDelta && <p className={`num detail-delta ${lc!.kind}`}>{headDelta}</p>}
            </div>
          </div>

          {b?.option_key && (
            <section className="panel booked">
              <p className="panel-title">De olho na sua reserva: {b.option_key.split("|")[1]}</p>
              <p className={`t-small num ${booked?.price_total && booked.price_total < b.paid_total ? "down" : "muted"}`}>
                {!booked?.price_total ? "Não apareceu na última busca. Continuo procurando."
                  : booked.price_total < b.paid_total ? `Agora sai ${brl(booked.price_total)}: ${brl(b.paid_total - booked.price_total)} mais barato. Se der pra cancelar grátis, reserve de novo.`
                  : `Agora sai ${brl(booked.price_total)}. Aviso se ficar abaixo do que você pagou.`}
              </p>
            </section>
          )}
          <section className="panel chart-panel">
            <div className="panel-head">
              <p className="panel-title">{hotel ? "Menor preço por noite" : "Menor preço por dia"}</p>
              <div className="seg">
                {RANGES.map(([r, t]) => (
                  <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{t}</button>
                ))}
              </div>
            </div>
            <PriceChart points={daily} limit={m.limit_pp} range={range} />
          </section>

          <section className="panel options-panel">
            {!hotel && <p className="panel-title panel-title-pad">Opções de hoje</p>}
            {hotel ? <HotelOptions m={m} opts={opts} changes={changes} intervalHours={intervalHours} onEdit={onEdit} />
              : cruise ? ships.map(([ship, list]) => <Ship key={ship} ship={ship} list={list} changes={changes} now={now} />)
              : [...opts].sort(byPrice).map((o, i) => <Option key={o.option_key ?? i} o={o} label={o.summary} badge={null} />)}
          </section>
        </div>

        <aside className="detail-side">
          <p className="t-caption muted side-title">MUDANÇAS</p>
          {!items.length && <p className="t-small muted">Nenhuma mudança ainda.</p>}
          {(all ? items : items.slice(0, SHOWN)).map((it, i) => "first" in it
            ? <FirstSearch key={`f${it.first[0].check_id}`} list={it.first} />
            : <ChangeCard key={it.change.id ?? i} c={it.change} cruise={cruise} hotel={hotel} offers={opts} latest={it.change === changes[0]} />)}
          {!all && items.length > SHOWN && (
            <button type="button" className="btn btn-sm side-more" onClick={() => setAll(true)}>Ver todas ({items.length})</button>
          )}
          <p className="t-small muted side-note">
            Checagens sem mudança não aparecem aqui. {plural(detail.checks_count, "checagem", "checagens")}{detail.since && ` desde ${dataCurta(detail.since.slice(0, 10))}`}.
          </p>
          {!!m.limit_pp && !b && (
            <div className="limit-box">
              <p className="limit-title">Aviso abaixo de {brl(m.limit_pp)}{hotel && " por noite"}</p>
              <p className="t-small muted">
                {gap !== null && gap > 0 ? `Faltam ${brl(gap)}. ` : gap !== null ? (hotel ? `Já está abaixo: ${brl(price!)}. ` : "Já está abaixo do limite. ") : ""}Notifica toda vez que o preço mexer.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
