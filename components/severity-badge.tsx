import {
  CircleAlert,
  CircleCheck,
  CircleMinus,
  Eye,
  OctagonAlert,
  TriangleAlert,
} from "lucide-react";
import type { RegressionStatus, Severity } from "@/lib/supabase/database.types";
import { cn } from "@/lib/utils";

/** Severity with icon + word + colour (never colour alone, PRD §10). */
const SEVERITY: Record<Severity, { label: string; icon: typeof CircleAlert; className: string }> = {
  high: {
    label: "High",
    icon: OctagonAlert,
    className:
      "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  },
  medium: {
    label: "Medium",
    icon: TriangleAlert,
    className:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  },
  low: {
    label: "Low",
    icon: CircleAlert,
    className: "border-border bg-muted text-foreground",
  },
};

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  const { label, icon: Icon, className: tone } = SEVERITY[severity];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        tone,
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {label}
      <span className="sr-only"> severity</span>
    </span>
  );
}

const STATUS: Record<RegressionStatus, { label: string; icon: typeof CircleAlert }> = {
  open: { label: "Open", icon: Eye },
  fixed: { label: "Fixed", icon: CircleCheck },
  auto_resolved: { label: "Recovered", icon: CircleCheck },
  ignored: { label: "Ignored", icon: CircleMinus },
};

export function StatusBadge({ status }: { status: RegressionStatus }) {
  const { label, icon: Icon } = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1 text-sm whitespace-nowrap">
      <Icon aria-hidden className="size-4 text-muted-foreground" />
      {label}
    </span>
  );
}

export const STATUS_LABEL: Record<RegressionStatus, string> = {
  open: "Open",
  fixed: "Fixed",
  auto_resolved: "Recovered",
  ignored: "Ignored",
};
