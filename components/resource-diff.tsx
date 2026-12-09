import { Minus, Plus, TrendingUp } from "lucide-react";
import { formatBytes } from "@/lib/metrics/format";
import type { ResourceChange } from "@/lib/resources/diff";

const KIND: Record<ResourceChange["kind"], { label: string; icon: typeof Plus }> = {
  added: { label: "New", icon: Plus },
  removed: { label: "Removed", icon: Minus },
  grown: { label: "Grew", icon: TrendingUp },
};

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.host + u.pathname;
  } catch {
    return url;
  }
}

/** Resources that appeared, disappeared or grew by >= 50 KB versus the baseline run. */
export function ResourceDiff({
  changes,
  hasBaseline,
}: {
  changes: ResourceChange[];
  hasBaseline: boolean;
}) {
  if (!hasBaseline) {
    return (
      <p className="text-sm text-muted-foreground">No earlier check to compare resources with.</p>
    );
  }
  if (changes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No resources were added, removed or grew by 50 KB or more. The cause is likely elsewhere
        (server response time, scripts doing more work, or third parties).
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="sr-only">
          Resource changes between the baseline and the regressed check
        </caption>
        <thead>
          <tr className="border-b text-left">
            <th scope="col" className="px-3 py-2 font-medium">
              Change
            </th>
            <th scope="col" className="w-1/2 px-3 py-2 font-medium">
              Resource
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Before
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              After
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Difference
            </th>
          </tr>
        </thead>
        <tbody>
          {changes.map((c) => {
            const { label, icon: Icon } = KIND[c.kind];
            return (
              <tr key={`${c.kind}:${c.url}`} className="border-b last:border-0">
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <Icon aria-hidden className="size-4 text-muted-foreground" />
                    {label}
                  </span>
                </td>
                <td className="max-w-0 px-3 py-2">
                  <span className="block truncate" title={c.url}>
                    {shortUrl(c.url)}
                  </span>
                  <span className="text-xs text-muted-foreground">{c.type}</span>
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatBytes(c.before)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatBytes(c.after)}
                </td>
                <td className="px-3 py-2 text-right font-medium whitespace-nowrap tabular-nums">
                  {c.delta > 0 ? "+" : "−"}
                  {formatBytes(Math.abs(c.delta))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
