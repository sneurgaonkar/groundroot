import assert from "node:assert/strict";
import { test } from "node:test";
import { smoke } from "./smoke.mjs";

const PAGE_HEADERS = { "content-type": "text/html", "content-security-policy": "default-src 'self'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
const good = {
  "GET /healthz": () => Response.json({ ok: true, version: "1.0.0" }, { headers: { "cache-control": "no-store" } }),
  "GET /sign-in": () => new Response('<div id="root"></div>', { headers: PAGE_HEADERS }),
  "GET /api/people": () => Response.json({ error: { code: "signed_out" } }, { status: 401 }),
  "GET /api/audit": () => Response.json({ error: { code: "signed_out" } }, { status: 401 }),
  "POST /api/sign-in": () => Response.json({ error: { code: "wrong_origin" } }, { status: 403 }),
};
const check = (changes = {}) => smoke({ url: "https://hub.example", version: "1.0.0", fetch: async (url, init) => ({ ...good, ...changes })[`${init.method ?? "GET"} ${url.pathname}`]() });

test("a healthy app passes", async () => assert.deepEqual(await check(), []));

test("each thing that can be wrong is reported", async () => {
  const cases = {
    "GET /healthz": [() => Response.json({ ok: true, version: "0.9.0" }, { headers: { "cache-control": "no-store" } }), /not 1\.0\.0/],
    "GET /sign-in": [() => new Response('<div id="root"></div>', { headers: { "content-type": "text/html" } }), /no content rules/],
    "GET /api/people": [() => Response.json({ people: [] }), /should refuse someone/],
    "GET /api/audit": [() => { throw new TypeError("down"); }, /didn't answer/],
    "POST /api/sign-in": [() => Response.json({ ok: true }), /another website/],
  };
  for (const [route, [answer, expected]] of Object.entries(cases)) {
    assert.match((await check({ [route]: answer })).join("\n"), expected, route);
  }
});
