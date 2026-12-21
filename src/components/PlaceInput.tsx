import { useId, useState } from "react";
import { norm, placeLabel, search, shortName, type Place } from "../lib/places";

/** Campo com autocomplete de cidade/aeroporto. Digitar limpa a escolha; ↑↓ e Enter escolhem, Esc fecha a lista. */
export default function PlaceInput({ label, value, onChange, error, initialText = "", autoFocus }: {
  label: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
  error?: string;
  initialText?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(value ? placeLabel(value) : initialText);
  const [open, setOpen] = useState(!value && !!initialText);
  const [active, setActive] = useState(0);
  const results = open && !value ? search(text, 4) : [];

  const pick = (p: Place) => { onChange(p); setText(placeLabel(p)); setOpen(false); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!results.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (e.key === "Enter") { e.preventDefault(); pick(results[active]); }
    else if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
  };
  // negrito na parte digitada, como no canvas: "<b>Rio</b> · Galeão"
  const bold = (s: string) => {
    const n = norm(text).length;
    return n && norm(s).startsWith(norm(text)) ? <><b>{s.slice(0, n)}</b>{s.slice(n)}</> : s;
  };

  return (
    <div className="field place">
      <label htmlFor={id}>{label}</label>
      <input
        id={id} className="input" role="combobox" autoFocus={autoFocus} autoComplete="off" value={text}
        aria-expanded={results.length > 0} aria-controls={`${id}-list`} aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-err` : undefined}
        aria-activedescendant={results.length ? `${id}-${active}` : undefined}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); if (value) onChange(null); }}
        onKeyDown={onKeyDown} onBlur={() => setOpen(false)}
      />
      {error && <p className="field-error" id={`${id}-err`}>{error}</p>}
      {results.length > 0 && (
        <div role="listbox" id={`${id}-list`} className="place-list">
          {results.map((p, i) => (
            <div
              key={p.code} id={`${id}-${i}`} role="option" data-code={p.code} aria-selected={i === active}
              className="place-option" onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setActive(i)}
            >
              <span className="place-name">{p.kind === "city" ? <>{bold(p.city)} · todos</> : <>{bold(p.city)} · {shortName(p)}</>}</span>
              <span className="place-code">{p.code}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
