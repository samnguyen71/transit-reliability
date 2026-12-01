import { useState } from "react";
import type { HourReliability } from "./api";
import { combined, count, hourLabel, pct } from "./format";

// Hours of the service day in order: from 4 am, with the trips after midnight (hours 0-3,
// which stay on their service date) at the end.
const serviceOrder = (h: number) => (h < 4 ? h + 24 : h);
const FEW = 30; // fewer observed visits than this: drawn faded, and the tooltip says so

const W = 340;
const H = 150;
const M = { top: 8, right: 4, bottom: 20, left: 34 };
const BAR_MAX = 24;
const RADIUS = 4;

/** A column with a 4px rounded top, square at the baseline. */
function column(x: number, y: number, w: number, base: number): string {
  const r = Math.min(RADIUS, w / 2, base - y);
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`;
}

export default function HourChart({ data }: { data: HourReliability }) {
  const [hover, setHover] = useState<number | null>(null);
  const rows = data.hours
    .map((h) => ({ hour: h.hour, ...combined(h.kinds) }))
    .filter((r) => r.observed > 0)
    .sort((a, b) => serviceOrder(a.hour) - serviceOrder(b.hour));
  if (!rows.length) return <p className="muted">No observed departures in this window.</p>;

  const first = serviceOrder(rows[0].hour);
  const last = serviceOrder(rows[rows.length - 1].hour);
  const slots = last - first + 1;
  const band = (W - M.left - M.right) / slots;
  const bar = Math.min(BAR_MAX, band - 2); // at least the 2px surface gap between columns
  const base = H - M.bottom;
  const y = (rate: number) => M.top + (1 - rate) * (base - M.top);
  const x = (h: number) => M.left + (serviceOrder(h) - first) * band + (band - bar) / 2;
  const shown = rows.find((r) => r.hour === hover);

  return (
    <figure className="chart">
      <figcaption>
        <strong>On time by scheduled hour</strong>
        <span className="muted"> · departures and last-stop arrivals</span>
      </figcaption>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="On time by scheduled hour; see the table below">
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line className={t === 0 ? "axis" : "grid"} x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} />
              <text className="tick" x={M.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
                {pct(t)}
              </text>
            </g>
          ))}
          {rows.map((r) => (
            <g
              key={r.hour}
              tabIndex={0}
              aria-label={`${hourLabel(r.hour)}: ${pct(r.rate)} on time of ${count(r.observed)}`}
              onMouseEnter={() => setHover(r.hour)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(r.hour)}
              onBlur={() => setHover(null)}
            >
              {/* The hit target is the whole band, taller and wider than the column. */}
              <rect x={x(r.hour) - (band - bar) / 2} y={M.top} width={band} height={base - M.top} fill="transparent" />
              <path
                className={"bar" + (r.observed < FEW ? " few" : "") + (hover === r.hour ? " on" : "")}
                d={column(x(r.hour), y(r.rate ?? 0), bar, base)}
              />
            </g>
          ))}
          {rows
            .filter((r) => r.hour % 3 === 0 || r.hour === rows[0].hour)
            .map((r) => (
              <text key={r.hour} className="tick" x={x(r.hour) + bar / 2} y={H - 4} textAnchor="middle">
                {hourLabel(r.hour).replace(" ", "")}
              </text>
            ))}
        </svg>
        {shown && (
          <div
            className="tooltip"
            style={{ left: `${((x(shown.hour) + bar / 2) / W) * 100}%`, top: `${(y(shown.rate ?? 0) / H) * 100}%` }}
          >
            <strong>{hourLabel(shown.hour)}</strong>
            <span>
              {pct(shown.rate)} on time · {count(shown.on_time)} of {count(shown.observed)}
            </span>
            {shown.observed < FEW && <span className="muted">Few observations</span>}
          </div>
        )}
      </div>
      <details>
        <summary>Table</summary>
        <table>
          <thead>
            <tr>
              <th>Hour</th>
              <th>On time</th>
              <th>Observed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.hour}>
                <td>{hourLabel(r.hour)}</td>
                <td>{pct(r.rate)}</td>
                <td>{count(r.observed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
