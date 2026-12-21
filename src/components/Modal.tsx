import { useEffect, useRef, useState } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';

/** Fundo escurecido + caixa com role="dialog": prende o Tab dentro, Esc fecha e devolve o foco ao sair. */
export default function Modal({ label, className, onClose, children }: {
  label: string;
  className: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [before] = useState(() => document.activeElement as HTMLElement | null); // antes do autoFocus de dentro
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) (box.current?.querySelector<HTMLElement>("input") ?? box.current)?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const [first, last] = [all[0], all[all.length - 1]];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} className={className} onKeyDown={onKeyDown}>
        {children}
      </div>
    </div>
  );
}
