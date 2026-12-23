import type { DayType, Departure, StopDepartures, StopDetail, StopReliability } from "./api";
import { withWindow } from "./api";
import { clock, combined, delay } from "./format";
import { href, useApi, type Loaded } from "./hooks";
import { Meter, Problem, RouteChip, Section, WindowNote } from "./parts";

const REFRESH_MS = 30_000; // the logger saves a new snapshot every 30 s

const FEED_PROBLEM: Record<string, string> = {
  stale: "DRT's live feed has stopped updating.",
  empty: "DRT's live feed is empty right now (it usually is around 3 am).",
  missing: "No live predictions are available.",
};

function minutesAway(iso: string, now: string): string {
  const m = Math.round((Date.parse(iso) - Date.parse(now)) / 60_000);
  return m <= 0 ? "now" : `${m} min`;
}

/** Status: a colored dot beside a word, never color alone. */
function Status({ d }: { d: Departure }) {
  switch (d.status) {
    case "live":
      return (
        <span className="status">
          <span className="status-dot good" aria-hidden /> Live
        </span>
      );
    case "not_started":
      return <span className="status muted">Predicted</span>;
    case "cancelled":
      return (
        <span className="status">
          <span className="status-dot critical" aria-hidden /> Cancelled
        </span>
      );
    case "skipped":
      return (
        <span className="status">
          <span className="status-dot serious" aria-hidden /> Not stopping
        </span>
      );
    default:
      return <span className="status muted">Scheduled</span>;
  }
}

function Departures({ id }: { id: string }) {
  const deps = useApi<StopDepartures>(`/stops/${encodeURIComponent(id)}/departures?limit=12`, REFRESH_MS);
  const data = deps.data;
  return (
    <Section title="Next departures" aside={data && <span className="muted small">updated {clock(data.now)}</span>}>
      <Problem error={deps.error} what="departures" />
      {data && data.realtime.status !== "ok" && (
        <p className="note small">
          {FEED_PROBLEM[data.realtime.status]} These are scheduled times.
        </p>
      )}
      {data && data.departures.length === 0 && <p className="muted">No departures in the next 90 minutes.</p>}
      <ul className="list">
        {data?.departures.map((d) => {
          const when = d.predicted ?? d.scheduled;
          const off = d.status === "cancelled" || d.status === "skipped";
          return (
            <li key={d.trip_id + d.scheduled} className={"departure" + (off ? " off" : "")}>
              <RouteChip route={d.route} />
              <span className="row-main">
                {d.headsign ?? d.route.long_name}
                <span className="muted small">
                  {" "}
                  scheduled {clock(d.scheduled)}
                  {d.predicted && d.delay_s != null && Math.abs(d.delay_s) >= 60 && ` · ${delay(d.delay_s)}`}
                </span>
              </span>
              <span className="when">
                <strong>{off ? clock(d.scheduled) : minutesAway(when, data.now)}</strong>
                <Status d={d} />
              </span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export default function StopView({ id, detail, dayType }: { id: string; detail: Loaded<StopDetail>; dayType: DayType | null }) {
  const rel = useApi<StopReliability>(withWindow(`/stops/${encodeURIComponent(id)}/reliability`, dayType));
  const stop = detail.data;
  const all = rel.data ? combined(rel.data.all_routes) : null;

  return (
    <>
      <a className="back" href={href({ name: "home" })}>
        ← All routes
      </a>
      <section className="section">
        <h1 className="title">{stop?.stop_name ?? rel.data?.stop.stop_name ?? "Stop"}</h1>
        {stop?.stop_code && <p className="muted small">Stop #{stop.stop_code}</p>}
        <Problem error={detail.error} what="this stop" />
        {stop && stop.routes.length > 0 && (
          <p className="chips">
            {stop.routes
              .filter((r, i, a) => a.findIndex((x) => x.route.route_id === r.route.route_id) === i)
              .map((r) => (
                <a key={r.route.route_id} href={href({ name: "route", id: r.route.route_id })} aria-label={`Route ${r.route.short_name}`}>
                  <RouteChip route={r.route} />
                </a>
              ))}
          </p>
        )}
        <p className="small plan-link">
          <a href={href({ name: "plan", from: id })}>Plan a trip from here</a>
        </p>
      </section>

      <Departures id={id} />

      <Section title="On time here">
        <Problem error={rel.error} what="reliability" />
        {rel.data && (
          <>
            <WindowNote w={rel.data} />
            {all?.observed ? (
              <ul className="list">
                <li className="row">
                  <span className="row-main">
                    <strong>All routes</strong>
                  </span>
                  <Meter rate={all.rate} label="All routes on time" />
                </li>
                {rel.data.routes.map((r) => (
                  <li key={r.route.route_id}>
                    <a className="row" href={href({ name: "route", id: r.route.route_id })}>
                      <RouteChip route={r.route} />
                      <span className="row-main">{r.route.long_name}</span>
                      <Meter rate={combined(r.kinds).rate} label="On time" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                Not scored here: on time is measured at timepoints and last stops only.
              </p>
            )}
          </>
        )}
      </Section>
    </>
  );
}
