import { describe, expect, it } from "vitest";
import { href, parse, type View } from "./hooks";

describe("views in the URL's hash", () => {
  it.each<View>([
    { name: "home" },
    { name: "about" },
    { name: "route", id: "917" },
    { name: "stop", id: "a/b c#1" }, // ids come from the feed, so anything goes
    { name: "plan" },
    { name: "plan", from: "2576" },
    { name: "plan", from: "2576", to: "698", by: "9:00", date: "2026-11-26" },
    { name: "plan", from: "a&to=b c#1", to: "?=%" },
  ])("%o survives a round trip", (view) => expect(parse(href(view))).toEqual(view));
  it.each(["", "#", "#/", "#/nope/1", "#/route/", "#/planner"])("%s is home", (hash) =>
    expect(parse(hash)).toEqual({ name: "home" }),
  );
  it("writes a plan's time with a plain colon", () => {
    expect(href({ name: "plan", from: "2576", to: "698", by: "9:00" })).toBe("#/plan?from=2576&to=698&by=9:00");
  });
  it("drops empty and unknown plan fields", () => {
    expect(parse("#/plan?from=&to=698&x=1")).toEqual({ name: "plan", to: "698" });
  });
});
