import { describe, expect, it } from "vitest";
import type { Reliability, Route } from "./api";
import { withWindow } from "./api";
import { band, clock, combined, day, delay, hourLabel, inkOn, pct, points, routeColor, routeName, serviceOrder } from "./format";

const rel = (on_time: number, observed: number) => ({ on_time, observed }) as Reliability;
const route = (short_name: string | null, long_name: string | null, color: string | null = null): Route => ({
  route_id: "R",
  short_name,
  long_name,
  color,
});

describe("combined", () => {
  it("sums counts instead of averaging rates", () => {
    // Averaged, 90% and 10% would be 50%.
    expect(combined([rel(90, 100), rel(1, 10)])).toEqual({ on_time: 91, observed: 110, rate: 91 / 110 });
  });
  it("has no rate without observations", () => {
    expect(combined([]).rate).toBeNull();
    expect(combined([rel(0, 0)]).rate).toBeNull();
  });
});

describe("pct", () => {
  it.each([
    [0.678, "68%"],
    [1, "100%"],
    [0, "0%"],
    [0.0036, "0.4%"], // 15 November's coverage: not "0%"
    [0.0095, "1%"], // not "0.9%" or "1.0%"
    [null, "–"],
    [undefined, "–"],
  ])("%s is %s", (rate, text) => expect(pct(rate)).toBe(text));
  it("takes a number of digits", () => expect(pct(0.678, 1)).toBe("67.8%"));
});

describe("band", () => {
  // Differences from the network in points. Exactly 5 is within, exactly 10 is 10+, and
  // both hold on either side.
  it.each([
    [0.2, "10+ points better"],
    [0.1, "10+ points better"],
    [0.099, "5–10 better"],
    [0.051, "5–10 better"],
    [0.05, "Within 5 points"],
    [0, "Within 5 points"],
    [-0.05, "Within 5 points"],
    [-0.051, "5–10 worse"],
    [-0.099, "5–10 worse"],
    [-0.1, "10+ points worse"],
    [-0.6, "10+ points worse"],
  ])("%s is %s", (diff, label) => expect(band(0.7 + diff, 0.7)?.label).toBe(label));
  it("is nothing without both rates", () => {
    expect(band(null, 0.7)).toBeNull();
    expect(band(0.7, null)).toBeNull();
  });
});

describe("points", () => {
  it.each([
    [0.73, "+3 pts"],
    [0.58, "−12 pts"],
    [0.703, "same as the network"],
    [0.698, "same as the network"],
  ])("%s against 70%% is %s", (rate, text) => expect(points(rate, 0.7)).toBe(text));
});

describe("delay", () => {
  it.each([
    [240, "+4 min"],
    [-60, "−1 min"],
    [20, "on schedule"],
    [-29, "on schedule"],
    [null, "–"],
  ])("%s s is %s", (s, text) => expect(delay(s)).toBe(text));
});

describe("dates and times", () => {
  it("shows Toronto's clock, whatever the viewer's", () => {
    expect(clock("2026-11-25T22:21:00Z")).toMatch(/^5:21\sp\.m\.$/);
    expect(clock("2026-07-01T22:21:00Z")).toMatch(/^6:21\sp\.m\.$/); // daylight time
  });
  it("doesn't shift a service date by a day", () => expect(day("2026-11-25")).toBe("Nov 25"));
  it.each([
    [0, "12 am"],
    [5, "5 am"],
    [12, "12 pm"],
    [17, "5 pm"],
  ])("hour %s is %s", (h, text) => expect(hourLabel(h)).toBe(text));
  it("orders hours by service day: 4 am first, 3 am last", () => {
    const hours = Array.from({ length: 24 }, (_, h) => h).sort((a, b) => serviceOrder(a) - serviceOrder(b));
    expect([hours[0], hours[19], hours[20], hours[23]]).toEqual([4, 23, 0, 3]);
  });
});

describe("routes", () => {
  it("doesn't repeat a number its long name already has", () => {
    expect(routeName(route("917", "Route 917"))).toBe("Route 917");
    expect(routeName(route("N1", "Night"))).toBe("N1 Night");
    expect(routeName(route(null, null))).toBe("R");
  });
  it("falls back to a color when the feed has none", () => {
    expect(routeColor(route("1", null, "006633"))).toBe("#006633");
    expect(routeColor(route("1", null, " "))).toBe(routeColor(undefined));
  });
  it("puts readable text on a route's color", () => {
    expect(inkOn("#ffff00")).toBe("#0b0b0b");
    expect(inkOn("#006633")).toBe("#ffffff");
  });
});

describe("withWindow", () => {
  it("adds the day type to a path with or without a query", () => {
    expect(withWindow("/a", null)).toBe("/a");
    expect(withWindow("/a", "weekday")).toBe("/a?day_type=weekday");
    expect(withWindow("/a?b=1", "weekend")).toBe("/a?b=1&day_type=weekend");
  });
});
