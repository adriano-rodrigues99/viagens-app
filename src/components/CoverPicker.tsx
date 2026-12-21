import { ImagePlus, X } from "lucide-react";
import { useState } from "react";
import { pickImage, setTripCover, setTripCoverPhoto, type Trip } from "../lib/api";
import Modal from "./Modal";
import { COVERS, CoverArt, defaultCover } from "./TripCover";

/** Grade das 6 capas prontas + foto do Mac. Salva na hora e fecha. */
export default function CoverPicker({ trip, onClose, onSaved }: { trip: Trip; onClose: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const hasPhoto = !!trip.cover?.startsWith("file:");
  const current = hasPhoto ? null : trip.cover ?? defaultCover(trip.name);
  const run = async (f: () => Promise<boolean>) => {
    setBusy(true);
    setFailed(false);
    try { if (await f()) onSaved(); } catch (e) { console.error(e); setFailed(true); } finally { setBusy(false); }
  };
  const preset = (id: string) => run(async () => { await setTripCover(trip.id, id); return true; });
  const photo = () => run(async () => {
    const path = await pickImage();
    if (!path) return false;
    await setTripCoverPhoto(trip.id, path);
    return true;
  });

  return (
    <Modal label="Trocar capa" className="dialog" onClose={onClose}>
      <div className="dialog-form">
        <div className="dialog-head">
          <h1 className="t-title">Trocar capa</h1>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}><X size={16} strokeWidth={1.5} aria-hidden /></button>
        </div>
        <div className="cover-grid">
          {COVERS.map(([id, label]) => (
            <button key={id} type="button" className="cover-choice" aria-pressed={current === id} disabled={busy} onClick={() => preset(id)}>
              <span className="cover-thumb"><CoverArt id={id} /></span>
              <span className="t-small">{label}</span>
            </button>
          ))}
        </div>
        {failed && <p className="field-error" role="alert">Não deu pra trocar a capa. Tenta de novo.</p>}
        <div className="dialog-actions">
          {hasPhoto && <button type="button" className="btn btn-lg cover-remove" disabled={busy} onClick={() => preset(defaultCover(trip.name))}>Tirar foto</button>}
          <button type="button" className="btn btn-lg" disabled={busy} onClick={photo}><ImagePlus size={16} strokeWidth={1.5} aria-hidden />Escolher foto…</button>
        </div>
      </div>
    </Modal>
  );
}
