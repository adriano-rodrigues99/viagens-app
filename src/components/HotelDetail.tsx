import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { Badge, Change, Monitor, OfferRow } from "../lib/api";
import { brl, intervalo, plural } from "../lib/format";
import PriceBadge from "./PriceBadge";

/** Hospedagem no monitor aberto (canvas R3-Hosp-Monitor e R3-Hosp-Estados): hotéis recolhidos com faixa; abrir mostra os sites. */
type Room = { provider: string; price_night: number; note?: string | null };
const SHOWN = 6;
const DAY_MS = 86400000;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const hotelName = (o: OfferRow) => str(o.details.name) || o.option_key?.split("|")[1] || o.summary;
const nights = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
const nota = (r: unknown) => (typeof r === "number" ? `nota ${r.toFixed(1).replace(".", ",")}` : "");

function people(p: Record<string, unknown>) {
  const a = Number(p.adults ?? 2), k = Array.isArray(p.children_ages) ? p.children_ages.length : 0;
  return plural(a, "adulto", "adultos") + (k ? ` e ${plural(k, "criança", "crianças")}` : ""); // sem quartos: o Google Hotels não tem
}

/** "21 → 28/04 · 7 noites" (fixas) ou "entre 01 → 30/04 · 7 noites" (período). */
export function hotelDates(p: Record<string, unknown>) {
  const per = p.period as { from?: string; to?: string; nights?: number } | undefined;
  if (per?.from && per.to) return `entre ${intervalo(per.from, per.to)} · ${plural(Number(per.nights), "noite", "noites")}`;
  const ci = str(p.checkin), co = str(p.checkout);
  return ci && co ? `${intervalo(ci, co)} · ${plural(nights(ci, co), "noite", "noites")}` : "";
}

const km = (o: OfferRow) => (typeof o.details.distance_km === "number" ? o.details.distance_km : null);
const kmText = (d: number) => (d < 1 ? `${Math.round(d * 1000)} m` : `${String(d).replace(".", ",")} km`);

/** "21 → 28/04 · 7 noites · 2 adultos · nota 4+ · perto de Farmasi Arena" */
export function hotelSubtitle(m: Monitor) {
  const p = m.params;
  const rating = p.min_rating ? `nota ${String(p.min_rating).replace(".", ",")}+` : "";
  return [hotelDates(p), people(p), rating, str(p.near) && `perto de ${str(p.near)}`].filter(Boolean).join(" · ");
}

const rooms = (o: OfferRow): Room[] => {
  const r = Array.isArray(o.details.rooms) ? [...(o.details.rooms as Room[])].sort((a, b) => a.price_night - b.price_night) : [];
  // o preço da lista do Google pode ser menor que o de todos os sites: vira uma opção, senão a faixa não bate com as linhas
  return o.price_pp !== null && !r.some((x) => x.price_night <= o.price_pp!) ? [{ provider: "Google Hotels", price_night: o.price_pp }, ...r] : r;
};

function moved(o: OfferRow, changes: Change[], now: number): Badge | null {
  const c = changes.find((x) => x.option_key === o.option_key && now - new Date(x.at).getTime() < DAY_MS);
  if (!c || (c.kind !== "down" && c.kind !== "up")) return null;
  const d = brl(Math.abs((c.old_pp ?? 0) - (c.new_pp ?? 0)));
  return { kind: c.kind, text: c.kind === "down" ? `caiu ${d}` : `subiu ${d}` };
}

function Hotel({ o, list, period, changes, now }: { o: OfferRow; list: Room[]; period: boolean; changes: Change[]; now: number }) {
  const [open, setOpen] = useState(false);
  const name = hotelName(o);
  const n = Number(o.details.nights) || 1;
  const prices = list.map((r) => r.price_night);
  const [lo, hi] = [Math.min(...prices), Math.max(...prices)];
  const badge = moved(o, changes, now);
  const type = str(o.details.type);
  const dist = km(o);
  const meta = [type && type !== "hotel" ? type : "", nota(o.details.rating),
    period && str(o.details.checkin) ? intervalo(str(o.details.checkin), str(o.details.checkout)) : "",
    list.length > 1 ? plural(list.length, "opção", "opções") : ""].filter(Boolean).join(" · ");
  return (
    <div role="group" aria-label={name} className="ship hotel">
      <button type="button" className="ship-row hotel-row" aria-expanded={open} disabled={!list.length} onClick={() => setOpen(!open)}>
        <span className="hotel-text" title={name}><span className="ship-name">{name}</span>{meta && <span className="ship-meta"> · {meta}</span>}</span>
        <span className="hotel-km num">{dist !== null && kmText(dist)}</span>
        <span className={`ship-range num${list.length ? "" : " muted"}`}>
          {!list.length ? <span className="badge badge-sold_out">sem quarto nessas datas</span> : lo === hi ? brl(lo) : `entre ${brl(lo)} e ${brl(hi)}`}
        </span>
        {list.length > 0 ? <ChevronRight className="ship-chevron" size={16} strokeWidth={1.5} aria-hidden /> : <span />}
      </button>
      {open && list.map((r, i) => (
        <div key={i} className="option has-total">
          <span className="option-text">{r.provider}{r.note && <span className="muted"> · {r.note.replace("Cancelamento gratuito", "cancelamento grátis")}</span>}</span>
          <span className="option-badge">{i === 0 && badge && <PriceBadge badge={badge} />}</span>
          <span className="num option-price">{brl(r.price_night)}</span>
          <span className="num option-total muted">{brl(r.price_night * n)}</span>
          <span className="option-link">{o.link && <a href={o.link} target="_blank" rel="noreferrer" className="t-small">Abrir</a>}</span>
        </div>
      ))}
    </div>
  );
}

type Shown = { o: OfferRow; list: Room[] };
const low = (h: Shown) => h.list[0]?.price_night ?? Number.MAX_SAFE_INTEGER; // sem quarto vai pro fim
const rating = (h: Shown) => (typeof h.o.details.rating === "number" ? h.o.details.rating : -1);
const byNight = (a: Shown, b: Shown) => low(a) - low(b) || hotelName(a.o).localeCompare(hotelName(b.o));
const byDistance = (a: Shown, b: Shown) => (km(a.o) ?? Infinity) - (km(b.o) ?? Infinity) || byNight(a, b);
const byRating = (a: Shown, b: Shown) => rating(b) - rating(a) || byNight(a, b);
const ORDER = { price: byNight, rating: byRating, distance: byDistance };
type Sort = keyof typeof ORDER;
const freeCancel = (r: Room) => !!r.note?.startsWith("Cancelamento gratuito");
const TYPES: [string, string][] = [["hotel", "Hotel"], ["pousada", "Pousada"], ["apartamento", "Apartamento"]];

type HotelFilter = { site: string; type: string; max: string; km: string; cancel: boolean };
const NO_FILTER: HotelFilter = { site: "", type: "", max: "", km: "", cancel: false };

const typeOf = (o: OfferRow) => str(o.details.type) || "hotel";

/** Só muda o que aparece: cada hotel fica com os sites que passam; sem nenhum site, sai da lista. */
function applyFilter(opts: OfferRow[], f: HotelFilter): Shown[] {
  const max = Number(f.max), bySite = !!(f.site || max || f.cancel);
  return opts.filter((o) => (!f.type || typeOf(o) === f.type) && (!f.km || (km(o) ?? Infinity) <= Number(f.km)))
    .map((o) => ({ o, list: rooms(o).filter((r) => (!f.site || r.provider === f.site) && (!max || r.price_night <= max) && (!f.cancel || freeCancel(r))) }))
    .filter((h) => !bySite || h.list.length > 0);
}

function Filters({ opts, f, set, sort, setSort }: {
  opts: OfferRow[]; f: HotelFilter; set: (p: Partial<HotelFilter>) => void; sort: Sort; setSort: (s: Sort) => void;
}) {
  const count = new Map<string, number>();
  opts.forEach((o) => new Set(rooms(o).map((r) => r.provider)).forEach((p) => count.set(p, (count.get(p) ?? 0) + 1)));
  const sites = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p]) => p);
  const types = TYPES.filter(([t]) => opts.some((o) => typeOf(o) === t));
  const hasKm = opts.some((o) => km(o) !== null);
  const hasCancel = opts.some((o) => rooms(o).some(freeCancel));
  return (
    <div className="hotel-filters">
      <select className="input" aria-label="Site" value={f.site} onChange={(e) => set({ site: e.target.value })}>
        <option value="">Todos os sites</option>
        {sites.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      {types.length > 1 && (
        <div className="seg seg-filter" role="group" aria-label="Tipo">
          <button type="button" aria-pressed={!f.type} onClick={() => set({ type: "" })}>Todos</button>
          {types.map(([t, label]) => <button key={t} type="button" aria-pressed={f.type === t} onClick={() => set({ type: f.type === t ? "" : t })}>{label}</button>)}
        </div>
      )}
      <label className="hotel-max">
        <span className="t-small muted">até R$</span>
        <input className="input num" inputMode="numeric" aria-label="Preço máximo por noite" placeholder="—" value={f.max}
          onChange={(e) => set({ max: e.target.value.replace(/\D/g, "") })} />
        <span className="t-small muted">/noite</span>
      </label>
      {hasKm && (
        <select className="input" aria-label="Distância" value={f.km} onChange={(e) => set({ km: e.target.value })}>
          <option value="">Distância</option>
          {[1, 2, 3, 5].map((n) => <option key={n} value={n}>até {n} km</option>)}
        </select>
      )}
      {hasCancel && (
        <label className="hotel-check t-small">
          <input type="checkbox" checked={f.cancel} onChange={(e) => set({ cancel: e.target.checked })} />
          Cancelamento grátis
        </label>
      )}
      <div className="seg seg-filter" role="group" aria-label="Ordenar">
        <button type="button" aria-pressed={sort === "price"} onClick={() => setSort("price")}>Mais barato</button>
        <button type="button" aria-pressed={sort === "rating"} onClick={() => setSort("rating")}>Melhor nota</button>
        {hasKm && <button type="button" aria-pressed={sort === "distance"} onClick={() => setSort("distance")}>Mais perto</button>}
      </div>
    </div>
  );
}

export function HotelOptions({ m, opts, changes, intervalHours = 2, onEdit }: {
  m: Monitor; opts: OfferRow[]; changes: Change[]; intervalHours?: number; onEdit?: () => void;
}) {
  const [all, setAll] = useState(false);
  const [f, setF] = useState<HotelFilter>(NO_FILTER);
  const [sort, setSort] = useState<Sort>("price");
  const now = Date.now();
  const period = !!m.params.period;
  const active = !!(f.site || f.type || f.km || Number(f.max) || f.cancel);
  const shown = applyFilter(opts, f).sort(ORDER[sort]);
  const title = (
    <div className="panel-title-row">
      <p className="panel-title panel-title-pad">Opções de hoje</p>
      {opts.length > 0 && <p className="t-small muted">
        {active ? `${shown.length} de ${plural(opts.length, "hotel", "hotéis")}` : plural(opts.length, "hotel", "hotéis")} · por noite
      </p>}
    </div>
  );
  if (!opts.length) {
    const p = m.params;
    const types = Array.isArray(p.types) && p.types.length ? `só ${(p.types as string[]).join(" e ")}` : "";
    const filtros = [p.min_rating ? `Nota ${String(p.min_rating).replace(".", ",")}+` : "", types].filter(Boolean).join(" e ");
    return (
      <>
        {title}
        <div className="hotel-empty">
          <p className="hotel-empty-title">Nenhum hotel com essas condições</p>
          <p className="t-small muted">
            {[m.title, hotelDates(p), people(p)].filter(Boolean).join(", ")}.{" "}
            {filtros ? `${filtros} deixaram tudo de fora.` : "O Google Hotels não trouxe nenhum hotel."} Continua checando a cada {plural(intervalHours, "hora", "horas")}.
          </p>
          {onEdit && <button type="button" className="btn btn-sm" onClick={onEdit}>Editar filtros</button>}
        </div>
      </>
    );
  }
  const rest = shown.slice(SHOWN).filter((h) => h.list.length).map(low);
  return (
    <>
      {title}
      {opts.length > 1 && <Filters opts={opts} f={f} set={(p) => setF({ ...f, ...p })} sort={sort} setSort={setSort} />}
      {!shown.length && (
        <div className="hotel-empty">
          <p className="hotel-empty-title">Nenhum hotel com esses filtros</p>
          <p className="t-small muted">Os filtros só mudam o que aparece aqui: a busca e os avisos continuam iguais.</p>
          <button type="button" className="btn btn-sm" onClick={() => setF(NO_FILTER)}>Limpar filtros</button>
        </div>
      )}
      {(all ? shown : shown.slice(0, SHOWN)).map(({ o, list }) => (
        <Hotel key={o.option_key ?? hotelName(o)} o={o} list={list} period={period} changes={changes} now={now} />
      ))}
      {!all && shown.length > SHOWN && (
        <p className="hotel-more">
          <button type="button" className="link-btn" onClick={() => setAll(true)}>Mostrar os outros {plural(shown.length - SHOWN, "hotel", "hotéis")}</button>
          {rest.length > 0 && <span className="t-small muted num">de {brl(Math.min(...rest))} a {brl(Math.max(...rest))} /noite</span>}
        </p>
      )}
    </>
  );
}
