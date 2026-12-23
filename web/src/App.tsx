import { useEffect, useMemo, useRef, useState } from "react";
import About from "./About";
import type { DayType, NetworkReliability, NetworkRoute, Route, RouteDetail, StopDetail } from "./api";
import { withWindow } from "./api";
import Home from "./Home";
import { combined } from "./format";
import { go, href, useApi, useView } from "./hooks";
import MapView, { type NetworkLayer } from "./MapView";
import PlanView from "./PlanView";
import RouteView from "./RouteView";
import StopView from "./StopView";

const REPO = "https://github.com/samnguyen71/transit-reliability";
const LICENCE = "https://durham.ca/en/regional-government/open-data.aspx";

const DAY_TYPES: [DayType | null, string][] = [
  [null, "All days"],
  ["weekday", "Weekdays"],
  ["weekend", "Weekends"],
];

function savedDayType(): DayType | null {
  try {
    const v = localStorage.getItem("dayType");
    return v === "weekday" || v === "weekend" ? v : null;
  } catch {
    return null;
  }
}

export default function App() {
  const view = useView();
  const [dayType, setDayType] = useState<DayType | null>(savedDayType);
  useEffect(() => {
    try {
      if (dayType) localStorage.setItem("dayType", dayType);
      else localStorage.removeItem("dayType");
    } catch {
      // private window or blocked storage: the choice just isn't remembered
    }
  }, [dayType]);

  const routes = useApi<Route[]>("/routes");
  const net = useApi<NetworkReliability>(withWindow("/reliability/routes", dayType));
  const shapes = useApi<NetworkRoute[]>("/routes/shapes");
  const network = useMemo<NetworkLayer | null>(() => {
    if (!shapes.data || !net.data) return null;
    return {
      routes: shapes.data,
      rates: new Map(net.data.routes.map((r) => [r.route_id, combined(r.kinds).rate])),
      networkRate: combined(net.data.network).rate,
    };
  }, [shapes.data, net.data]);

  // The route on the map: the one being viewed, and still the same one after following a
  // link from it to one of its stops. Home, the method page and the planner clear it.
  const lastRoute = useRef<string | null>(null);
  if (view.name === "route") lastRoute.current = view.id;
  const overview = view.name === "home" || view.name === "about" || view.name === "plan"; // the map shows the network
  if (overview) lastRoute.current = null;
  const mapRoute = lastRoute.current;
  const detail = useApi<RouteDetail>(mapRoute ? `/routes/${encodeURIComponent(mapRoute)}` : null);
  const stop = useApi<StopDetail>(view.name === "stop" ? `/stops/${encodeURIComponent(view.id)}` : null);

  // A new view starts at the top of the panel.
  const panel = useRef<HTMLElement>(null);
  const key = href(view);
  useEffect(() => {
    panel.current?.scrollTo({ top: 0 });
  }, [key]);

  return (
    <div className="app">
      <aside className="panel" ref={panel}>
        <header className="top">
          <a className="brand" href={href({ name: "home" })}>
            DRT on time
          </a>
          {/* The planner replays the trips' own days, so the day type does nothing there. */}
          {view.name !== "plan" && (
            <div className="segmented" role="group" aria-label="Days counted">
              {DAY_TYPES.map(([value, label]) => (
                <button key={label} aria-pressed={dayType === value} onClick={() => setDayType(value)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </header>
        <main>
          {view.name === "home" && <Home routes={routes} net={net} dayType={dayType} />}
          {view.name === "about" && <About />}
          {view.name === "route" && <RouteView key={view.id} id={view.id} detail={detail} dayType={dayType} />}
          {view.name === "stop" && <StopView key={view.id} id={view.id} detail={stop} dayType={dayType} />}
          {view.name === "plan" && <PlanView key={key} view={view} />}
        </main>
        <footer className="muted small">
          <p>
            Durham Region Transit's live feed, logged every 30 s and compared with the schedule.
            Not affiliated with DRT.
          </p>
          <p>
            Contains public sector information made available under The Regional Municipality of
            Durham's <a href={LICENCE}>Open Data Licence</a>.
          </p>
          <p>
            <a href={href({ name: "plan" })}>Plan a trip</a> · <a href={href({ name: "about" })}>How it's measured</a> ·{" "}
            <a href={REPO}>Code</a> ·{" "}
            <a href="/api/docs">API</a>
          </p>
        </footer>
      </aside>
      <MapView
        network={overview ? network : null}
        onRouteClick={(id) => go({ name: "route", id })}
        route={detail.data}
        stop={view.name === "stop" ? stop.data : null}
        onStopClick={(id) => go({ name: "stop", id })}
      />
    </div>
  );
}
