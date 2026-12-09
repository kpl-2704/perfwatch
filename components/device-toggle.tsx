import { Monitor, Smartphone } from "lucide-react";
import Link from "next/link";
import type { Device } from "@/lib/supabase/database.types";
import { cn } from "@/lib/utils";

const META: Record<Device, { label: string; icon: typeof Monitor }> = {
  mobile: { label: "Mobile", icon: Smartphone },
  desktop: { label: "Desktop", icon: Monitor },
};

/** Segmented control implemented as links (?device=), so it works without JS. */
export function DeviceToggle({
  devices,
  current,
  hrefFor,
}: {
  devices: Device[];
  current: Device;
  hrefFor: (d: Device) => string;
}) {
  if (devices.length < 2) {
    const { label, icon: Icon } = META[current];
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <Icon aria-hidden className="size-4" />
        {label} only
      </span>
    );
  }
  return (
    <nav aria-label="Device" className="inline-flex rounded-lg border p-0.5">
      {devices.map((d) => {
        const { label, icon: Icon } = META[d];
        const active = d === current;
        return (
          <Link
            key={d}
            href={hrefFor(d)}
            aria-current={active ? "page" : undefined}
            scroll={false}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            <Icon aria-hidden className="size-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
