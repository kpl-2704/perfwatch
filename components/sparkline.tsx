/**
 * Tiny inline-SVG trend line (no chart library, so it costs nothing on the
 * overview page). Decorative: callers must provide the text equivalent
 * (e.g. the current value with its rating) next to it.
 */
export function Sparkline({
  values,
  width = 96,
  height = 28,
  domain,
}: {
  values: number[];
  width?: number;
  height?: number;
  /** Fixed [min, max]; defaults to the data range with a little padding. */
  domain?: [number, number];
}) {
  if (values.length < 2) {
    return (
      <span className="inline-block text-xs text-muted-foreground" style={{ width }}>
        –
      </span>
    );
  }
  const pad = 3; // keeps the end dot inside the box
  const lo = domain?.[0] ?? Math.min(...values);
  const hi = domain?.[1] ?? Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - pad * 2);
  const y = (v: number) => pad + (1 - (v - lo) / span) * (height - pad * 2);
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = values.length - 1;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
      focusable="false"
      className="overflow-visible"
    >
      <polyline
        points={points}
        // var() only works in style, not in SVG presentation attributes.
        style={{ fill: "none", stroke: "var(--chart-series)" }}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle
        cx={x(last)}
        cy={y(values[last]!)}
        r={2.5}
        style={{ fill: "var(--chart-series)", stroke: "var(--background)" }}
        strokeWidth={1.5}
      />
    </svg>
  );
}
