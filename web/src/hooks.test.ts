import { describe, expect, it } from "vitest";
import { href, parse, type View } from "./hooks";

describe("views in the URL's hash", () => {
  it.each<View>([
    { name: "home" },
    { name: "about" },
    { name: "route", id: "917" },
    { name: "stop", id: "a/b c#1" }, // ids come from the feed, so anything goes
  ])("%o survives a round trip", (view) => expect(parse(href(view))).toEqual(view));
  it.each(["", "#", "#/", "#/nope/1", "#/route/"])("%s is home", (hash) => expect(parse(hash)).toEqual({ name: "home" }));
});
