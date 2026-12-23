import { useId, useState, type FormEvent } from "react";
import type { Plan, PlanOption, RideLeg, Stop, StopRef, StopSearch, WalkLeg } from "./api";
import { arriveBy, clock, day, hhmm, inAnHour, minutes, oddsText, serviceToday } from "./format";
import { go, href, useApi, useDebounced, type PlanQuery } from "./hooks";
import { Meter, Problem, RouteChip, Section } from "./parts";

type Picked = Pick<Stop, "stop_id"> & Partial<Pick<Stop, "stop_name" | "stop_code">>;

// Stops picked or planned between since the page loaded, by id. The form starts again
// from the URL whenever it changes, and this keeps it from asking the API for the names
// it just had.
const known = new Map<string, Picked>();

function fromUrl(id: string | undefined): Picked | null {
  return id ? (known.get(id) ?? { stop_id: id }) : null;
}

/** A stop: search by name or sign number, pick one, change it. */
function StopField({ label, value, onChange }: { label: string; value: Picked | null; onChange: (s: Picked | null) => void }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [changing, setChanging] = useState(false);
  const query = useDebounced(q.trim(), 250);
  const found = useApi<StopSearch>(
    !value && query.length >= 2 ? `/stops/search?limit=6&q=${encodeURIComponent(query)}` : null,
  );
  // A stop from the URL comes as its id alone: its name comes from the plan, once that's
  // in, or from the stop's own page, which only knows stops in today's timetable.
  const named = useApi<Stop>(value && !value.stop_name ? `/stops/${encodeURIComponent(value.stop_id)}` : null);
  const fromPlan = value ? known.get(value.stop_id) : undefined;
  const stop = value?.stop_name ? value : fromPlan?.stop_name ? fromPlan : named.data;

  const pick = (s: Stop) => {
    known.set(s.stop_id, s);
    onChange(s);
  };

  if (value) {
    return (
      <div className="field">
        <span className="field-label" id={id}>
          {label}
        </span>
        <div className="picked" aria-labelledby={id}>
          <span className="row-main">
            {stop ? stop.stop_name : named.error ? `No stop ${value.stop_id}` : "…"}
            {stop?.stop_code && <span className="muted small"> #{stop.stop_code}</span>}
          </span>
          <button
            type="button"
            className="link"
            onClick={() => {
              setQ("");
              setChanging(true);
              onChange(null);
            }}
          >
            Change
          </button>
        </div>
      </div>
    );
  }
  const results = found.data?.results ?? [];
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="search"
        placeholder="Street names or the number on the sign"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // Enter picks the first match rather than sending the form half filled in.
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (results[0]) pick(results[0]);
        }}
        autoComplete="off"
        autoFocus={changing}
      />
      {/* 422: only words like "at" or a single letter, which the API won't search on */}
      {(found.error || (found.data && results.length === 0)) && <p className="muted small">No stops match.</p>}
      {results.length > 0 && (
        <ul className="list">
          {results.map((s) => (
            <li key={s.stop_id}>
              <button type="button" className="row" onClick={() => pick(s)}>
                <span className="row-main">{s.stop_name}</span>
                {s.stop_code && <span className="muted small">#{s.stop_code}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function stopName(s: StopRef): string {
  return s.stop_name ?? `Stop ${s.stop_id}`;
}

function Leg({ leg }: { leg: RideLeg | WalkLeg }) {
  if (leg.kind === "walk") {
    return (
      <li className="leg">
        <span className="chip walk">Walk</span>
        <span className="row-main">
          {Math.max(1, Math.round(leg.seconds / 60))} min to {stopName(leg.to_stop)}
        </span>
      </li>
    );
  }
  const r = leg.route;
  return (
    <li className="leg">
      <a href={href({ name: "route", id: r.route_id })} aria-label={`Route ${r.short_name ?? r.route_id}`}>
        <RouteChip route={r} />
      </a>
      <span className="row-main">
        {leg.headsign ?? r.long_name}
        <span className="leg-stops small">
          <span>
            <span className="leg-time">{clock(leg.departs)}</span>{" "}
            <a className="plain" href={href({ name: "stop", id: leg.from_stop.stop_id })}>
              {stopName(leg.from_stop)}
            </a>
          </span>
          <span>
            <span className="leg-time">{clock(leg.arrives)}</span>{" "}
            <a className="plain" href={href({ name: "stop", id: leg.to_stop.stop_id })}>
              {stopName(leg.to_stop)}
            </a>
          </span>
        </span>
      </span>
    </li>
  );
}

function Option({ o }: { o: PlanOption }) {
  const changes = o.changes === 0 ? "no changes" : o.changes === 1 ? "1 change" : `${o.changes} changes`;
  return (
    <li className="option">
      <div className="option-head">
        <span>
          <strong>{clock(o.departs)}</strong> → <strong>{clock(o.arrives)}</strong>
          <span className="muted small"> · {o.odds ? changes : "on foot"}</span>
        </span>
        {o.odds && <Meter rate={o.odds.rate} label="Made it" />}
      </div>
      <p className="small">{o.odds ? oddsText(o.odds) : "No bus to miss."}</p>
      <ol className="legs">
        {o.legs.map((leg, i) => (
          <Leg key={i} leg={leg} />
        ))}
      </ol>
    </li>
  );
}

function HistoryNote({ plan }: { plan: Plan }) {
  const { first_date, last_date, excluded } = plan.history;
  return (
    <p className="muted small">
      {first_date && last_date
        ? `Each way replayed on the days its buses ran, ${day(first_date)} – ${day(last_date)}, with the times they were observed.`
        : "No past days to replay."}
      {excluded.length > 0 && ` Left out for low coverage: ${excluded.map((e) => day(e.service_date)).join(", ")}.`}{" "}
      Times are scheduled. A change takes at least 2 minutes; walks are up to 400 m, in a straight line.{" "}
      <a href={href({ name: "about" })}>How it's worked out</a>
    </p>
  );
}

/** #/plan: ways to get between two stops by a time, each with how often it made it. The
 * form starts from the URL, and sending it changes the URL, which asks for the plan; App
 * remounts this page on each URL, so the back button brings back the form with its plan. */
export default function PlanView({ view }: { view: PlanQuery }) {
  const [today] = useState(() => serviceToday());
  const [from, setFrom] = useState(() => fromUrl(view.from));
  const [to, setTo] = useState(() => fromUrl(view.to));
  const [by, setBy] = useState(() => {
    const m = minutes(view.by);
    return m == null ? inAnHour() : hhmm(m);
  });
  const [date, setDate] = useState(view.date ?? today);

  const byMin = minutes(view.by);
  const path =
    view.from && view.to && byMin != null
      ? "/plan?" +
        new URLSearchParams({ from: view.from, to: view.to, arrive_by: arriveBy(byMin), date: view.date ?? today })
      : null;
  const plan = useApi<Plan>(path);
  if (plan.data) {
    for (const s of [plan.data.from_stop, plan.data.to_stop]) known.set(s.stop_id, s);
  }

  const formMin = minutes(by);
  const same = from != null && to != null && from.stop_id === to.stop_id;
  const ready = from != null && to != null && !same && formMin != null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    go({ name: "plan", from: from.stop_id, to: to.stop_id, by, date: date && date !== today ? date : undefined });
  };

  const data = plan.data;
  return (
    <>
      <a className="back" href={href({ name: "home" })}>
        ← All routes
      </a>
      <section className="section">
        <h1 className="title">Plan a trip</h1>
        <p className="small">
          Ways to get from one stop to another by a time, each with how often it made it in time
          on the days its buses ran before.
        </p>
      </section>

      <form className="section plan-form" onSubmit={submit}>
        <StopField label="From" value={from} onChange={setFrom} />
        <button
          type="button"
          className="link swap"
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
          disabled={!from && !to}
        >
          ⇅ Swap
        </button>
        <StopField label="To" value={to} onChange={setTo} />
        <div className="field-row">
          <div className="field">
            <label className="field-label" htmlFor="plan-by">
              Arrive by
            </label>
            <input id="plan-by" type="time" value={by} onChange={(e) => setBy(e.target.value)} required />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="plan-date">
              Day
            </label>
            <input id="plan-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        {formMin != null && formMin < 4 * 60 && (
          <p className="muted small">Before 4 am is the night after {day(date || today)}.</p>
        )}
        {same && <p className="muted small">Pick two different stops.</p>}
        <button type="submit" className="primary" disabled={!ready}>
          Find trips
        </button>
      </form>

      {path && (
        <Section
          title="Ways there"
          aside={data && <span className="muted small">by {clock(data.arrive_by)}, {day(data.service_date)}</span>}
        >
          <Problem error={plan.error} what="trips" />
          {plan.loading && <p className="muted">Finding trips… the first plan of a day takes a few seconds.</p>}
          {data && data.options.length === 0 && (
            <p>
              No way there by {clock(data.arrive_by)}: nothing found within 4 hours, on buses and walks of up to 400 m.
            </p>
          )}
          {data && data.options.length > 0 && (
            <>
              <ol className="list options">
                {data.options.map((o) => (
                  <Option key={o.departs} o={o} />
                ))}
              </ol>
              <HistoryNote plan={data} />
            </>
          )}
        </Section>
      )}
    </>
  );
}
