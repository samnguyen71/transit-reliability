import { describe, expect, it } from "vitest";
import type { PlanOdds, Reliability, Route } from "./api";
import { withWindow } from "./api";
import {
  arriveBy,
  band,
  clock,
  combined,
  day,
  delay,
  hhmm,
  hourLabel,
  inAnHour,
  inkOn,
  minutes,
  oddsText,
  pct,
  points,
  routeColor,
  routeName,
  serviceOrder,
  serviceToday,
} from "./format";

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

describe("trip planning", () => {
  // Toronto is UTC-5 in winter, UTC-4 in summer.
  it.each([
    ["2026-12-23T15:00:00Z", "2026-12-23"], // 10 am
    ["2026-12-24T07:30:00Z", "2026-12-23"], // 2:30 am: still the 23rd's service
    ["2026-12-24T08:59:00Z", "2026-12-23"], // 3:59 am
    ["2026-12-24T09:00:00Z", "2026-12-24"], // 4 am
    ["2027-01-01T06:00:00Z", "2026-12-31"], // 1 am on New Year's Day
    ["2026-07-01T07:30:00Z", "2026-06-30"], // 3:30 am in summer
  ])("at %s the service date is %s", (now, date) => expect(serviceToday(new Date(now))).toBe(date));

  it.each([
    ["9:05", 545],
    ["09:05", 545],
    ["0:00", 0],
    ["23:59", 1439],
    ["24:00", null], // the form's times are times of day; arriveBy makes service-day ones
    ["9:60", null],
    ["9", null],
    ["", null],
    [undefined, null],
  ])("%s is %s minutes", (t, m) => expect(minutes(t)).toBe(m));

  it("writes times as the time input does", () => {
    expect(hhmm(545)).toBe("09:05");
    expect(hhmm(0)).toBe("00:00");
  });

  it.each([
    ["2026-12-23T15:00:00Z", "11:00"], // 10:00
    ["2026-12-23T15:02:00Z", "11:05"], // 10:02, rounded up
    ["2026-12-24T04:30:00Z", "00:30"], // 23:30: past midnight
    ["2026-12-24T04:58:00Z", "01:00"],
    ["2026-07-01T13:00:00Z", "10:00"], // 9:00 in summer
  ])("at %s the default arrive-by is %s", (now, t) => expect(inAnHour(new Date(now))).toBe(t));

  it.each([
    [545, "9:05"],
    [240, "4:00"],
    [239, "27:59"], // before 4 am is the night after
    [90, "25:30"],
    [0, "24:00"],
  ])("%s minutes asks /plan for %s", (m, t) => expect(arriveBy(m)).toBe(t));

  const odds = (o: Partial<PlanOdds>): PlanOdds => ({
    made_it: 0,
    days: 0,
    rate: null,
    late: 0,
    left_early: 0,
    missed_change: 0,
    not_run: 0,
    unknown: 0,
    ...o,
  });
  it.each([
    [{ made_it: 10, days: 10 }, "Made it on 10 of 10 days."],
    [{ made_it: 5, days: 10, late: 3, missed_change: 2 }, "Made it on 5 of 10 days. Late on 3, missed the change on 2."],
    [{ made_it: 0, days: 2, left_early: 1, not_run: 1 }, "Made it on 0 of 2 days. The bus left early on 1, a bus didn't run on 1."],
    [{ made_it: 1, days: 1, unknown: 1 }, "Made it on 1 of 1 day. Left out: 1 day not fully observed."],
    [{}, "No past days to go by."],
    [{ unknown: 3 }, "No past days to go by. Left out: 3 days not fully observed."],
  ])("%o reads %s", (o, text) => expect(oddsText(odds(o))).toBe(text));
});
