import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { clearTelegramChat, getTelegram, setSettings, setTelegramToken, type Settings as SettingsData, type TelegramInfo } from "../lib/api";
import { place } from "../lib/places";
import Modal from "./Modal";
import PlaceInput from "./PlaceInput";

const INTERVALS = [1, 2, 4, 6];

export default function Settings({ initial, onClose, onSaved }: { initial: SettingsData; onClose: () => void; onSaved: () => void }) {
  const [s, set] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const intervals = INTERVALS.includes(s.interval_hours) ? INTERVALS : [...INTERVALS, s.interval_hours].sort((a, b) => a - b);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await setSettings(s);
      onSaved();
    } catch (x) {
      console.error(x);
      setError(true);
      setSaving(false);
    }
  };

  return (
    <Modal label="Ajustes" className="dialog dialog-sm" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <div className="dialog-head">
          <h1 className="t-title">Ajustes</h1>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}><X size={16} strokeWidth={1.5} aria-hidden /></button>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="set-interval">Checar preços a cada</label>
            <select id="set-interval" className="input" value={s.interval_hours} onChange={(e) => set({ ...s, interval_hours: Number(e.target.value) })}>
              {intervals.map((h) => <option key={h} value={h}>{h}h</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="set-hour">Resumo diário às</label>
            <select id="set-hour" className="input" value={s.summary_hour} onChange={(e) => set({ ...s, summary_hour: Number(e.target.value) })}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}h</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <PlaceInput label="Aeroporto de origem" value={place(s.home_airport ?? "") ?? null}
            onChange={(p) => set({ ...s, home_airport: p?.code ?? null })} />
          <p className="t-small muted">Já vem preenchido nos voos novos. Com ele, dá pra digitar só o destino no ⌘K e no /novo do Telegram.</p>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.open_at_login} onChange={(e) => set({ ...s, open_at_login: e.target.checked })} />
          Abrir quando eu ligar o Mac
        </label>
        <Telegram notify={s.telegram_notify ?? true} onNotify={(telegram_notify) => set({ ...s, telegram_notify })} />
        {error && <p className="field-error" role="alert">Não deu pra salvar. Tenta de novo.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-lg" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>Salvar</button>
        </div>
      </form>
    </Modal>
  );
}

const STATE: Record<TelegramInfo["state"], string> = {
  off: "Desligado", connecting: "Conectando…", ok: "", invalid: "Token inválido", offline: "Sem conexão com o Telegram. Tentando de novo.",
};

/** Bot do Telegram: token (salva na hora), conexão, conversa vinculada e o interruptor dos avisos (salvo com o formulário). */
function Telegram({ notify, onNotify }: { notify: boolean; onNotify: (on: boolean) => void }) {
  const [info, setInfo] = useState<TelegramInfo | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const load = () => getTelegram().then(setInfo).catch(console.error);

  useEffect(() => {
    load();
    // shortcut: consulta a cada 2s com os Ajustes abertos (conexão e /start mudam sozinhos); trocar por evento se pesar
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);

  const save = async () => {
    if (!token.trim() || busy) return;
    setBusy(true); setError(false);
    try {
      await setTelegramToken(token.trim());
      setToken("");
      await load();
    } catch (x) {
      console.error(x);
      setError(true);
    }
    setBusy(false);
  };
  const swap = () => clearTelegramChat().then(load).catch(console.error);

  const status = info && (info.state === "ok" ? `Conectado como ${info.bot}` : STATE[info.state]);
  return (
    <section className="tg" aria-labelledby="tg-title">
      <h2 id="tg-title" className="tg-title">Telegram</h2>
      <div className="field">
        <label htmlFor="tg-token">Token do bot</label>
        <div className="tg-token">
          <input id="tg-token" className="input" type="password" autoComplete="off" spellCheck={false}
            placeholder={info?.token_tail ? `•••• ${info.token_tail}` : "Cole o token do BotFather"} value={token}
            aria-invalid={error || undefined} aria-describedby={error ? "tg-token-err" : undefined}
            onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
          <button type="button" className="btn btn-lg" aria-label="Salvar token" disabled={!token.trim() || busy} onClick={save}>Salvar</button>
        </div>
        {error && <p className="field-error" id="tg-token-err">Token inválido</p>}
      </div>
      {status && <p className={`tg-status${info?.state === "invalid" ? " bad" : ""}`} role="status">{status}</p>}
      {info?.state === "ok" && !info.chat && info.link && (
        <p className="tg-status">Pra ligar, <a href={info.link} target="_blank" rel="noreferrer" className="tg-link">abra {info.bot} no Telegram</a> e toque em Começar.</p>
      )}
      {info?.chat && (
        <p className="tg-status">Conversa: {info.chat} · <button type="button" className="tg-link" onClick={swap}>trocar</button></p>
      )}
      <label className="check">
        <input type="checkbox" checked={notify} onChange={(e) => onNotify(e.target.checked)} />
        Mandar avisos no Telegram
      </label>
    </section>
  );
}
