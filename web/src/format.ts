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

export function pct(rate: number | null | undefined, digits = 0): string {
  return rate == null ? "–" : `${(rate * 100).toFixed(digits)}%`;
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

export function routeName(r: Route): string {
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
