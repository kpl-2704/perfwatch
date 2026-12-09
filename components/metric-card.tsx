import type { ReactNode } from "react";
import { RatingBadge } from "@/components/rating-badge";
import type { Rating } from "@/lib/metrics/format";

/** Headline number for one metric: value + rating (icon, word, colour) + optional context. */
export function MetricCard({
  label,
  value,
  rating,
  hint,
}: {
  label: string;
  value: string;
  rating: Rating | null;
  hint?: ReactNode;
}) {
  return (
    <div className="grid content-start gap-1 rounded-xl border p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <RatingBadge rating={rating} value={value} className="text-2xl [&_svg]:size-5" />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
