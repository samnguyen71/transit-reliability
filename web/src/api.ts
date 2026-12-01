// The API's responses, as in api/transit_api/models.py (which /api/docs also shows).
// Only the fields the page uses are listed.

export type Kind = "first_stop" | "timepoint" | "last_stop";
export type DayType = "weekday" | "weekend";

export interface Route {
  route_id: string;
  short_name: string | null;
  long_name: string | null;
  color: string | null; // hex without #
}

export interface Reliability {
  kind: Kind;
  days: number;
  scheduled: number;
  observed: number;
  on_time: number;
  early: number;
  late: number;
  cancelled: number;
  skipped: number;
  on_time_rate: number | null;
  coverage: number | null;
  median_delay_s: number | null;
  p90_delay_s: number | null;
}

export interface ExcludedDay {
  service_date: string;
  coverage: number;
}

export interface Window {
  start: string;
  end: string;
  day_type: DayType | null;
  dates: number;
  excluded: ExcludedDay[];
}

export interface NetworkReliability extends Window {
  network: Reliability[];
  routes: { route_id: string; kinds: Reliability[] }[];
}

export interface RouteReliability extends Window {
  route: Route;
  directions: { direction_id: number | null; kinds: Reliability[] }[];
}

export interface HourReliability extends Window {
  hours: { hour: number; kinds: Reliability[] }[];
}

export interface Stop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  stop_code: string | null;
}

export interface PatternStop extends Stop {
  stop_sequence: number;
  timepoint: boolean;
}

export interface RouteDirection {
  direction_id: number | null;
  headsign: string | null;
  trips: number;
  stops: PatternStop[];
  shape: [number, number][]; // [lon, lat]
}

export interface RouteDetail {
  route: Route;
  service_date: string | null;
  directions: RouteDirection[];
}

export interface StopDetail extends Stop {
  service_date: string;
  routes: { route: Route; direction_id: number | null; headsigns: string[]; trips: number }[];
}

export interface StopReliability extends Window {
  stop: Stop;
  all_routes: Reliability[];
  routes: { route: Route; kinds: Reliability[] }[];
}

export type DepartureStatus =
  | "live"
  | "not_started"
  | "scheduled"
  | "no_realtime"
  | "cancelled"
  | "skipped";

export interface Departure {
  trip_id: string;
  route: Route;
  headsign: string | null;
  scheduled: string;
  predicted: string | null;
  delay_s: number | null;
  status: DepartureStatus;
}

export interface RealtimeStatus {
  status: "ok" | "stale" | "empty" | "missing";
  age_s: number | null;
}

export interface StopDepartures {
  now: string;
  realtime: RealtimeStatus;
  departures: Departure[];
}

export interface StopSearch {
  results: Stop[];
}

/** /api in production (Caddy) and in development (Vite's proxy, vite.config.ts). */
export const API = "/api";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** GET a JSON answer. The browser revalidates reliability answers with their ETag (they
 * say Cache-Control: no-cache), so a repeat costs a 304 until the nightly job runs. */
export async function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(API + path, { signal, headers: { Accept: "application/json" } });
  if (!r.ok) {
    let detail = r.statusText;
    try {
      const body = await r.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // not JSON: keep the status text
    }
    throw new ApiError(r.status, detail);
  }
  return r.json() as Promise<T>;
}

export function withWindow(path: string, dayType: DayType | null): string {
  if (!dayType) return path;
  return path + (path.includes("?") ? "&" : "?") + "day_type=" + dayType;
}

export interface NetworkRoute {
  route: Route;
  shapes: { direction_id: number | null; shape: [number, number][] }[];
}
