import { useId, useState, type PointerEvent } from "react";
import type { CashSeries } from "@/lib/dashboard-cash";

const euros = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const shortEuros = new Intl.NumberFormat("es-ES", {
  style: "currency",
  currency: "EUR",
  notation: "compact",
  maximumFractionDigits: 1,
});
export const euro = (cents: number) => euros.format(cents / 100);
const clock = new Intl.DateTimeFormat("es-ES", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Madrid",
});

/** Plot actual event times, without interpolating revenue between payments. */
export function CashTimeline({ series }: { series: CashSeries }) {
  const gradient = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const { points } = series;
  if (!series.count)
    return (
      <p className="premium-empty" role="status">
        Aún no hay ingresos hoy.
      </p>
    );
  const first = points[0],
    last = points.at(-1)!;
  const span = Math.max(last.at - first.at, 1);
  const min = points.reduce((n, p) => Math.min(n, p.cents), 0);
  const max = points.reduce((n, p) => Math.max(n, p.cents), 0);
  const y = (value: number) => 100 - (100 * (value - min)) / Math.max(1, max - min);
  const x = (at: number) => (100 * (at - first.at)) / span;
  const path =
    `M0 ${y(0)}` +
    points
      .slice(1)
      .map((p) => `H${x(p.at)}V${y(p.cents)}`)
      .join("");
  const focus = selected === null ? last : (points[selected] ?? last);
  const label = `${clock.format(focus.at)} · ${euro(focus.cents)}`;
  // The range counts events for keyboard users. Pointer coordinates represent
  // elapsed time, so map them back to the last posted movement.
  const scrub = (event: PointerEvent<HTMLInputElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const at = first.at + (span * (event.clientX - bounds.left)) / bounds.width;
    let low = 0,
      high = points.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (points[mid].at <= at) low = mid;
      else high = mid - 1;
    }
    setSelected(low);
  };
  return (
    <figure className="snoop-timeline">
      <figcaption>
        <span>Ingresos acumulados</span>
        {selected !== null && <span>{label}</span>}
      </figcaption>
      <div className="snoop-cash-plot">
        <div className="snoop-cash-scale" aria-hidden="true">
          {[max, (max + min) / 2, min].map((cents, index) => (
            <span key={index}>{shortEuros.format(cents / 100)}</span>
          ))}
        </div>
        <div className="snoop-cash-curve">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Ingresos acumulados hasta las ${clock.format(last.at)}, ${euro(last.cents)}`}
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".33" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
              </linearGradient>
            </defs>
            {[0, 25, 50, 75, 100].map((level) => (
              <path
                className="snoop-approved-cash-bars"
                key={level}
                d={`M0 ${level}H100`}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path d={`${path}V${y(0)}H0Z`} fill={`url(#${gradient})`} />
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span
            className="snoop-cash-marker"
            style={{ left: x(focus.at) + "%", top: y(focus.cents) + "%" }}
          />
          <input
            type="range"
            min={0}
            max={points.length - 1}
            value={selected ?? points.length - 1}
            aria-label="Consultar los ingresos por movimiento"
            aria-valuetext={label}
            onChange={(event) => setSelected(event.target.valueAsNumber)}
            onBlur={() => setSelected(null)}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              scrub(event);
            }}
            onPointerMove={scrub}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") setSelected(null);
            }}
          />
          <div className="snoop-cash-time" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((tick) => (
              <span key={tick}>{clock.format(first.at + (tick * span) / 4)}</span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

export function CashBreakdown({ series, wallet }: { series: CashSeries; wallet: boolean }) {
  const { receipts, count } = series;
  const items = [
    { label: "Pedidos", value: receipts.order, color: "var(--snoop-accent)" },
    { label: "Cuotas", value: receipts.fee, color: "var(--snoop-electric)" },
    ...(wallet
      ? [{ label: "Recargas netas", value: receipts.topup, color: "var(--snoop-teal)" }]
      : []),
  ];
  const total = items.reduce((sum, item) => sum + item.value, 0);
  // A net reversal cannot be a percentage of positive receipts.
  const proportional = total > 0 && items.every(({ value }) => value >= 0);
  return (
    <section className="snoop-cash-breakdown" aria-labelledby="breakdown-title">
      <h2 id="breakdown-title">Desglose de ingresos</h2>
      <div className="snoop-breakdown-summary">
        {proportional && (
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {items.map(({ color, value, label }, index) => {
              const previous = items.slice(0, index).reduce((sum, item) => sum + item.value, 0);
              return (
                <circle
                  key={label}
                  cx="50"
                  cy="50"
                  r="44"
                  pathLength="100"
                  fill="none"
                  strokeWidth="9"
                  stroke={color}
                  strokeDasharray={`${(100 * value) / total} 100`}
                  strokeDashoffset={(-100 * previous) / total}
                  transform="rotate(-90 50 50)"
                />
              );
            })}
          </svg>
        )}
        <p>
          <b>{count}</b>
          {count === 1 ? "Movimiento" : "Movimientos"}
        </p>
      </div>
      <dl>
        {items.map(({ color, value, label }) => (
          <div key={label}>
            <dt>
              <span style={{ backgroundColor: color }} />
              {label}
            </dt>
            <dd>{euro(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
