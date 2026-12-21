import { ArrowDown, ArrowUp } from "lucide-react";
import type { Badge } from "../lib/api";

export default function PriceBadge({ badge }: { badge: Badge }) {
  const Arrow = badge.kind === "down" ? ArrowDown : badge.kind === "up" ? ArrowUp : null;
  return (
    <span className={`badge badge-${badge.kind} num`}>
      {Arrow && <Arrow size={12} strokeWidth={2} aria-hidden data-testid={`badge-arrow-${badge.kind}`} />}
      {badge.text}
    </span>
  );
}
