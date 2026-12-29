// A short check of a live Groundroot, from the outside and without signing in.
// It changes nothing.   node scripts/smoke.mjs https://groundroot.example.workers.dev
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Returns what's wrong, in plain words. Empty means all is well. */
export async function smoke({ url, version, fetch = globalThis.fetch }) {
  const problems = [];
  const get = async (path, init) => {
    try {
      return await fetch(new URL(path, url), { redirect: "manual", signal: AbortSignal.timeout(10_000), ...init });
    } catch (error) {
      problems.push(`${path} didn't answer (${error.name}).`);
      return null;
    }
  };
  const json = async (response) => response.json().catch(() => null);
  const expect = (ok, problem) => { if (!ok) problems.push(problem); };

  const health = await get("/healthz");
  if (health) {
    const body = await json(health);
    expect(health.status === 200 && body?.ok === true, `/healthz doesn't say ok (status ${health.status}).`);
    expect(body?.version === version, `/healthz says version ${body?.version ?? "unknown"}, not ${version}.`);
    expect(health.headers.get("cache-control")?.includes("no-store"), "/healthz may be cached, so it could hide a problem.");
  }

  const page = await get("/sign-in", { headers: { accept: "text/html", "sec-fetch-mode": "navigate" } });
  if (page) {
    expect(page.status === 200 && page.headers.get("content-type")?.includes("text/html") && (await page.text()).includes('id="root"'), `The sign-in page doesn't open (status ${page.status}).`);
    expect(page.headers.get("content-security-policy")?.includes("frame-ancestors"), "The sign-in page has no content rules (content-security-policy).");
    expect(page.headers.get("x-content-type-options") === "nosniff", "The sign-in page is missing the header x-content-type-options.");
    expect(page.headers.has("referrer-policy"), "The sign-in page is missing the header referrer-policy.");
  }

  for (const path of ["/api/people", "/api/audit"]) {
    const response = await get(path);
    if (response) expect(response.status === 401 && (await json(response))?.error?.code === "signed_out", `${path} should refuse someone who isn't signed in, and answered ${response.status}.`);
  }

  const outside = await get("/api/sign-in", { method: "POST", headers: { origin: "https://other.example", "content-type": "application/json" }, body: "{}" });
  if (outside) expect(outside.status === 403, `A sign-in sent by another website should be refused, and answered ${outside.status}.`);
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.argv[2];
  if (!url?.startsWith("http")) {
    console.error("Give the address to check, such as: node scripts/smoke.mjs https://groundroot.example.workers.dev");
    process.exitCode = 1;
  } else {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const problems = await smoke({ url, version });
    for (const problem of problems) console.error(`- ${problem}`);
    if (problems.length > 0) process.exitCode = 1;
    else console.log(`${url} passed the live check on version ${version}.`);
  }
}
