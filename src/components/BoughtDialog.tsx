import { X } from "lucide-react";
import { useState } from "react";
import { setBought, type MonitorDetail } from "../lib/api";
import { brl, plural } from "../lib/format";
import Modal from "./Modal";
import { parseLimit } from "./NewMonitorDialog";

const hotelName = (o: MonitorDetail["options_today"][number]) => String(o.details.name ?? o.summary);
const freeCancel = (o?: MonitorDetail["options_today"][number]) =>
  Array.isArray(o?.details.rooms) && (o.details.rooms as { note?: string | null }[]).some((r) => r.note?.startsWith("Cancelamento gratuito"));

/** Marcar como comprado (ou editar a compra): valor total; na hospedagem, qual hotel e se segue de olho nele. */
export default function BoughtDialog({ detail, onClose, onSaved }: { detail: MonitorDetail; onClose: () => void; onSaved: () => void }) {
  const m = detail.monitor, b = m.bought, hotel = m.kind === "hotel";
  const opts = detail.options_today.filter((o) => o.option_key && o.price_pp !== null).sort((x, y) => x.price_pp! - y.price_pp!);
  const n = Number(m.params.adults ?? m.params.guests ?? 1) + (Array.isArray(m.params.children_ages) ? m.params.children_ages.length : 0);
  const [key, setKey] = useState(b?.option_key ?? "");
  const [paid, setPaid] = useState(b ? String(b.paid_total) : "");
  const [watch, setWatch] = useState(!!b?.option_key);
  const [error, setError] = useState<"paid" | "save" | null>(null);
  const [saving, setSaving] = useState(false);
  const title = b ? "Editar compra" : "Marcar como comprado";
  const gone = b?.option_key && !opts.some((o) => o.option_key === b.option_key) ? b.option_key : null; // reservado, mas fora da busca de hoje

  const choose = (k: string) => {
    const o = opts.find((x) => x.option_key === k);
    setKey(k);
    if (o?.price_total && !b) setPaid(String(o.price_total));
    setWatch(!!k && (k === b?.option_key || freeCancel(o)));
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const paid_total = parseLimit(paid);
    if (!paid_total) return setError("paid");
    setError(null);
    setSaving(true);
    try {
      await setBought(m.id, { paid_total, option_key: watch && key ? key : null });
      onSaved();
    } catch (x) {
      console.error(x);
      setError("save");
      setSaving(false);
    }
  };

  return (
    <Modal label={title} className="dialog" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit} noValidate>
        <div className="dialog-head">
          <h1 className="t-title">{title}</h1>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}><X size={16} strokeWidth={1.5} aria-hidden /></button>
        </div>
        <p className="t-body muted">{m.title}. {hotel ? "O valor entra no total da viagem." : "Para de buscar, e o valor entra no total da viagem."}</p>
        {hotel && (
          <div className="field">
            <label htmlFor="bought-hotel">Qual hotel você reservou</label>
            <select id="bought-hotel" className="input" value={key} onChange={(e) => choose(e.target.value)}>
              <option value="">Outro, fora da lista</option>
              {gone && <option value={gone}>{gone.split("|")[1]}</option>}
              {opts.map((o) => <option key={o.option_key} value={o.option_key!}>{hotelName(o)}{o.price_total ? ` · ${brl(o.price_total)}` : ""}</option>)}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="bought-paid">Quanto você pagou no total{n > 1 ? ` (${plural(n, "pessoa", "pessoas")})` : ""}</label>
          <input id="bought-paid" className="input num" inputMode="numeric" placeholder="R$ 1.200" value={paid} onChange={(e) => setPaid(e.target.value)}
            aria-invalid={error === "paid" || undefined} aria-describedby={error === "paid" ? "bought-paid-err" : undefined} />
          {error === "paid" && <p className="field-error" id="bought-paid-err">Escreva quanto você pagou.</p>}
        </div>
        {hotel && (
          <div>
            <label className="check">
              <input type="checkbox" checked={watch && !!key} disabled={!key} onChange={(e) => setWatch(e.target.checked)} />
              Me avisar se esse hotel ficar mais barato
            </label>
            <p className="t-small muted bought-hint">{key ? "Vale a pena se dá pra cancelar grátis e reservar de novo." : "Escolha o hotel pra eu ficar de olho nele. Sem isso, a busca para."}</p>
          </div>
        )}
        {error === "save" && <p className="field-error" role="alert">Não deu pra salvar. Tenta de novo.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-lg" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>{b ? "Salvar" : "Marcar como comprado"}</button>
        </div>
      </form>
    </Modal>
  );
}
