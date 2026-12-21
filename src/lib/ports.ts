// Portos da costa leste da América do Sul usados por MSC/Costa: [lon, lat]. Porto fora daqui fica fora do mapa (continua na lista).
const PORTOS: Record<string, [number, number]> = {
  "itajai": [-48.66, -26.91],
  "balneario camboriu": [-48.63, -26.99],
  "porto belo": [-48.55, -27.16],
  "florianopolis": [-48.55, -27.6],
  "sao francisco do sul": [-48.64, -26.24],
  "paranagua": [-48.51, -25.52],
  "santos": [-46.33, -23.96],
  "ilhabela": [-45.36, -23.78],
  "ubatuba": [-45.07, -23.43],
  "ilha grande": [-44.17, -23.14],
  "angra dos reis": [-44.32, -23.01],
  "rio de janeiro": [-43.17, -22.9],
  "buzios": [-41.88, -22.75],
  "cabo frio": [-42.02, -22.88],
  "vitoria": [-40.34, -20.32],
  "ilheus": [-39.03, -14.79],
  "salvador": [-38.51, -12.97],
  "maceio": [-35.73, -9.67],
  "recife": [-34.87, -8.06],
  "fortaleza": [-38.52, -3.72],
  "montevideu": [-56.21, -34.9],
  "montevideo": [-56.21, -34.9],
  "punta del este": [-54.95, -34.96],
  "buenos aires": [-58.37, -34.6],
  "puerto madryn": [-65.04, -42.77],
  "ushuaia": [-68.3, -54.8],
  "punta arenas": [-70.91, -53.16],
};

/** "Santos (São Paulo)" → "santos": sem acento, caixa nem o que vem entre parênteses. */
export const normPort = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\(.*?\)/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export const portCoord = (name: string): [number, number] | null => PORTOS[normPort(name)] ?? null;
