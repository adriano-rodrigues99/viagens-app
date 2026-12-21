import { Waves } from "lucide-react";
import { useMemo } from "react";
import type { OfferRow } from "../lib/api";
import coast from "../lib/coast.json";
import { curve, fit, inside, placeLabels, project, SEA, stops, type MapStop, type Pt, type Stop } from "../lib/cruiseMap";
import { dataCurta } from "../lib/format";

const [W, H, PAD] = [400, 250, 30];
const textW = (s: string) => s.length * 6.6; // shortcut: largura estimada da SF 12px; medir com canvas se rótulo cortar

/** Paradas do worker (details.ports), descartando o que não tiver nome. */
export const portsOf = (o: OfferRow): Stop[] =>
  Array.isArray(o.details.ports) ? (o.details.ports as Stop[]).filter((p) => p && typeof p.name === "string") : [];

function RouteMap({ list, route }: { list: MapStop[]; route: MapStop[] }) {
  const m = useMemo(() => {
    const on = list.filter((s) => s.coord);
    const k = Math.cos((on.reduce((a, s) => a + s.coord![1], 0) / on.length) * (Math.PI / 180));
    const to = fit(on.map((s) => project(s.coord!, k)), W, H, PAD, 4);
    const px = (p: Pt) => to(project(p, k));
    const land = (coast as Pt[][]).map((r) => r.map(px));
    const at = new Map(on.map((s) => [s, px(s.coord!)]));
    const legs = route.filter((s) => s.coord).flatMap((s, i, a) => (i && a[i - 1] !== s ? [curve(at.get(a[i - 1])!, at.get(s)!, land).d] : []));
    // rótulo de preferência do lado da terra (a rota vai pelo mar)
    const labels = placeLabels(on.map((s) => {
      const [x, y] = at.get(s)!;
      return { x, y, r: s.embark ? 10 : 8, w: textW(s.name), side: inside([x - 14, y], land) ? -1 : 1 };
    }), W, H);
    return {
      land: land.map((r) => `M${r.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`).join(""),
      legs, pins: on.map((s, i) => ({ s, p: at.get(s)!, l: labels[i] })),
    };
  }, [list, route]);
  const label = route.map((s) => s.name).join(" → ");
  return (
    <svg className="route-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Mapa do roteiro: ${label}`}>
      <rect className="route-sea" width={W} height={H} />
      <path className="route-land" d={m.land} />
      {m.legs.map((d, i) => <path key={i} className="route-leg" d={d} />)}
      {m.pins.map(({ s, p: [x, y], l }) => {
        const r = s.embark ? 10 : 8;
        return (
          <g key={s.name} className={s.embark ? "route-pin embark" : "route-pin"}>
            {s.embark && <circle className="route-halo" cx={x} cy={y} r={15} />}
            <circle cx={x} cy={y} r={r} />
            <text className="route-n" x={x} y={y + 3.5} textAnchor="middle">{s.n}</text>
            {Math.abs(l.y - 4 - y) > 3 && <line className="route-leader" x1={x + l.side * r} y1={y} x2={l.x - l.side * 2} y2={l.y - 4} />}
            <text className="route-label" x={l.x} y={l.y} textAnchor={l.side < 0 ? "end" : "start"}>{s.name}</text>
          </g>
        );
      })}
    </svg>
  );
}

const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Painel "Ver roteiro" de uma saída: resumo, mapinha offline e dia a dia. */
export default function CruiseRoute({ o, ship }: { o: OfferRow; ship: string }) {
  const ports = portsOf(o);
  const { list, route } = useMemo(() => stops(portsOf(o)), [o]);
  const embark = typeof o.details.embark === "string" ? o.details.embark : "";
  const nights = Number(o.details.nights);
  const head = [ship, embark && dataCurta(embark), nights > 0 && `${nights} ${nights === 1 ? "noite" : "noites"}`].filter(Boolean).join(" · ");
  if (!ports.length) return <div className="route-panel"><p className="route-title">{head}</p><p className="t-small muted">Roteiro indisponível para esta saída.</p></div>;
  const last = ports.length - 1;
  return (
    <div className="route-panel">
      <p className="route-title">{head}</p>
      <p className="route-path num">{route.length === 1 ? `Sai e volta para ${route[0].name}, sem outras paradas` : route.map((s) => s.name).join(" → ")}</p>
      <div className="route-body">
        {list.some((s) => s.coord) && <RouteMap list={list} route={route} />}
        <ol className="route-days">
          {ports.map((p, i) => {
            const s = list.find((x) => x.name === p.name);
            const day = p.day ?? i + 1;
            return (
              <li key={i} className={p.name === SEA ? "sea" : undefined}>
                <span className="route-day num">Dia {day}{embark && ` · ${dataCurta(plusDays(embark, day - 1))}`}</span>
                {p.name === SEA ? <Waves className="route-chip-icon" size={14} strokeWidth={1.5} aria-hidden />
                  : <span className={`route-chip${s?.embark ? " embark" : ""}${s?.n ? "" : " off"}`} aria-hidden>{s?.n || ""}</span>}
                <span className="route-name">
                  {p.name}
                  {i === 0 && <span className="muted"> · embarque</span>}
                  {i === last && last > 0 && p.name !== SEA && <span className="muted"> · desembarque</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
