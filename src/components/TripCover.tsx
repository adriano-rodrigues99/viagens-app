import { Ellipsis, ImageIcon } from "lucide-react";
import { useState } from "react";
import { photoSrc, type Trip } from "../lib/api";

export const COVERS = [
  ["praia", "Praia"], ["montanha", "Montanha"], ["cidade", "Cidade"], ["neve", "Neve"], ["mar", "Mar"], ["campo", "Campo"],
] as const;
export type CoverId = (typeof COVERS)[number][0];

/** Capa pronta de uma viagem sem capa escolhida: sempre a mesma pro mesmo nome. */
export function defaultCover(name: string): CoverId {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return COVERS[h % COVERS.length][0];
}

const isPreset = (c: string | null | undefined): c is CoverId => COVERS.some(([id]) => id === c);
const paint = (v: string, opacity?: number) => ({ style: { fill: `var(--${v})`, fillOpacity: opacity } });

/** Ilustrações planas com os tokens (claro/escuro seguem sozinhos). Céu calmo à esquerda, onde fica o título. */
const ART: Record<CoverId, React.ReactNode> = {
  praia: <>
    <rect width="800" height="160" {...paint("fill-1")} />
    <rect x="540" y="64" width="220" height="5" rx="2.5" {...paint("sunset", 0.35)} />
    <rect x="600" y="80" width="170" height="5" rx="2.5" {...paint("sunset", 0.25)} />
    <path d="M0 126 H800 V160 H0Z" {...paint("primary")} />
    <path d="M0 134 Q200 128 400 134 T800 134" style={{ fill: "none", stroke: "var(--surface)", strokeOpacity: 0.35, strokeWidth: 2 }} />
    <path d="M0 150 C160 142 300 146 440 149 S700 142 800 140 V160 H0Z" {...paint("sand")} />
  </>,
  montanha: <>
    <rect width="800" height="160" {...paint("fill-1")} />
    <path d="M280 160 L420 64 L500 112 L600 40 L720 108 L800 76 V160Z" {...paint("fill-2")} />
    <path d="M600 40 L632 62 L612 58 L596 66 L578 56Z" {...paint("surface")} />
    <path d="M360 160 L480 92 L560 132 L660 80 L800 140 V160Z" {...paint("primary", 0.85)} />
    <path d="M0 148 C200 138 400 146 800 150 V160 H0Z" {...paint("price-down", 0.6)} />
  </>,
  cidade: <>
    <rect width="800" height="160" {...paint("fill-1")} />
    <g {...paint("fill-2")}>
      <rect x="380" y="70" width="44" height="90" /><rect x="470" y="40" width="36" height="120" />
      <rect x="560" y="60" width="50" height="100" /><rect x="660" y="50" width="40" height="110" />
    </g>
    <g {...paint("primary", 0.85)}>
      <rect x="420" y="96" width="56" height="64" /><rect x="500" y="76" width="40" height="84" />
      <rect x="600" y="90" width="64" height="70" /><rect x="700" y="72" width="44" height="88" /><rect x="750" y="104" width="50" height="56" />
    </g>
    <g {...paint("sand", 0.9)}>
      <rect x="508" y="88" width="8" height="8" /><rect x="524" y="104" width="8" height="8" />
      <rect x="614" y="104" width="8" height="8" /><rect x="642" y="120" width="8" height="8" />
      <rect x="712" y="86" width="8" height="8" /><rect x="728" y="118" width="8" height="8" />
    </g>
  </>,
  neve: <>
    <rect width="800" height="160" {...paint("fill-1")} />
    <path d="M300 160 L440 72 L540 124 L640 56 L800 132 V160Z" {...paint("fill-2")} />
    <path d="M0 160 V140 C220 120 420 112 800 126 V160Z" {...paint("surface")} />
    <g {...paint("price-down", 0.75)}>
      <path d="M560 128 L574 96 L588 128Z" /><path d="M592 130 L610 88 L628 130Z" /><path d="M690 132 L702 104 L714 132Z" />
    </g>
  </>,
  mar: <>
    <rect width="800" height="160" {...paint("fill-1")} />
    <path d="M0 124 H800 V160 H0Z" {...paint("primary")} />
    <g style={{ fill: "none", stroke: "var(--surface)", strokeOpacity: 0.3, strokeWidth: 2 }}>
      <path d="M400 140 q20 -6 40 0 t40 0" /><path d="M560 150 q20 -6 40 0 t40 0" /><path d="M690 134 q20 -6 40 0 t40 0" />
    </g>
    <path d="M620 118 L620 76 L650 116Z" {...paint("surface")} />
    <path d="M604 120 H660 L650 130 H612Z" {...paint("sand")} />
  </>,
  campo: <>
    <rect width="800" height="160" {...paint("fill-1")} />
    <path d="M0 160 V122 C200 96 420 92 800 100 V160Z" {...paint("price-down", 0.45)} />
    <path d="M200 160 C380 118 600 112 800 124 V160Z" {...paint("price-down", 0.75)} />
    <path d="M420 160 C560 138 700 136 800 144 V160Z" {...paint("sand")} />
  </>,
};

export function CoverArt({ id }: { id: CoverId }) {
  return (
    <svg className="cover-art" viewBox="0 0 800 160" preserveAspectRatio="xMaxYMax slice" aria-hidden>{ART[id]}</svg>
  );
}

/** Topo da viagem: foto escolhida (com degradê atrás do título) ou capa pronta; "Trocar capa" aparece ao passar o mouse. */
export default function TripCover({ trip, meta, onChangeCover, onMenu, menuOpen }: {
  trip: Pick<Trip, "name" | "cover">;
  meta?: string;
  onChangeCover?: () => void;
  onMenu?: (at: { x: number; y: number; align: "right"; trigger: HTMLElement }) => void;
  /** o menu deste ⋯ está aberto */
  menuOpen?: boolean;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const photo = trip.cover?.startsWith("file:") && broken !== trip.cover ? trip.cover.slice(5) : null;
  return (
    <section className={`cover${photo ? " cover-photo" : ""}`}>
      {photo
        ? <img className="cover-img" src={photoSrc(photo)} alt="" onError={() => setBroken(trip.cover!)} />
        : <CoverArt id={isPreset(trip.cover) ? trip.cover : defaultCover(trip.name)} />}
      <div className="cover-text">
        <h1 className="t-trip-title">{trip.name}</h1>
        {meta && <p className="t-body">{meta}</p>}
      </div>
      {(onChangeCover || onMenu) && (
        <div className="cover-actions">
          {onChangeCover && (
            <button type="button" className="btn btn-sm cover-change" onClick={onChangeCover}>
              <ImageIcon size={14} strokeWidth={1.5} aria-hidden />Trocar capa
            </button>
          )}
          {onMenu && (
            <button type="button" className="btn btn-sm btn-icon" aria-label="Mais ações da viagem" aria-haspopup="menu" aria-expanded={!!menuOpen}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu({ x: r.right, y: r.bottom + 4, align: "right", trigger: e.currentTarget }); }}>
              <Ellipsis size={16} strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
