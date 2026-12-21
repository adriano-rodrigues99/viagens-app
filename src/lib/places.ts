import data from "./places.json";

export type Place = { code: string; name: string; city: string; country: string; kind: "airport" | "city" };

const places = data as Place[];
const byCode = new Map(places.map((p) => [p.code, p]));
export const place = (code: string) => byCode.get(code);
/** "Florianópolis · FLN" — texto do campo depois de escolher. */
export const placeLabel = (p: Place) => `${p.city} · ${p.code}`;
/** Nome do aeroporto sem a cidade do começo nem o "International Airport" do fim: "Galeão – Tom Jobim". */
export const shortName = (p: Place) => {
  const n = p.name.replace(/\s*(International\s+)?Airport$/i, "");
  return (norm(n).startsWith(norm(p.city) + " ") ? n.slice(p.city.length).replace(/^[\s\-–]+/, "") : n) || p.name;
};

const ALIAS: Record<string, string> = { floripa: "FLN", sampa: "SAO", rio: "RIO", bh: "CNF", poa: "POA" };
export const CITY_AIRPORTS: Record<string, string[]> = { RIO: ["GIG", "SDU"], SAO: ["GRU", "CGH", "VCP"], BUE: ["EZE", "AEP"] };

// hífen e espaços repetidos viram um espaço só ("são-paulo", "sao  paulo")
export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[\s-]+/g, " ").trim();

const index = places.map((p) => ({ p, code: norm(p.code), city: norm(p.city), name: norm(p.name) }));

export function search(q: string, limit = 6): Place[] {
  const n = norm(q);
  if (!n) return [];
  const aliased = ALIAS[n];
  const scored: { p: Place; s: number }[] = [];
  for (const { p, code, city, name } of index) {
    const s = p.code === aliased || code === n ? 0 : code.startsWith(n) ? 1 : city.startsWith(n) ? 2 : name.startsWith(n) ? 3 : -1;
    if (s >= 0) scored.push({ p, s });
  }
  // dentro do mesmo score: cidades antes de aeroportos, Brasil antes do resto, depois por nome
  const br = (p: Place) => (p.country === "BR" ? 0 : 1);
  scored.sort((a, b) => a.s - b.s || (a.p.kind === b.p.kind ? br(a.p) - br(b.p) || a.p.name.localeCompare(b.p.name) : a.p.kind === "city" ? -1 : 1));

  // cidade antes dos seus aeroportos, colados logo depois dela
  const out: Place[] = [];
  const add = (p?: Place) => p && !out.includes(p) && out.push(p);
  for (const { p } of scored) {
    add(p);
    if (p.kind === "city") CITY_AIRPORTS[p.code]?.forEach((c) => add(byCode.get(c)));
  }
  return out.slice(0, limit);
}

/** "floripa rio" → FLN, RIO; só o destino sai de `home` (a origem dos Ajustes) e, sem ela, não vira rota. */
export function parseRoute(q: string, home?: string | null): { from: Place; to: Place } | null {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const found: Place[] = [];
  for (let i = 0; i < words.length; ) {
    let hit: Place | undefined;
    let j = words.length;
    for (; j > i; j--) if ((hit = search(words.slice(i, j).join(" "), 1)[0])) break;
    if (!hit) return null;
    found.push(hit);
    i = j;
  }
  const [from, to] = found.length === 1 ? [home ? byCode.get(home) : undefined, found[0]] : found;
  // "floripa" sozinho é a própria origem: falta o destino
  return from && found.length <= 2 && from !== to ? { from, to } : null;
}
