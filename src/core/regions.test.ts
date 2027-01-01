import { expect, test } from "vitest";
import { isFarFrom, regionOf } from "./regions.ts";

test("only what the database itself says about its place counts", () => {
  expect(regionOf({ served_by_region: "WEUR", served_by_primary: true })).toBe("weur");
  expect(regionOf({ served_by_region: "OC" })).toBe("oc");
  for (const meta of [{}, { served_by_region: "MOON" }, { served_by_region: "WEUR", served_by_primary: false }]) expect(regionOf(meta)).toBeNull();
});

test("far is another part of the world, and never a guess", () => {
  const at = (latitude: string, longitude: string) => ({ latitude, longitude });
  const newYork = at("40.7", "-74.0"), berlin = at("52.5", "13.4"), mumbai = at("19.1", "72.9"), perth = at("-31.9", "115.9"), chicago = at("41.9", "-87.6");
  expect([isFarFrom("enam", newYork), isFarFrom("weur", newYork), isFarFrom("wnam", newYork)]).toEqual([false, true, true]);
  expect([isFarFrom("wnam", chicago), isFarFrom("enam", chicago)]).toEqual([false, false]);
  expect([isFarFrom("weur", berlin), isFarFrom("eeur", berlin), isFarFrom("apac", berlin)]).toEqual([false, false, true]);
  expect([isFarFrom("apac", mumbai), isFarFrom("oc", perth), isFarFrom("oc", mumbai)]).toEqual([false, false, true]);
  for (const nothing of [undefined, {}, { latitude: "40.7" }, at("here", "there")]) expect(isFarFrom("weur", nothing)).toBe(false);
  expect(isFarFrom(null, newYork)).toBe(false);
});
