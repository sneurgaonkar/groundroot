import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { openDb } from "../db/index.ts";
import { auditInsert } from "./audit.ts";
import { decryptText, deriveSecret, emailFingerprint, encryptText, sameText } from "./crypto.ts";
import { log } from "./log.ts";

const SECRET = env.ENCRYPTION_SECRET;

test("a saved key opens only with the same password and in the same place", async () => {
  const sealed = await encryptText(SECRET, "source:a", "made-up-key ✓");
  expect(sealed).not.toContain("made-up-key");
  expect(await encryptText(SECRET, "source:a", "made-up-key ✓")).not.toBe(sealed);
  expect(await decryptText(SECRET, "source:a", sealed)).toBe("made-up-key ✓");
  await expect(decryptText(SECRET, "source:b", sealed)).rejects.toMatchObject({ code: "decrypt_failed" });
  await expect(decryptText(SECRET + "x", "source:a", sealed)).rejects.toMatchObject({ code: "decrypt_failed" });
  await expect(decryptText(SECRET, "source:a", "not base64!")).rejects.toMatchObject({ code: "decrypt_failed" });
});

test("a missing or short password is refused", async () => {
  for (const bad of ["", "short"]) await expect(deriveSecret(bad, "x")).rejects.toMatchObject({ code: "encryption_secret_missing" });
});

test("each purpose gets its own secret, and email fingerprints ignore case", async () => {
  expect(await deriveSecret(SECRET, "a")).not.toBe(await deriveSecret(SECRET, "b"));
  expect(await emailFingerprint(SECRET, " Maya@Quillmere.example")).toBe(await emailFingerprint(SECRET, "maya@quillmere.example"));
  expect(await sameText(SECRET, "a", "a")).toBe(true);
  expect(await sameText(SECRET, "a", "b")).toBe(false);
});

test("the logger refuses fields it doesn't know and values that look like text", () => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "info").mockImplementation((line) => void lines.push(line));
  log("info", "ok", { id: "abc", email: "maya@quillmere.example" } as never);
  log("info", "ok", { id: "maya@quillmere.example" });
  log("info", "Maya said hello there");
  spy.mockRestore();
  expect(lines.join()).not.toMatch(/maya/i);
  expect(lines.every((line) => JSON.parse(line).refused)).toBe(true);
  expect(JSON.parse(lines[0]!).id).toBe("abc");
});

test("the audit log can grow but not change", async () => {
  await auditInsert(openDb(env), { actorId: null, action: "test", result: "ok" });
  await expect(env.DB.prepare("UPDATE audit_events SET action = 'x'").run()).rejects.toThrow("cannot be changed");
  await expect(env.DB.prepare("DELETE FROM audit_events").run()).rejects.toThrow("cannot be deleted");
});
