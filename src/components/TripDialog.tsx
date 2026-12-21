import { X } from "lucide-react";
import { useState } from "react";
import { createTrip, updateTrip, type Trip } from "../lib/api";
import Modal from "./Modal";
import { parseLimit } from "./NewMonitorDialog";

/** Nova viagem; com `trip`, edita (nome, datas, nota) e oferece trocar a capa. */
export interface TripDraft { name: string; starts: string; ends: string; note: string; limit: string }

/** `draft`: o que já estava digitado (volta do seletor de capa). */
export default function TripDialog({ trip, draft, onClose, onSaved, onCover }: {
  trip?: Trip;
  draft?: TripDraft;
  onClose: () => void;
  onSaved: (id: number) => void;
  onCover?: (draft: TripDraft) => void;
}) {
  const [name, setName] = useState(draft?.name ?? trip?.name ?? "");
  const [starts, setStarts] = useState(draft?.starts ?? trip?.starts_on ?? "");
  const [ends, setEnds] = useState(draft?.ends ?? trip?.ends_on ?? "");
  const [note, setNote] = useState(draft?.note ?? trip?.note ?? "");
  const [limit, setLimit] = useState(draft?.limit ?? (trip?.limit_total ? String(trip.limit_total) : ""));
  const title = trip ? "Editar viagem" : "Nova viagem";
  const [error, setError] = useState<{ name?: string; ends?: string; save?: boolean }>({});
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = {
      name: name.trim() ? undefined : "Dê um nome pra viagem",
      ends: starts && ends && ends < starts ? "A volta tem que ser depois da ida" : undefined,
    };
    setError(err);
    if (err.name || err.ends || saving) return;
    setSaving(true);
    try {
      const input = { name: name.trim(), starts_on: starts || null, ends_on: ends || null, note: note.trim() || null, limit_total: parseLimit(limit) };
      if (trip) { await updateTrip({ ...trip, ...input }); onSaved(trip.id); }
      else onSaved(await createTrip(input));
    } catch (x) {
      console.error(x);
      setError({ save: true });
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
        <div className="field">
          <label htmlFor="trip-name">Nome</label>
          <input id="trip-name" className="input" placeholder="ESL Rio 2027" value={name} onChange={(e) => setName(e.target.value)}
            aria-invalid={!!error.name || undefined} aria-describedby={error.name ? "trip-name-err" : undefined} />
          {error.name && <p className="field-error" id="trip-name-err">{error.name}</p>}
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="trip-starts">Ida · opcional</label>
            <input id="trip-starts" className="input" type="date" value={starts} onChange={(e) => setStarts(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="trip-ends">Volta · opcional</label>
            <input id="trip-ends" className="input" type="date" value={ends} onChange={(e) => setEnds(e.target.value)}
              aria-invalid={!!error.ends || undefined} aria-describedby={error.ends ? "trip-ends-err" : undefined} />
            {error.ends && <p className="field-error" id="trip-ends-err">{error.ends}</p>}
          </div>
        </div>
        <div className="field">
          <label htmlFor="trip-note">Nota · opcional</label>
          <input id="trip-note" className="input" placeholder="4 pessoas" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="trip-limit">Me avisa quando o total ficar abaixo de · opcional</label>
          <input id="trip-limit" className="input num" inputMode="numeric" placeholder="R$ 1.200" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </div>
        {error.save && <p className="field-error" role="alert">Não deu pra salvar. Tenta de novo.</p>}
        <div className="dialog-actions">
          {onCover && <button type="button" className="btn btn-lg dialog-aside" onClick={() => onCover({ name, starts, ends, note, limit })}>Trocar capa…</button>}
          <button type="button" className="btn btn-lg" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>{trip ? "Salvar" : "Criar viagem"}</button>
        </div>
      </form>
    </Modal>
  );
}
