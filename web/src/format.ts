import type { Reliability, Route } from "./api";

export const TIMEZONE = "America/Toronto"; // DRT's, as in api/transit_api/settings.py

/** Every kind of stop together: on time over observed, summed, never averaged. This is
 * the headline rate (timepoint departures and last-stop arrivals, as in the README). */
export function combined(kinds: Reliability[]): { on_time: number; observed: number; rate: number | null } {
  const on_time = kinds.reduce((n, k) => n + k.on_time, 0);
  const observed = kinds.reduce((n, k) => n + k.observed, 0);
  return { on_time, observed, rate: observed ? on_time / observed : null };
}

export function kind(kinds: Reliability[], k: Reliability["kind"]): Reliability | undefined {
  return kinds.find((r) => r.kind === k);
}

/** 67%. Under 1% (but not 0), one decimal: 15 November's 0.36% coverage reads "0.4%",
 * not "0%", which would say nothing was observed. */
export function pct(rate: number | null | undefined, digits = 0): string {
  if (rate == null) return "–";
  const p = rate * 100;
  return `${p.toFixed(digits === 0 && p !== 0 && Math.abs(p) < 0.95 ? 1 : digits)}%`;
}

/** +4 min, −1 min, on schedule. Delays are in seconds. */
export function delay(s: number | null | undefined): string {
  if (s == null) return "–";
  const m = Math.round(s / 60);
  if (m === 0) return "on schedule";
  return m > 0 ? `+${m} min` : `−${-m} min`;
}

export function count(n: number): string {
  return n.toLocaleString("en-CA");
}

const timeFmt = new Intl.DateTimeFormat("en-CA", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: TIMEZONE,
});

export function clock(iso: string): string {
  return timeFmt.format(new Date(iso));
}

const dayFmt = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });

/** A service date (YYYY-MM-DD) as "Nov 25". */
export function day(d: string): string {
  return dayFmt.format(new Date(d + "T00:00:00Z"));
}

/** An hour of the scheduled time as "5 pm". Hours 0-3 are trips after midnight. */
export function hourLabel(h: number): string {
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${h < 12 ? "am" : "pm"}`;
}

/** Hours in the order of a service day: from 4 am, with the trips after midnight (hours
 * 0-3, which stay on their service date) at the end. */
export function serviceOrder(h: number): number {
  return h < 4 ? h + 24 : h;
}

/** "917 Pickering–Oshawa"; DRT's long names are mostly "Route 917", which already says it. */
export function routeName(r: Route): string {
  if (r.long_name && r.short_name && r.long_name.includes(r.short_name)) return r.long_name;
  return [r.short_name, r.long_name].filter(Boolean).join(" ") || r.route_id;
}

export const FALLBACK_COLOR = "257de0";

export function routeColor(r: Route | undefined): string {
  return "#" + (r?.color?.trim() || FALLBACK_COLOR);
}

/** Black or white text on a route's color, by its luminance. */
export function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return l > 0.179 ? "#0b0b0b" : "#ffffff"; // whichever contrasts more
}

/** The network map's diverging scale: a route's on time against the whole network's, in
 * percentage points. Blue better, red worse, gray within 5 points; each arm validated
 * (dataviz ordinal checks) against the light basemap. Lines carry a white casing. */
export const BANDS = [
  { color: "#1757ac", label: "10+ points better" },
  { color: "#519ced", label: "5–10 better" },
  { color: "#9c9c9c", label: "Within 5 points" },
  { color: "#ec6a6b", label: "5–10 worse" },
  { color: "#b0282a", label: "10+ points worse" },
] as const;
export const NO_DATA_COLOR = "#c8c8c8";

export function band(rate: number | null, network: number | null) {
  if (rate == null || network == null) return null;
  // Rounded, so floating point can't tip a difference of exactly 5 (within) or 10 (10+).
  const diff = Math.round((rate - network) * 1000);
  const size = Math.abs(diff);
  const steps = size >= 100 ? 2 : size > 50 ? 1 : 0;
  return BANDS[diff > 0 ? 2 - steps : 2 + steps];
}

/** +3 pts, −12 pts */
export function points(rate: number, network: number): string {
  const p = Math.round((rate - network) * 100);
  return p === 0 ? "same as the network" : `${p > 0 ? "+" : "−"}${Math.abs(p)} pts`;
}
