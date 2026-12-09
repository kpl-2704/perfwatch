import { formatBytes } from "@/lib/metrics/format";

const TYPE_LABEL: Record<string, string> = {
  image: "Images",
  script: "JavaScript",
  font: "Fonts",
  stylesheet: "CSS",
  document: "HTML",
  other: "Other",
};

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "/" : u.pathname);
  } catch {
    return url;
  }
}

/**
 * Latest run's biggest resources (PRD: top 20 by transfer size), grouped by
 * type. Bars are labelled with the type name and size, so colour isn't needed.
 */
export function ResourceBreakdown({
  resources,
}: {
  resources: { url: string; type: string; bytes: number }[];
}) {
  if (resources.length === 0) {
    return <p className="text-sm text-muted-foreground">No resource data for the latest check.</p>;
  }
  const byType = new Map<string, { bytes: number; count: number }>();
  for (const r of resources) {
    const t = byType.get(r.type) ?? { bytes: 0, count: 0 };
    t.bytes += r.bytes;
    t.count += 1;
    byType.set(r.type, t);
  }
  const groups = [...byType.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
  const total = groups.reduce((n, [, g]) => n + g.bytes, 0) || 1;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_1fr]">
      <div className="grid content-start gap-3">
        <h3 className="text-sm font-medium">By type</h3>
        <ul className="grid gap-2.5">
          {groups.map(([type, g]) => (
            <li key={type} className="grid gap-1">
              <div className="flex justify-between gap-2 text-sm">
                <span>
                  {TYPE_LABEL[type] ?? type}{" "}
                  <span className="text-muted-foreground">({g.count})</span>
                </span>
                <span className="tabular-nums">{formatBytes(g.bytes)}</span>
              </div>
              <div className="h-2 rounded-full bg-muted" aria-hidden>
                <div
                  className="h-2 rounded-full"
                  style={{
                    width: `${Math.max(2, (g.bytes / total) * 100)}%`,
                    background: "var(--chart-series)",
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Largest {resources.length} requests from the latest check.
        </p>
      </div>
      <div className="max-h-96 overflow-auto rounded-lg border">
        <table className="w-full text-sm">
          <caption className="sr-only">Largest resources from the latest check</caption>
          <thead className="sticky top-0 bg-background">
            <tr className="border-b text-left">
              <th scope="col" className="px-3 py-2 font-medium">
                Resource
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Type
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Size
              </th>
            </tr>
          </thead>
          <tbody>
            {resources.map((r) => (
              <tr key={r.url} className="border-b last:border-0">
                <td className="max-w-0 px-3 py-1.5">
                  <span className="block truncate" title={r.url}>
                    {shortUrl(r.url)}
                  </span>
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap">{TYPE_LABEL[r.type] ?? r.type}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {formatBytes(r.bytes)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
