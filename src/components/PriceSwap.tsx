import { useEffect, useRef, useState } from "react";
import { brl } from "../lib/format";

/** Troca de preço: o número antigo sobe e o novo entra (--dur-med). */
export default function PriceSwap({ value }: { value: number }) {
  const last = useRef(value);
  const [old, setOld] = useState<number | null>(null);
  useEffect(() => {
    if (last.current === value) return;
    setOld(last.current);
    last.current = value;
    const t = setTimeout(() => setOld(null), 220);
    return () => clearTimeout(t);
  }, [value]);
  return (
    <span className="price-swap">
      {old !== null && <span className="price-old" aria-hidden>{brl(old)}</span>}
      <span key={value} className={old !== null ? "price-new" : undefined}>{brl(value)}</span>
    </span>
  );
}
