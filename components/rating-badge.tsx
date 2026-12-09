import { CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { RATING_LABEL, type Rating } from "@/lib/metrics/format";
import { cn } from "@/lib/utils";

const STYLES: Record<Rating, { icon: typeof CircleCheck; className: string }> = {
  good: {
    icon: CircleCheck,
    className: "text-emerald-700 dark:text-emerald-400",
  },
  "needs-improvement": {
    icon: CircleAlert,
    className: "text-amber-700 dark:text-amber-400",
  },
  poor: {
    icon: CircleX,
    className: "text-red-700 dark:text-red-400",
  },
};

/**
 * Metric value with its rating shown three ways: icon shape, text and colour
 * (PRD §10: never colour alone). The rating word is visible by default; pass
 * `hideLabel` in dense tables, where it stays available to screen readers.
 */
export function RatingBadge({
  rating,
  value,
  hideLabel = false,
  className,
}: {
  rating: Rating | null;
  value: string;
  hideLabel?: boolean;
  className?: string;
}) {
  if (!rating) {
    return <span className={cn("text-muted-foreground tabular-nums", className)}>{value}</span>;
  }
  const { icon: Icon, className: tone } = STYLES[rating];
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", tone, className)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="font-medium">{value}</span>
      <span className={hideLabel ? "sr-only" : "text-xs"}>
        {hideLabel ? `(${RATING_LABEL[rating]})` : RATING_LABEL[rating]}
      </span>
    </span>
  );
}
