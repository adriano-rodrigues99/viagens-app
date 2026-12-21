import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface MenuItem { label: string; onSelect: () => void; danger?: boolean }
/** `trigger`: o botão ⋯ que abriu (recebe o foco de volta e não conta como "clique fora"). */
export interface MenuAt { x: number; y: number; align?: "right"; trigger?: HTMLElement }

/** Menu flutuante (⋯ e botão direito): ↑↓ andam, Enter escolhe, Esc/clique fora/perder o foco fecham. */
export default function Menu({ label, items, at, onClose }: { label: string; items: MenuItem[]; at: MenuAt; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const buttons = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useLayoutEffect(() => {
    // dentro da janela: abre pra esquerda/para cima quando não cabe
    const r = box.current!.getBoundingClientRect();
    const left = at.align === "right" ? at.x - r.width : at.x;
    setPos({
      left: Math.max(8, Math.min(left, innerWidth - r.width - 8)),
      top: at.y + r.height > innerHeight - 8 ? Math.max(8, at.y - r.height) : at.y,
    });
    buttons()[0]?.focus();
  }, [at, items]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // mousedown no próprio ⋯ fica pro clique dele, que fecha (toggle) em vez de reabrir
    const out = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !at.trigger?.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", out);
    return () => document.removeEventListener("mousedown", out);
  }, [onClose, at.trigger]);

  const close = () => {
    onClose();
    const back = at.trigger ?? before;
    if (back?.isConnected) back.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = buttons();
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(); }
  };

  return (
    <div ref={box} role="menu" aria-label={label} className="menu" style={pos} onKeyDown={onKeyDown}
      onBlur={(e) => !box.current?.contains(e.relatedTarget as Node) && e.relatedTarget && onClose()}>
      {items.map((it) => (
        <button key={it.label} type="button" role="menuitem" tabIndex={-1} className={`menu-item${it.danger ? " menu-danger" : ""}`}
          onClick={() => { close(); it.onSelect(); }}>
          {it.label}
        </button>
      ))}
    </div>
  );
}
