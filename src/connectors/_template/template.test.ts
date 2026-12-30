import { afterEach, expect, test, vi } from "vitest";
import { answerWith, json, timeOut } from "../test-helpers.ts";
import type { Action } from "../types.ts";
import answers from "./answers.json";
import { templateConnector } from "./index.ts";

afterEach(() => void vi.restoreAllMocks());
const connector = () => templateConnector({ key: "made-up" });
const read = (position: string | null) => connector().read("companies.page", { position });

test("reads page by page, and leaves out a record that can't be used", async () => {
  const sent = answerWith((request) => json(request.url.searchParams.get("page") ? answers.second : answers.first));
  expect(await read(null)).toEqual({
    records: [{ externalId: "c1", name: "Harbor Lane", domain: "harborlane.example", employees: 120, segment: null }],
    skipped: [{ ref: "c2", why: "Its name is missing or can't be read." }], next: "2",
  });
  // A new connector carries on from the saved place.
  expect(await read("2")).toMatchObject({ records: [{ externalId: "c3" }], next: null });
  expect(sent.every((request) => request.method === "GET")).toBe(true);
});

test.each([
  [() => json({}, 401), "tool_signed_out"], [() => json({}, 403), "tool_no_permission"], [() => json({ items: 4 }), "tool_bad_answer"],
  [() => json({}, 429, { "retry-after": "7" }), "tool_slow_down"], [() => json({}, 503), "tool_unavailable"], [timeOut, "tool_timeout"],
])("a failure has its own code (%#)", async (answer, code) => {
  answerWith(answer);
  await expect(read(null)).rejects.toMatchObject({ code });
});

test("connects, reports its state, refuses anything else, and disconnects twice", async () => {
  answerWith(() => json(answers.second));
  expect(await connector().connect()).toEqual({ next: "ready" });
  expect(await connector().status()).toEqual({ state: "connected" });
  await expect(connector().read("companies.delete" as Action, {} as never)).rejects.toMatchObject({ code: "tool_action_refused" });
  await connector().disconnect();
  await connector().disconnect();
  answerWith(() => json({}, 401));
  expect(await connector().status()).toEqual({ state: "broken", code: "tool_signed_out" });
});
