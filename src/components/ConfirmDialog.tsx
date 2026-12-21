import { useState } from "react";
import Modal from "./Modal";

/** Confirmação de ação destrutiva: Cancelar (foco inicial) | botão de perigo. */
export default function ConfirmDialog({ title, text, action, onConfirm, onClose }: {
  title: string;
  text: string;
  action: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = () => {
    setBusy(true);
    onConfirm().then(onClose, (e) => { console.error(e); setFailed(true); setBusy(false); });
  };
  return (
    <Modal label={title} className="dialog dialog-sm" onClose={onClose}>
      <div className="dialog-form">
        <h1 className="t-title">{title}</h1>
        <p className="t-body muted">{text}</p>
        {failed && <p className="field-error" role="alert">Não deu pra apagar. Tenta de novo.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-lg" autoFocus onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-danger btn-lg" disabled={busy} onClick={go}>{action}</button>
        </div>
      </div>
    </Modal>
  );
}
