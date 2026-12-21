export const brl = (n: number): string =>
  "R$ " + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");

// iso = "YYYY-MM-DD"
export const dataCurta = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const intervalo = (ida: string, volta: string): string =>
  ida.slice(5, 7) === volta.slice(5, 7)
    ? `${ida.slice(8, 10)} → ${dataCurta(volta)}`
    : `${dataCurta(ida)} → ${dataCurta(volta)}`;

export const hora = (hhmm: string): string => hhmm.replace(":", "h");

// iso = "YYYY-MM-DDTHH:MM:SS" em hora local (como o banco grava)
export const atualizado = (iso: string, now = new Date()): string => {
  const min = Math.floor((now.getTime() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "atualizado agora";
  if (min < 60) return `atualizado há ${min} min`;
  if (min < 24 * 60) return `atualizado há ${Math.floor(min / 60)}h`;
  return `atualizado em ${dataCurta(iso)}`;
};

export const deQuando = (iso: string, now = new Date()): string => {
  const dia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dias = Math.round((dia(now) - dia(new Date(iso))) / 86400000);
  const h = hora(iso.slice(11, 16));
  return dias === 0 ? `de hoje ${h}` : dias === 1 ? `de ontem ${h}` : `de ${dataCurta(iso)} ${h}`;
};

/** null quando nunca rodou ou o horário já passou (a rodada está para começar). */
export const proximaChecagem = (lastRoundAt: string | null | undefined, hours: number, now = new Date()): string | null => {
  if (!lastRoundAt) return null;
  const next = new Date(new Date(lastRoundAt).getTime() + hours * 3600000);
  if (next <= now) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `Próxima checagem às ${p(next.getHours())}h${p(next.getMinutes())}`;
};

/** "1 subiu", "3 subiram", "0 caíram": singular só com 1. */
export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
