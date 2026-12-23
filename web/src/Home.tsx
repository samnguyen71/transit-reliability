import { useMemo, useState } from "react";
import type { DayType, HourReliability, NetworkReliability, Route, StopSearch } from "./api";
import { withWindow } from "./api";
import { combined, pct, routeName } from "./format";
import HourChart from "./HourChart";
import { href, useApi, useDebounced, type Loaded } from "./hooks";
import { Meter, Problem, RouteChip, Section, WindowNote } from "./parts";

function Search() {
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), 250);
  const found = useApi<StopSearch>(
    query.length >= 2 ? `/stops/search?limit=8&q=${encodeURIComponent(query)}` : null,
  );
  return (
    <div className="search">
      <label htmlFor="stop-search">Find a stop</label>
      <input
        id="stop-search"
        type="search"
        placeholder="Street names or the number on the sign"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
      />
      {/* 422: only words like "at" or a single letter, which the API won't search on */}
      {found.error && <p className="muted small">No stops match.</p>}
      {found.data && (
        <ul className="list">
          {found.data.results.length === 0 && <li className="muted small">No stops match.</li>}
          {found.data.results.map((s) => (
            <li key={s.stop_id}>
              <a className="row" href={href({ name: "stop", id: s.stop_id })}>
                <span className="row-main">{s.stop_name}</span>
                {s.stop_code && <span className="muted small">#{s.stop_code}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Sort = "number" | "worst";

export default function Home({
  routes,
  net,
  dayType,
}: {
  routes: Loaded<Route[]>;
  net: Loaded<NetworkReliability>;
  dayType: DayType | null;
}) {
  const hours = useApi<HourReliability>(withWindow("/reliability/hours", dayType));
  const [sort, setSort] = useState<Sort>("number");
  const rates = useMemo(
    () => new Map((net.data?.routes ?? []).map((r) => [r.route_id, combined(r.kinds)])),
    [net.data],
  );
  const total = net.data ? combined(net.data.network) : null;

  const rows = useMemo(() => {
    const list = (routes.data ?? []).map((route) => ({ route, ...(rates.get(route.route_id) ?? { rate: null, observed: 0 }) }));
    if (sort === "worst") {
      // Routes without observations go last, whichever way.
      list.sort((a, b) => (a.rate ?? 2) - (b.rate ?? 2));
    }
    return list;
  }, [routes.data, rates, sort]);

  return (
    <>
      <section className="section">
        <p className="eyebrow">Buses on time</p>
        <p className="hero">{pct(total?.rate)}</p>
        <p className="small">
          of timed departures and last-stop arrivals, from 1 minute early to 5 minutes late.{" "}
          <a href={href({ name: "about" })}>How it's measured</a>
        </p>
        {net.data && <WindowNote w={net.data} />}
        <Problem error={net.error} what="reliability" />
      </section>

      <section className="section">
        <a className="row" href={href({ name: "plan" })}>
          <span className="row-main">
            <strong>Plan a trip</strong>
            <br />
            <span className="muted small">Ways to get there by a time, and how often each made it</span>
          </span>
          <span aria-hidden>→</span>
        </a>
      </section>

      <Search />

      <Section title="Through the day">
        <Problem error={hours.error} what="on time by hour" />
        {hours.data && <HourChart data={hours.data} />}
      </Section>

      <Section
        title="Routes"
        aside={
          <div className="segmented" role="group" aria-label="Sort routes">
            <button aria-pressed={sort === "number"} onClick={() => setSort("number")}>
              By number
            </button>
            <button aria-pressed={sort === "worst"} onClick={() => setSort("worst")}>
              Least on time
            </button>
          </div>
        }
      >
        <Problem error={routes.error} what="routes" />
        {routes.loading && !routes.data && <p className="muted">Loading…</p>}
        <ul className="list">
          {rows.map(({ route, rate }) => (
            <li key={route.route_id}>
              <a className="row" href={href({ name: "route", id: route.route_id })}>
                <RouteChip route={route} />
                <span className="row-main">{route.long_name || routeName(route)}</span>
                <Meter rate={rate} label="On time" />
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
