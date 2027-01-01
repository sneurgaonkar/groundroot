import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { forget, forgotten, keep, look, nameOf } from "./kept.ts";

beforeEach(() => { vi.useFakeTimers(); forget(); });
afterEach(() => { vi.useRealTimers(); });
const people = nameOf("people", "{}");

test("what was loaded is there again, for half an hour", () => {
  keep("people", people, { people: [1] }, forgotten());
  vi.advanceTimersByTime(29 * 60_000);
  expect(look(people)).toEqual({ people: [1] });
  expect(look(nameOf("people", '{"query":{"a":"b"}}'))).toBeNull();
  vi.advanceTimersByTime(2 * 60_000);
  expect(look(people)).toBeNull();
});

test("after a change nothing is left, also not what was still on its way", () => {
  keep("people", people, "before", forgotten());
  const since = forgotten();
  forget();
  expect(look(people)).toBeNull();
  keep("people", people, "asked for before the change", since);
  expect(look(people)).toBeNull();
  keep("people", people, "after", forgotten());
  expect(look(people)).toBe("after");
});

test("what a form starts from is never kept", () => {
  for (const key of ["draft", "calendars", "copyOut"] as const) {
    keep(key, nameOf(key, "{}"), {}, forgotten());
    expect(look(nameOf(key, "{}"))).toBeNull();
  }
});

test("the oldest goes first once there are many", () => {
  for (let n = 0; n < 60; n++) keep("account", nameOf("account", String(n)), n, forgotten());
  keep("account", nameOf("account", "0"), 0, forgotten()); // opened again
  keep("account", nameOf("account", "60"), 60, forgotten());
  expect([0, 1, 2, 60].map((n) => look(nameOf("account", String(n))))).toEqual([0, null, 2, 60]);
});
