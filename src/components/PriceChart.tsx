import { useState } from "react";
import { brl, dataCurta } from "../lib/format";

const W = 640, X0 = 40, X1 = 600, Y0 = 20, Y1 = 140;
const DAY = 86400000;
const day = (iso: string) => Date.parse(iso.slice(0, 10)) / DAY;
const WEEK = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const weekday = (iso: string) => WEEK[new Date(`${iso.slice(0, 10)}T12:00:00`).getDay()];

/** Linha de menor preço por dia, desenhada à mão em SVG. range: últimos N dias (0 = tudo). */
export default function PriceChart({ points, limit, range }: { points: [string, number][]; limit?: number | null; range: 7 | 30 | 0 }) {
  const [hover, setHover] = useState<number | null>(null);
  const last = points.length ? day(points[points.length - 1][0]) : 0;
  const pts = range ? points.filter(([d]) => last - day(d) < range) : points;
  if (!pts.length) return <p className="chart-empty t-small muted">Ainda sem histórico</p>;

  const prices = pts.map(([, p]) => p);
  const first = prices[0], now = prices[prices.length - 1];
  const days = Math.round(day(pts[pts.length - 1][0]) - day(pts[0][0]));
  const span = `em ${days} ${days === 1 ? "dia" : "dias"}`;
  const label = pts.length < 2 ? `Preço em ${brl(now)}`
    : now === first ? `Preço ficou em ${brl(now)} ${span}`
    : `Preço ${now < first ? "caiu" : "subiu"} de ${brl(first)} para ${brl(now)} ${span}`;

  const all = limit ? [...prices, limit] : prices;
  const hi = Math.ceil((Math.max(...all) + 10) / 50) * 50;
  const lo = Math.max(0, Math.floor((Math.min(...all) - 10) / 50) * 50);
  const y = (v: number) => Y0 + ((hi - v) / (hi - lo || 1)) * (Y1 - Y0);
  const x = (i: number) => (pts.length < 2 ? X1 : X0 + (i / (pts.length - 1)) * (X1 - X0));
  const line = pts.map(([, p], i) => `${x(i).toFixed(1)},${y(p).toFixed(1)}`);
  const grid = [hi, (hi + lo) / 2, lo];
  const n = pts.length;
  const at = hover !== null && hover < n ? hover : null; // trocar o período pode deixar o índice fora
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    setHover(n < 2 ? 0 : Math.min(n - 1, Math.max(0, Math.round(((vx - X0) / (X1 - X0)) * (n - 1)))));
  };
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    setHover(Math.min(n - 1, Math.max(0, (at ?? n - 1) + d)));
  };

  return (
    <div className="chart-wrap">
    <svg className="chart" width="100%" height="200" viewBox={`0 0 ${W} 200`} role="img" aria-label={label} tabIndex={0}
      onPointerMove={pick} onPointerLeave={() => setHover(null)} onKeyDown={key} onBlur={() => setHover(null)}>
      {grid.map((v) => <line key={v} className="chart-grid" x1={X0} x2={W} y1={y(v)} y2={y(v)} />)}
      <g className="chart-text">
        {grid.map((v) => <text key={v} x={0} y={y(v) + 4}>{brl(v)}</text>)}
        <text x={X0} y={196}>{dataCurta(pts[0][0])}</text>
        {pts.length > 2 && <text x={320} y={196} textAnchor="middle">{dataCurta(pts[Math.floor(pts.length / 2)][0])}</text>}
        <text x={X1} y={196} textAnchor="end">hoje</text>
      </g>
      {!!limit && (
        <>
          <line className="chart-limit" x1={X0} x2={W} y1={y(limit)} y2={y(limit)} strokeDasharray="4 4" />
          <text className="chart-limit-text" x={W} y={y(limit) + 16} textAnchor="end">limite {brl(limit)}</text>
        </>
      )}
      {pts.length > 1 && <polyline className="chart-line" fill="none" strokeWidth="2" strokeLinejoin="round" points={line.join(" ")} />}
      <circle className="chart-dot" cx={x(pts.length - 1)} cy={y(now)} r="5" strokeWidth="2" />
      {at !== null && (
        <g className="chart-hover">
          <line x1={x(at)} x2={x(at)} y1={Y0 - 8} y2={Y1 + 8} />
          <circle cx={x(at)} cy={y(pts[at][1])} r="5" strokeWidth="2" />
        </g>
      )}
    </svg>
    {at !== null && <Tip pts={pts} i={at} limit={limit} left={x(at) / W} top={y(pts[at][1])} />}
    </div>
  );
}

/** Caixinha do hover: dia, preço, quanto mudou desde o ponto anterior e a distância até o limite. */
function Tip({ pts, i, limit, left, top }: { pts: [string, number][]; i: number; limit?: number | null; left: number; top: number }) {
  const [d, p] = pts[i];
  const prev = i > 0 ? pts[i - 1] : null;
  const diff = prev ? p - prev[1] : 0;
  return (
    <div className={`chart-tip${left > 0.6 ? " chart-tip-left" : ""}`} role="status"
      style={{ left: `${left * 100}%`, top: Math.min(Math.max(top - 32, 0), 200 - 84) }}>
      <p className="t-small muted">{i === pts.length - 1 ? "hoje" : weekday(d)}, {dataCurta(d)}</p>
      <p className="chart-tip-price num">{brl(p)}</p>
      {prev && (
        <p className={`t-small num ${diff < 0 ? "down" : diff > 0 ? "up" : "muted"}`}>
          {diff === 0 ? `igual a ${dataCurta(prev[0])}` : `${diff < 0 ? "↓" : "↑"} ${brl(Math.abs(diff))} desde ${dataCurta(prev[0])}`}
        </p>
      )}
      {!!limit && <p className="t-small muted num">{p <= limit ? `${brl(limit - p)} abaixo do limite` : `${brl(p - limit)} acima do limite`}</p>}
    </div>
  );
}
