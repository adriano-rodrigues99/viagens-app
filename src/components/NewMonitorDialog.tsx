import { X } from "lucide-react";
import { cloneElement, useId, useState } from "react";
import { createMonitor, updateMonitor, type Kind, type Monitor, type MonitorInput, type TripItem } from "../lib/api";
import { place, type Place } from "../lib/places";
import HotelFields, { HOTEL_TYPES, RATINGS, hotelInitial, hotelInput, validateHotel, type HotelForm } from "./HotelFields";
import Modal from "./Modal";
import PlaceInput from "./PlaceInput";

/** De onde o formulário novo começa: aba, viagem, origem/destino (códigos). `toText` só para o dev abrir com a lista aberta. */
export type NewMonitorInitial = { kind?: Kind; tripId?: number | null; from?: string; to?: string; toText?: string; place?: string };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const LINES = [["msc", "MSC"], ["costa", "Costa"]] as const;
// Códigos da MSC; o worker traduz pra Costa e pula o porto onde a companhia não embarca naquele mês.
const PORTS = [["ITJ", "Itajaí"], ["CBU", "Balneário Camboriú"], ["SFS", "São Francisco do Sul"], ["PNG", "Paranaguá"],
  ["SSZ", "Santos"], ["RIO", "Rio de Janeiro"]] as const;
const DURATIONS = Array.from({ length: 19 }, (_, i) => i + 3); // 3 a 21

/** Próximos 18 meses ("2027-02"), mais o já salvo se tiver ficado para trás. Select porque o WebKit não tem input type=month. */
function months(current: string, now = new Date()): string[] {
  const out = Array.from({ length: 18 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  return current && !out.includes(current) ? [current, ...out] : out;
}

type P = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function initial(monitor?: Monitor, init: NewMonitorInitial = {}) {
  const p: P = monitor?.params ?? {};
  return {
    kind: monitor?.kind ?? init.kind ?? "flight",
    from: place(p.origin ?? init.from ?? "FLN") ?? null,
    to: (place(p.destination ?? init.to ?? "") ?? null) as Place | null,
    period: !!p.window,
    depart: p.depart ?? "", ret: p.return ?? "", flex: p.flex_days ?? 0,
    winFrom: p.window?.from ?? "", winTo: p.window?.to ?? "", durations: (p.durations ?? [6, 7, 8]) as number[],
    people: p.adults ?? 1, guests: p.guests ?? 2, // cruzeiro: cabine dupla é o padrão do worker
    lines: (p.lines ?? ["msc", "costa"]) as string[], ports: (p.ports ?? []) as string[], month: p.month ?? "",
    limit: monitor?.limit_pp != null ? String(monitor.limit_pp) : "",
    tripId: monitor ? monitor.trip_id : init.tripId ?? null,
    hotel: hotelInitial(monitor?.kind === "hotel" ? p : {}, init.place),
  };
}
type Form = ReturnType<typeof initial>;

function validate(f: Form): Record<string, string> {
  const e: Record<string, string> = {};
  if (f.kind === "hotel") return validateHotel(f.hotel);
  if (f.kind === "cruise") {
    if (!f.lines.length) e.lines = "Escolha pelo menos uma companhia";
    if (!f.ports.length) e.ports = "Escolha pelo menos um porto";
    if (!f.month) e.month = "Escolha o mês";
    return e;
  }
  if (!f.from) e.from = "Escolha a origem";
  if (!f.to) e.to = "Escolha o destino";
  if (f.period) {
    if (!f.winFrom) e.winFrom = "Escolha o começo do período";
    if (!f.winTo) e.winTo = "Escolha o fim do período";
    else if (f.winFrom && f.winTo <= f.winFrom) e.winTo = "O fim tem que ser depois do começo";
    if (!f.durations.length) e.durations = "Escolha pelo menos uma duração";
  } else {
    if (!f.depart) e.depart = "Escolha a data de ida";
    if (!f.ret) e.ret = "Escolha a data de volta";
    else if (f.depart && f.ret <= f.depart) e.ret = "A volta tem que ser depois da ida";
  }
  return e;
}

/** "R$ 1.700,50" → 1700: só a parte antes da vírgula, sem o ponto de milhar. Vazio → null. */
export const parseLimit = (s: string): number | null => Number(s.split(",")[0].replace(/\D/g, "")) || null;

const clamp = (n: unknown) => Math.min(9, Math.max(1, Math.round(Number(n)) || 1));

function toInput(f: Form): MonitorInput {
  const limit_pp = parseLimit(f.limit);
  if (f.kind === "hotel") return hotelInput(f.hotel, { trip_id: f.tripId, limit_pp });
  if (f.kind === "cruise")
    return { kind: "cruise", trip_id: f.tripId, title: `Cruzeiros ${MESES[Number(f.month.slice(5, 7)) - 1]}`, limit_pp,
      params: { lines: f.lines, ports: f.ports, month: f.month, guests: clamp(f.guests) } };
  const route = { origin: f.from!.code, destination: f.to!.code, adults: clamp(f.people) };
  return { kind: "flight", trip_id: f.tripId, title: `${f.from!.code} → ${f.to!.code}`, limit_pp,
    params: f.period ? { ...route, window: { from: f.winFrom, to: f.winTo }, durations: [...f.durations].sort((a, b) => a - b) }
      : { ...route, depart: f.depart, return: f.ret, flex_days: f.flex } };
}

/** Rótulo + campo + erro ligados por id (o erro fica fora do label para não mudar o nome acessível). */
export function Field({ label, error, className = "", children }: { label: string; error?: string; className?: string; children: React.ReactElement<P> }) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id, "aria-invalid": !!error || undefined, "aria-describedby": error?.trim() ? `${id}-err` : undefined })}
      {error?.trim() && <p className="field-error" id={`${id}-err`}>{error}</p>}
    </div>
  );
}

export function Chips<T extends string | number>({ label, options, value, onChange, error, className = "" }: {
  label: string; options: readonly (readonly [T, string])[]; value: T[]; onChange: (v: T[]) => void; error?: string; className?: string;
}) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <span id={id}>{label}</span>
      <div className="chips" role="group" aria-labelledby={id}>
        {options.map(([v, text]) => (
          <button key={v} type="button" className="chip" aria-pressed={value.includes(v)}
            onClick={() => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])}>{text}</button>
        ))}
      </div>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

export default function NewMonitorDialog({ trips, monitor, initial: init, intervalHours = 2, onClose, onSaved }: {
  trips: TripItem[];
  /** com monitor: edição */
  monitor?: Monitor;
  initial?: NewMonitorInitial;
  intervalHours?: number;
  onClose: () => void;
  onSaved: (tripId: number | null) => void;
}) {
  const [f, setF] = useState(() => initial(monitor, init));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const setHotel = (patch: Partial<HotelForm>) => setF((x) => ({ ...x, hotel: { ...x.hotel, ...patch } }));
  const hotel = f.kind === "hotel";
  const editing = !!monitor;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validate(f);
    setErrors(errs);
    if (Object.keys(errs).length || saving) return;
    const input = toInput(f);
    setSaving(true); setFailed(false);
    try {
      await (monitor ? updateMonitor({ ...input, id: monitor.id, paused: monitor.paused }) : createMonitor(input));
      onSaved(input.trip_id);
    } catch (err) {
      console.error(err);
      setFailed(true);
      setSaving(false);
    }
  };

  const tab = (k: Kind, text: string) => (
    <button type="button" aria-pressed={f.kind === k} disabled={editing && f.kind !== k} onClick={() => { set({ kind: k }); setErrors({}); }}>{text}</button>
  );
  const k = f.kind === "cruise" ? "guests" : "people";
  const people = (
    <Field label="Pessoas" className="field-sm">
      <input className="input num" type="number" min={1} max={9} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
    </Field>
  );

  const limitField = (
    <Field label={hotel ? "Me avisa abaixo de (por noite)" : "Me avisa abaixo de (por pessoa)"}>
      <input className="input num" inputMode="numeric" placeholder={hotel ? "R$ 450 · opcional" : "R$ 680 · opcional"} value={f.limit} onChange={(e) => set({ limit: e.target.value })} />
    </Field>
  );
  const tripField = (
    <Field label="Dentro da viagem">
      <select className="input" value={f.tripId ?? ""} onChange={(e) => set({ tripId: e.target.value ? Number(e.target.value) : null })}>
        {trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        <option value="">Avulso</option>
      </select>
    </Field>
  );

  return (
    <Modal label={editing ? "Editar monitor" : "Novo monitor"} className="dialog" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit} noValidate>
        <div className="dialog-head">
          <h1 className="t-title">{editing ? "Editar monitor" : "Novo monitor"}</h1>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}><X size={16} strokeWidth={1.5} aria-hidden /></button>
        </div>

        <div className="seg seg-wide">
          {tab("flight", "Passagem")}
          {tab("cruise", "Cruzeiro")}
          {tab("hotel", "Hospedagem")}
        </div>

        {hotel ? <HotelFields h={f.hotel} set={setHotel} errors={errors} /> : f.kind === "flight" ? (
          <>
            <div className="field-row">
              <PlaceInput label="De" value={f.from} onChange={(from) => set({ from })} error={errors.from} />
              <PlaceInput label="Para" value={f.to} onChange={(to) => set({ to })} error={errors.to} initialText={init?.toText} autoFocus={!f.to} />
            </div>
            <div className="dates-bar">
              <div className="seg seg-dates" role="group" aria-label="Datas">
                <button type="button" aria-pressed={!f.period} onClick={() => set({ period: false })}>Datas fixas</button>
                <button type="button" aria-pressed={f.period} onClick={() => set({ period: true })}>Período</button>
              </div>
              {!f.period && (
                <label className="flex-days">Flexível
                  <select className="input" value={f.flex} onChange={(e) => set({ flex: Number(e.target.value) })}>
                    <option value={0}>exato</option>
                    {[1, 2, 3].map((n) => <option key={n} value={n}>± {n} {n === 1 ? "dia" : "dias"}</option>)}
                  </select>
                </label>
              )}
            </div>
            {f.period ? (
              <>
                <div className="field-row">
                  <Field label="Período de" error={errors.winFrom}><input className="input" type="date" value={f.winFrom} onChange={(e) => set({ winFrom: e.target.value })} /></Field>
                  <Field label="Até" error={errors.winTo}><input className="input" type="date" value={f.winTo} onChange={(e) => set({ winTo: e.target.value })} /></Field>
                  {people}
                </div>
                <Chips label="Dias de viagem" options={DURATIONS.map((d) => [d, String(d)] as const)} value={f.durations}
                  onChange={(durations) => set({ durations })} error={errors.durations} />
              </>
            ) : (
              <div className="field-row">
                <Field label="Ida" error={errors.depart}><input className="input" type="date" value={f.depart} onChange={(e) => set({ depart: e.target.value })} /></Field>
                <Field label="Volta" error={errors.ret}><input className="input" type="date" value={f.ret} onChange={(e) => set({ ret: e.target.value })} /></Field>
                {people}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="field-row">
              <Chips label="Companhias" options={LINES} value={f.lines} onChange={(lines) => set({ lines })} error={errors.lines} />
              <Field label="Mês" error={errors.month}>
                <select className="input" value={f.month} onChange={(e) => set({ month: e.target.value })}>
                  <option value="" disabled>Escolha…</option>
                  {months(f.month).map((m) => <option key={m} value={m}>{MESES[Number(m.slice(5)) - 1]} {m.slice(0, 4)}</option>)}
                </select>
              </Field>
              {people}
            </div>
            <Chips label="Portos" options={PORTS} value={f.ports} onChange={(ports) => set({ ports })} error={errors.ports} />
          </>
        )}

        {hotel ? (
          <>
            <div className="field-row">
              {limitField}
              <Field label="Nota mínima">
                <select className="input" value={f.hotel.rating} onChange={(e) => setHotel({ rating: e.target.value })}>
                  {RATINGS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
              </Field>
            </div>
            <div className="field-row">
              <Chips label="Tipo" className="hotel-types" options={HOTEL_TYPES} value={f.hotel.types} onChange={(types) => setHotel({ types })} />
              {tripField}
            </div>
          </>
        ) : <div className="field-row">{limitField}{tripField}</div>}

        <p className="t-small muted">{hotel
          ? `Busca no Google Hotels a cada ${intervalHours} ${intervalHours === 1 ? "hora" : "horas"}. Preço por noite com taxas; o total aparece junto.`
          : `Checa a cada ${intervalHours} ${intervalHours === 1 ? "hora" : "horas"}. Só avisa quando o preço mexe.`}</p>
        {failed && <p className="field-error" role="alert">Não deu pra salvar. Tenta de novo.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-lg" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>{editing ? "Salvar" : "Salvar e buscar"}</button>
        </div>
      </form>
    </Modal>
  );
}
