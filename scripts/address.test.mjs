import assert from "node:assert/strict";
import { test } from "node:test";
import { addressState, cleanHost, isApp, isDocs, isOnCloudflare } from "./address.mjs";

const fails = (code) => async () => { throw Object.assign(new Error(code), { code }); };
const none = fails("ENOTFOUND");
const resolver = (answers = {}) => ({ resolve4: none, resolve6: none, resolveCname: none, resolveNs: none, ...answers });
const there = resolver({ resolve4: async () => ["192.0.2.1"] });

test("an address is tidied, and anything else is refused", () => {
  assert.equal(cleanHost(" https://Docs.Example.com/ "), "docs.example.com");
  for (const wrong of ["", "example", "docs.example.com/guide", "*.example.com", "a b.com", "-a.example.com", "docs.example.com:8080", "me@example.com", "192.0.2.1", `${"a".repeat(64)}.com`]) assert.equal(cleanHost(wrong), null, wrong);
});

test("an address is free, ours, taken or unknown", async () => {
  const answer = (response) => async () => response;
  assert.equal(await addressState({ host: "a.example.com", isOurs: isApp, resolver: resolver(), fetch: none }), "free");
  for (const ok of [true, false]) assert.equal(await addressState({ host: "a.example.com", isOurs: isApp, resolver: there, fetch: answer(Response.json({ ok, version: "0.1.0" }, { status: ok ? 200 : 503 })) }), "ours");
  assert.equal(await addressState({ host: "a.example.com", isOurs: isApp, resolver: there, fetch: answer(new Response("<h1>A shop</h1>")) }), "taken");
  assert.equal(await addressState({ host: "a.example.com", isOurs: isApp, resolver: there, fetch: none }), "taken", "it leads somewhere we can't see");
  assert.equal(await addressState({ host: "a.example.com", isOurs: isDocs, resolver: there, fetch: answer(new Response("", { headers: { "x-groundroot-docs": "0.1.0" } })) }), "ours");
  assert.equal(await addressState({ host: "a.example.com", isOurs: isDocs, resolver: there, fetch: answer(new Response("")) }), "taken");
  assert.equal(await addressState({ host: "a.example.com", isOurs: isApp, resolver: resolver({ resolve4: fails("ETIMEOUT") }), fetch: none }), "unknown");
});

test("only a domain that Cloudflare looks after can be used", async () => {
  const servers = (zones) => resolver({ resolveNs: async (name) => zones[name] ?? none() });
  assert.equal(await isOnCloudflare("docs.example.com", servers({ "example.com": ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"] })), true);
  assert.equal(await isOnCloudflare("docs.example.com", servers({ "example.com": ["ns1.cloudflare.com.other.example"] })), false);
  assert.equal(await isOnCloudflare("docs.example.com", servers({})), false);
  assert.equal(await isOnCloudflare("docs.example.com", resolver({ resolveNs: fails("ECONNREFUSED") })), null);
});
