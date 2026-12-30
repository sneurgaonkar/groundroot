import { expect, test } from "vitest";
import { base32, codeFor, linkFor, newKey, stepAt, stepOf } from "./totp.ts";

// The examples printed in RFC 6238, appendix B, cut to six digits.
const KEY = base32(new TextEncoder().encode("12345678901234567890"));

test("codes match the published examples", async () => {
  expect(KEY).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const) {
    expect(await codeFor(KEY, stepAt(seconds * 1000))).toBe(code);
  }
});

test("a code is good for its own half minute and the ones next to it", async () => {
  const now = 1234567890_000;
  const step = stepAt(now);
  for (const off of [-1, 0, 1]) expect(await stepOf(KEY, await codeFor(KEY, step + off), now)).toBe(step + off);
  for (const off of [-2, 2]) expect(await stepOf(KEY, await codeFor(KEY, step + off), now)).toBeNull();
});

test("a key is new each time, and the link holds nothing an app could misread", () => {
  expect(newKey()).toMatch(/^[A-Z2-7]{32}$/);
  expect(newKey()).not.toBe(newKey());
  const link = new URL(linkFor(KEY, "maya+a&b@quillmere.example"));
  expect(link.protocol).toBe("otpauth:");
  expect(decodeURIComponent(link.pathname)).toMatch(/Groundroot:maya\+a&b@quillmere\.example$/);
  expect(Object.fromEntries(link.searchParams)).toEqual({ secret: KEY, issuer: "Groundroot" });
});
