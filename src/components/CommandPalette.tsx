import { Plus, Search } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { getTrip, listStandalone, type MonitorRowData, type Sidebar } from "../lib/api";
import { brl } from "../lib/format";
import { CITY_AIRPORTS, norm, parseRoute, place, search, shortName, type Place } from "../lib/places";
import type { NewMonitorInitial } from "./NewMonitorDialog";
import Modal from "./Modal";

type Item = { key: string; group: "CRIAR" | "JÁ MONITORANDO" | "AÇÕES"; run: () => void; body: React.ReactNode };
type Existing = { row: MonitorRowData; where: string };

/** "hotel buenos aires" / "hospedagem em palermo" → "Buenos Aires" / "Palermo"; senão null. */
export function hotelQuery(q: string): string | null {
  const m = q.trim().match(/^(?:hot[eé]is|hotel|hospedagem|pousada)\s+(?:(?:em|no|na|de)\s+)?(.+)$/i);
  return m ? m[1].trim().replace(/(^|[\s,(-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())
    .replace(/ (D[aeo]s?|E) /g, (w) => w.toLowerCase()) : null;
}

/** "cruzeiro", "cruzeiros em fevereiro" → true. */
export const isCruiseQuery = (q: string) => /^cruzeiros?(\s|$)/i.test(q.trim());

const airportsOf = (p: Place) => (CITY_AIRPORTS[p.code] ?? []).map(place).filter((x): x is Place => !!x);

/** ⌘K: cria monitor a partir do texto ("floripa rio"), acha os que já existem e roda ações. */
export default function CommandPalette({ sidebar, home, initialQuery = "", onCreate, onOpen, onRefreshAll, onNewTrip, onClose }: {
  sidebar: Sidebar | null;
  /** origem dos Ajustes: "rio" sozinho vira home → RIO */
  home?: string | null;
  initialQuery?: string;
  onCreate: (init: NewMonitorInitial) => void;
  onOpen: (monitorId: number) => void;
  onRefreshAll: () => void;
  onNewTrip: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [q, setQ] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [existing, setExisting] = useState<Existing[]>([]);

  useEffect(() => {
    let stale = false;
    // shortcut: busca as linhas de todas as viagens ao abrir; trocar por um comando de busca se ficar lento
    Promise.all([
      ...(sidebar?.trips ?? []).map((t) => getTrip(t.id).then((v) => v.monitors.map((row) => ({ row, where: t.name })))),
      listStandalone().then((rows) => rows.map((row) => ({ row, where: "Avulsos" }))),
    ]).then((all) => !stale && setExisting(all.flat())).catch(console.error);
    return () => { stale = true; };
  }, [sidebar]);

  const n = norm(q);
  const hotelPlace = hotelQuery(q);
  const cruise = isCruiseQuery(q);
  const route = n && !hotelPlace && !cruise ? parseRoute(q, home) : null;
  const items: Item[] = [];
  if (hotelPlace) items.push({
    key: "c-hotel", group: "CRIAR", run: () => onCreate({ kind: "hotel", place: hotelPlace }),
    body: <>
      <Plus size={18} strokeWidth={1.5} className="palette-plus" aria-hidden />
      <div className="palette-text"><p className="palette-title strong">Monitorar hospedagem em {hotelPlace}</p><p className="palette-sub">Google Hotels · por noite</p></div>
    </>,
  });
  if (cruise) items.push({
    key: "c-cruise", group: "CRIAR", run: () => onCreate({ kind: "cruise" }),
    body: <>
      <Plus size={18} strokeWidth={1.5} className="palette-plus" aria-hidden />
      <div className="palette-text"><p className="palette-title strong">Monitorar cruzeiro</p><p className="palette-sub">MSC e Costa · por cabine</p></div>
    </>,
  });
  const create = (from: Place | null, to: Place, sub: string, main = false) => items.push({
    key: `c-${to.code}`, group: "CRIAR", run: () => onCreate(from ? { from: from.code, to: to.code } : { to: to.code }),
    body: <>
      <Plus size={18} strokeWidth={1.5} className={main ? "palette-plus" : "muted"} aria-hidden />
      <div className="palette-text"><p className={`num palette-title${main ? " strong" : ""}`}>Monitorar {from ? `${from.code} → ` : "voo para "}{to.code}</p><p className="palette-sub">{sub}</p></div>
    </>,
  });
  if (route) {
    const { from, to } = route;
    const airports = airportsOf(to);
    const detail = airports.length ? airports.map(shortName).join(" e ") : to.kind === "airport" ? shortName(to) : "";
    create(from, to, `${from.city} → ${to.city}${detail ? ` · ${detail}` : ""}`, true);
    airports.forEach((a) => create(from, a, `só ${shortName(a)}`));
  } else if (n && !hotelPlace && !cruise) {
    const origin = home ? place(home) ?? null : null;
    search(q, 4).filter((p) => p !== origin).forEach((p, i) => create(origin, p, p.kind === "city" ? `${p.city} · todos` : `${p.city} · ${shortName(p)}`, i === 0));
  }
  if (n) {
    const codes = route ? [route.to, ...airportsOf(route.to)].map((p) => `${route.from.code} → ${p.code}`) : [];
    existing.filter(({ row }) => norm(row.title).includes(n) || (hotelPlace && row.kind === "hotel" && norm(row.title).includes(norm(hotelPlace))) || codes.some((c) => row.title.startsWith(c))).slice(0, 5)
      .forEach(({ row, where }) => items.push({
        key: `m-${row.id}`, group: "JÁ MONITORANDO", run: () => onOpen(row.id),
        body: <>
          <div className="palette-text"><p className="num palette-title">{row.title}</p><p className="palette-sub">{where}</p></div>
          {row.price_pp !== null && <span className="num t-price-sm">{brl(row.price_pp)}</span>}
          {(row.badge?.kind === "down" || row.badge?.kind === "up") && <span className={`num palette-delta ${row.badge.kind}`}>{row.badge.text}</span>}
        </>,
      }));
  }
  const action = (key: string, text: string, kbd: string | null, run: () => void) =>
    items.push({ key, group: "AÇÕES", run, body: <><span className="palette-text palette-title">{text}</span>{kbd && <kbd className="palette-kbd">{kbd}</kbd>}</> });
  action("refresh", "Atualizar tudo agora", "⌘R", onRefreshAll);
  action("trip", "Nova viagem", "⌘⇧N", onNewTrip);
  if (!cruise) action("cruise", "Novo monitor de cruzeiro", null, () => onCreate({ kind: "cruise" }));
  if (!hotelPlace) action("hotel", "Novo monitor de hospedagem", null, () => onCreate({ kind: "hotel" }));

  const cur = Math.min(active, items.length - 1);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((cur + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    } else if (e.key === "Enter") { e.preventDefault(); items[cur]?.run(); }
  };

  const groups = [...new Set(items.map((i) => i.group))];
  return (
    <Modal label="Buscar" className="palette" onClose={onClose}>
      <label className="palette-search">
        <Search size={20} strokeWidth={1.5} aria-hidden className="muted" />
        <input
          autoFocus role="combobox" aria-label="Buscar" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={`${id}-${cur}`}
          placeholder="Pra onde? ex.: floripa rio · hotel lisboa · cruzeiro" value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKeyDown}
        />
        <kbd className="palette-kbd palette-esc">esc</kbd>
      </label>
      <div role="listbox" id={`${id}-list`} aria-label="Resultados" className="palette-list">
        {groups.map((g) => (
          <div role="group" key={g} aria-labelledby={`${id}-${g}`}>
            <p className="t-caption palette-group" id={`${id}-${g}`}>{g}</p>
            {items.map((it, i) => it.group === g && (
              <div key={it.key} id={`${id}-${i}`} role="option" aria-selected={i === cur} className="palette-item"
                onMouseDown={(e) => e.preventDefault()} onClick={it.run} onMouseMove={() => i !== cur && setActive(i)}>
                {it.body}
                {i === cur && it.group !== "AÇÕES" && <span className="palette-enter" aria-hidden>↵</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="palette-foot">Entende apelido de cidade: floripa, sampa, rio, bh, poa.</p>
    </Modal>
  );
}
