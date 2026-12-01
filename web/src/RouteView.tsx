import type { DayType, HourReliability, Reliability, RouteDetail, RouteReliability } from "./api";
import { withWindow } from "./api";
import { combined, count, delay, kind, pct, routeName } from "./format";
import HourChart from "./HourChart";
import { href, useApi, type Loaded } from "./hooks";
import { Problem, RouteChip, Section, WindowNote } from "./parts";

function Stat({ label, r, arrival }: { label: string; r: Reliability | undefined; arrival?: boolean }) {
  if (!r || !r.observed) return null;
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{pct(r.on_time_rate)}</span>
      <span className="muted small">
        typically {delay(r.median_delay_s)}, 1 in 10 {delay(r.p90_delay_s)} or worse
        {arrival ? "" : ` · ${pct(r.early / r.observed)} early`} · {count(r.observed)} seen
      </span>
    </div>
  );
}

export default function RouteView({
  id,
  detail,
  dayType,
}: {
  id: string;
  detail: Loaded<RouteDetail>;
  dayType: DayType | null;
}) {
  const rel = useApi<RouteReliability>(withWindow(`/routes/${encodeURIComponent(id)}/reliability`, dayType));
  const hours = useApi<HourReliability>(withWindow(`/reliability/hours?route_id=${encodeURIComponent(id)}`, dayType));
  const route = detail.data?.route ?? rel.data?.route;
  const all = rel.data ? combined(rel.data.directions.flatMap((d) => d.kinds)) : null;
  const headsign = (dir: number | null) =>
    detail.data?.directions.find((d) => d.direction_id === dir)?.headsign ?? `Direction ${dir ?? "–"}`;

  return (
    <>
      <a className="back" href={href({ name: "home" })}>
        ← All routes
      </a>
      <section className="section">
        <h1 className="title">
          {route && <RouteChip route={route} />} {route ? route.long_name || routeName(route) : id}
        </h1>
        <p className="eyebrow">On time</p>
        <p className="hero">{all?.rate != null ? pct(all.rate) : "–"}</p>
        {rel.data && <WindowNote w={rel.data} />}
        <Problem error={rel.error ?? detail.error} what="this route" />
      </section>

      {rel.data?.directions.map((d) => (
        <Section key={String(d.direction_id)} title={`To ${headsign(d.direction_id)}`}>
          <div className="stats">
            <Stat label="Leaving the first stop" r={kind(d.kinds, "first_stop")} />
            <Stat label="Leaving timepoints on the way" r={kind(d.kinds, "timepoint")} />
            <Stat label="Reaching the last stop" r={kind(d.kinds, "last_stop")} arrival />
          </div>
        </Section>
      ))}

      {hours.data && (
        <Section title="Through the day">
          <HourChart data={hours.data} />
        </Section>
      )}

      {detail.data?.directions.map((d) => (
        <Section key={"stops" + d.direction_id} title={`Stops to ${d.headsign ?? "–"}`}>
          <details>
            <summary>
              {d.stops.length} stops, {d.stops.filter((s) => s.timepoint).length} timepoints
            </summary>
            <ol className="list stops">
              {d.stops.map((s) => (
                <li key={s.stop_sequence}>
                  <a className={"row" + (s.timepoint ? " timepoint" : "")} href={href({ name: "stop", id: s.stop_id })}>
                    <span className="dot" aria-hidden />
                    <span className="row-main">{s.stop_name}</span>
                    {s.timepoint && <span className="muted small">timepoint</span>}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        </Section>
      ))}
      {detail.data && detail.data.service_date === null && (
        <p className="muted">This route has no service in the coming week.</p>
      )}
    </>
  );
}

