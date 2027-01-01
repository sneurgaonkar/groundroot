import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import type { AskModel } from "../ai/index.ts";
import { openDb } from "../db/index.ts";
import { checkNames, nameInAddress, suggestNamesWith, websiteOf } from "./names.ts";

const db = openDb(env);
const PAGE = "<html><head><title>Harbor Lane | Berth planning</title></head><body><h1>Berth planning for small marinas</h1><p>Harbor Lane makes DockPilot, used by Northpier Boats.</p></body></html>";
const website = (page: string | null) => {
  const opened: string[] = [];
  return { opened, fetcher: async (url: string) => {
    opened.push(url);
    if (url.endsWith("/robots.txt") || page === null) return new Response("", { status: 404 });
    return new Response(page, { headers: { "content-type": "text/html" } });
  } };
};
async function suggest(choiceId: string, names: string[], page: string | null = PAGE) {
  const { opened, fetcher } = website(page);
  const asked: any[] = [];
  const ask: AskModel = async (_ctx, request) => { asked.push(request); return request.schema.parse({ names }); };
  return { ...(await suggestNamesWith({ ask, fetcher })({ env, db }, choiceId, "hub.example")), opened, asked };
}

test.each([
  ["sc-domain:harborlane.example", "harborlane"], ["https://www.harborlane.example/", "harborlane"], ["http://docs.harborlane.example/start/", "harborlane"],
  ["sc-domain:harborlane.co.uk", "harborlane"], ["sc-domain:x.com.co", "x"], ["https://harborlane.wordpress.com/", "harborlane"], ["sc-domain:wordpress.com", null], ["nonsense", null],
])("the name in %s", (choiceId, name) => {
  const address = websiteOf(choiceId);
  expect(address && nameInAddress(address)).toBe(name);
});

test("it reads one page and keeps the names that are really on it", async () => {
  const { names, note, opened, asked } = await suggest("sc-domain:harborlane.example", ["Harbor Lane", "DockPilot", "Harbour Lain", "DockPilot"]);
  expect(names).toEqual(["harborlane", "harbor lane", "dockpilot"]);
  expect(note).toBeNull();
  expect(opened).toEqual(["https://harborlane.example/robots.txt", "https://harborlane.example/"]);
  expect(asked[0]).toMatchObject({ job: "connections.names", module: "connections", material: { address: "harborlane.example", page: expect.stringContaining("DockPilot") } });
  // The page is never part of the instruction.
  expect(asked[0].instruction).not.toContain("DockPilot");
});

test("what can't be a name is dropped, and a longer one that a shorter one finds", () => {
  const page = "harbor lane app hq https://evil.example a b c d e <b> harbor lane, inc";
  expect(checkNames(["HQ", "harbor lane app", "harbor lane", "https://evil.example", "a b c d e", "<b>", "harbor lane, inc", "not there"], page, null)).toEqual(["harbor lane"]);
  expect(checkNames(Array.from({ length: 20 }, (_, i) => `name${i}x`), Array.from({ length: 20 }, (_, i) => `name${i}x`).join(" "), null)).toHaveLength(8);
});

test("without the page or the AI, the name in the address is left, and the reason is said", async () => {
  const closed = await suggest("sc-domain:harborlane.example", ["Harbor Lane"], null);
  expect(closed).toMatchObject({ names: ["harborlane"], note: "We couldn't read any page of that website.", asked: [] });
  const { fetcher } = website(PAGE);
  const off = await suggestNamesWith({ ask: (await import("../ai/index.ts")).askModel, fetcher })({ env: { ...env, AI_MONTHLY_LIMIT_USD: "0" } as Env, db }, "sc-domain:harborlane.example", "hub.example");
  expect(off).toEqual({ names: ["harborlane"], note: "The AI is switched off here, so nothing was sent to it." });
  // A mistake of ours isn't dressed up as a website problem.
  await expect(suggestNamesWith({ ask: async () => { throw new TypeError("ours"); }, fetcher })({ env, db }, "sc-domain:harborlane.example", "hub.example")).rejects.toThrow("ours");
});
