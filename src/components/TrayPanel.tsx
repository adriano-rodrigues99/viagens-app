import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { getSettings, getSummary, onCheckFinished, onRoundFinished, refresh, showMain, type ChangeRow, type Settings, type Summary } from "../lib/api";
import { brl, proximaChecagem } from "../lib/format";
import "../styles/app.css";

function Delta({ c }: { c: ChangeRow }) {
  if (c.kind !== "down" && c.kind !== "up") return <p className="tray-delta muted">{c.badge.text}</p>;
  const d = brl(Math.abs((c.old_pp ?? 0) - (c.new_pp ?? 0)));
  return <p className={`tray-delta num ${c.kind}`}>{c.kind === "down" ? "↓" : "↑"} {d}</p>;
}

/** Tela 4: painel da barra de menu (janela `tray`, rota ?tray=1). */
export default function TrayPanel() {
  const [data, setData] = useState<Summary | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    const load = () => {
      getSummary().then(setData).catch(console.error);
      getSettings().then(setSettings).catch(console.error);
    };
    load();
    let t: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(t); t = setTimeout(load, 150); };
    window.addEventListener("focus", load); // o painel fica escondido entre um clique e outro
    const offs = [onCheckFinished(bump), onRoundFinished(bump)];
    return () => { clearTimeout(t); window.removeEventListener("focus", load); offs.forEach((p) => p.then((off) => off())); };
  }, []);

  const n = data?.changes.length ?? 0;
  const next = settings && proximaChecagem(settings.last_round_at, settings.interval_hours);
  return (
    <div className="tray">
      <header className="tray-head">
        <h1 className="t-trip-title-sm">Viagens</h1>
        <button type="button" className="icon-btn" aria-label="Atualizar agora" onClick={() => refresh().catch(console.error)}>
          <RefreshCw size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </header>
      {data && (n === 0
        ? <p className="tray-sub t-small muted">Nada mexeu nas últimas 24h</p>
        : <p className="tray-sub t-small muted">{n === 1 ? "1 preço mexeu" : `${n} preços mexeram`} nas últimas 24h</p>)}
      <div className="tray-list">
        {data?.changes.map((c, i) => (
          <button type="button" key={i} className="tray-row" onClick={() => showMain(c.monitor_id).catch(console.error)}>
            <span className="row-main">
              <span className="t-price-sm num tray-title">{c.title}</span>
              <span className="tray-row-sub">{c.subtitle}</span>
            </span>
            <span className="tray-price">
              <span className="t-price-sm num">{c.new_pp != null ? brl(c.new_pp) : "sem preço"}</span>
              <Delta c={c} />
            </span>
          </button>
        ))}
      </div>
      <footer className="tray-foot">
        <span className="tray-next">{next ?? ""}</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => showMain().catch(console.error)}>Abrir app</button>
      </footer>
    </div>
  );
}
