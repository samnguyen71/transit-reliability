import type { ReactNode } from "react";
import type { Route, Window } from "./api";
import { day, inkOn, pct, routeColor } from "./format";

/** The route's number on its own color, as on DRT's signs. */
export function RouteChip({ route }: { route: Route }) {
  const bg = routeColor(route);
  return (
    <span className="chip" style={{ background: bg, color: inkOn(bg) }}>
      {route.short_name || route.route_id}
    </span>
  );
}

/** One rate as a thin bar on a lighter track of the same blue, value beside it in text ink. */
export function Meter({ rate, label }: { rate: number | null; label: string }) {
  return (
    <span className="meter" role="img" aria-label={`${label}: ${pct(rate)}`}>
      <span className="meter-track">
        {rate != null && <span className="meter-fill" style={{ width: `${rate * 100}%` }} />}
      </span>
      <span className="meter-value">{pct(rate)}</span>
    </span>
  );
}

/** The dates an answer covers, and the ones left out for low coverage. */
export function WindowNote({ w }: { w: Window }) {
  const kind = w.day_type === "weekday" ? " weekdays" : w.day_type === "weekend" ? " weekend days" : " days";
  return (
    <p className="muted small">
      {day(w.start)} – {day(w.end)} · {w.dates}
      {kind}
      {w.excluded.length > 0 && (
        <>
          {" "}
          · left out: {w.excluded.map((e) => `${day(e.service_date)} (${pct(e.coverage)} observed)`).join(", ")}
        </>
      )}
    </p>
  );
}

export function Problem({ error, what }: { error: Error | null; what: string }) {
  if (!error) return null;
  return (
    <p className="problem" role="alert">
      Couldn't load {what}: {error.message}
    </p>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
