import { Minus, Plus } from "lucide-react";
import { useId } from "react";
import type { MonitorInput } from "../lib/api";
import { plural } from "../lib/format";
import { Field } from "./NewMonitorDialog";

/** Campos da aba Hospedagem do Novo monitor (canvas R3-Hosp-Novo e R3-Hosp-Estados). */
type P = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const HOTEL_TYPES = [["hotel", "Hotel"], ["pousada", "Pousada"], ["apartamento", "Apartamento"]] as const;
// Nota do Google Hotels vai de 1 a 5
export const RATINGS = [["", "Qualquer"], ["3.5", "3,5+ · bom"], ["4", "4+ · muito bom"], ["4.5", "4,5+ · excelente"]] as const;

export type HotelForm = {
  place: string; near: string; period: boolean; checkin: string; checkout: string; from: string; to: string; nights: number;
  adults: number; ages: (number | null)[]; rating: string; types: string[];
  /** só de monitor antigo: o Google Hotels não tem campo de quartos, a tela não mostra mais */ rooms?: number;
};

export function hotelInitial(p: P = {}, place = ""): HotelForm {
  return {
    place: p.place ?? place, near: p.near ?? "", period: !!p.period, checkin: p.checkin ?? "", checkout: p.checkout ?? "",
    from: p.period?.from ?? "", to: p.period?.to ?? "", nights: p.period?.nights ?? 7,
    adults: p.adults ?? 2, ages: p.children_ages ?? [], rooms: p.rooms,
    rating: p.min_rating ? String(p.min_rating) : "", types: p.types ?? [],
  };
}

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export function validateHotel(h: HotelForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!h.place.trim()) e.place = "Escreva a cidade ou o bairro.";
  if (h.period) {
    if (!h.from) e.from = "Escolha o começo do período.";
    if (!h.to) e.to = "Escolha o fim do período.";
    else if (h.from && days(h.from, h.to) < h.nights) e.to = `As ${plural(h.nights, "noite", "noites")} precisam caber dentro do período.`;
  } else {
    if (!h.checkin) e.checkin = "Escolha a entrada.";
    else if (h.checkin <= today()) e.checkin = "A entrada precisa ser depois de hoje.";
    if (!h.checkout) e.checkout = "Escolha a saída.";
    else if (h.checkin && h.checkout <= h.checkin) e.checkout = "A saída precisa ser depois da entrada.";
  }
  const missing = h.ages.findIndex((a) => a === null);
  if (missing >= 0) e.ages = `Falta a idade da criança ${missing + 1}. O preço do quarto muda com a idade.`;
  return e;
}

export function hotelInput(h: HotelForm, base: Pick<MonitorInput, "trip_id" | "limit_pp">): MonitorInput {
  const dates = h.period ? { period: { from: h.from, to: h.to, nights: h.nights } } : { checkin: h.checkin, checkout: h.checkout };
  return { ...base, kind: "hotel", title: h.place.trim(), params: {
    place: h.place.trim(), ...(h.near.trim() ? { near: h.near.trim() } : {}), ...dates, adults: h.adults, children_ages: h.ages, ...(h.rooms ? { rooms: h.rooms } : {}),
    ...(h.rating ? { min_rating: Number(h.rating) } : {}), types: h.types,
  } };
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="stepper">
        <input id={id} className="num" readOnly value={value} aria-live="polite" />
        <button type="button" aria-label={`Menos ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <Minus size={14} strokeWidth={1.5} aria-hidden /></button>
        <button type="button" aria-label={`Mais ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <Plus size={14} strokeWidth={1.5} aria-hidden /></button>
      </div>
    </div>
  );
}

const ageText = (a: number) => (a === 0 ? "menos de 1 ano" : plural(a, "ano", "anos"));

export default function HotelFields({ h, set, errors }: {
  h: HotelForm; set: (patch: Partial<HotelForm>) => void; errors: Record<string, string>;
}) {
  const n = h.checkin && h.checkout && h.checkout > h.checkin ? days(h.checkin, h.checkout) : null;
  const setAges = (ages: (number | null)[]) => set({ ages });
  return (
    <>
      <Field label="Lugar (cidade ou bairro)" error={errors.place}>
        <input className="input" placeholder="ex.: Palermo, Buenos Aires" value={h.place} autoFocus={!h.place}
          onChange={(e) => set({ place: e.target.value })} />
      </Field>
      <Field label="Perto de (opcional)">
        <input className="input" placeholder="ex.: Allianz Parque" value={h.near} onChange={(e) => set({ near: e.target.value })} />
      </Field>
      <p className="t-small muted hotel-hint">Nome de um lugar conhecido, não endereço. Busca em volta dele e mostra os km de cada hotel, em linha reta.</p>
      <div className="dates-bar">
        <span className="t-small muted">Datas</span>
        <div className="seg seg-dates hotel-dates" role="group" aria-label="Datas">
          <button type="button" aria-pressed={!h.period} onClick={() => set({ period: false })}>Datas fixas</button>
          <button type="button" aria-pressed={h.period} onClick={() => set({ period: true })}>Período</button>
        </div>
      </div>
      {h.period ? (
        <>
          <div className="field-row">
            <Field label="Entre" error={errors.from}><input className="input" type="date" value={h.from} onChange={(e) => set({ from: e.target.value })} /></Field>
            <Field label="e" error={errors.to}><input className="input" type="date" value={h.to} onChange={(e) => set({ to: e.target.value })} /></Field>
            <Field label="Noites" className="field-sm">
              <select className="input" value={h.nights} onChange={(e) => set({ nights: Number(e.target.value) })}>
                {Array.from({ length: 30 }, (_, i) => i + 1).map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </Field>
          </div>
          <p className="t-small muted hotel-hint">Procura as {plural(h.nights, "noite", "noites")} mais baratas no período (até 6 datas de entrada).</p>
        </>
      ) : (
        <div className="field-row">
          <Field label="Entrada" error={errors.checkin}><input className="input" type="date" value={h.checkin} onChange={(e) => set({ checkin: e.target.value })} /></Field>
          <Field label="Saída" error={errors.checkout}><input className="input" type="date" value={h.checkout} onChange={(e) => set({ checkout: e.target.value })} /></Field>
          <p className="hotel-nights num" aria-live="polite">{n ? plural(n, "noite", "noites") : ""}</p>
        </div>
      )}
      <div className="field-row">
        <Stepper label="Adultos" value={h.adults} min={1} max={8} onChange={(adults) => set({ adults })} />
        <Stepper label="Crianças" value={h.ages.length} min={0} max={6}
          onChange={(k) => setAges(k > h.ages.length ? [...h.ages, null] : h.ages.slice(0, k))} />
        <div className="field" aria-hidden />
      </div>
      {h.ages.length > 0 && (
        <div className="hotel-ages">
          {h.ages.map((a, i) => (
            <Field key={i} label={`Idade da criança ${i + 1}`} error={errors.ages && a === null ? " " : undefined /* a frase embaixo diz qual */}>
              <select className="input" value={a ?? ""} onChange={(e) => setAges(h.ages.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                <option value="" disabled>Escolher…</option>
                {Array.from({ length: 18 }, (_, x) => <option key={x} value={x}>{ageText(x)}</option>)}
              </select>
            </Field>
          ))}
        </div>
      )}
      {errors.ages && <p className="field-error" role="alert">{errors.ages}</p>}
    </>
  );
}

