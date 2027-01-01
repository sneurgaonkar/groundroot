import { expect, test } from "vitest";
import { AppError, ERRORS } from "./errors.ts";
import "./auth/setup-code.ts";

/** Every message in the app, read from the files that define them. */
function messages(): { code: string; what: string; next: string }[] {
  const files = import.meta.glob<string>(["/src/**/*.ts", "!/src/**/*.test.ts"], { query: "?raw", import: "default", eager: true });
  const text = String.raw`("(?:[^"\\]|\\.)*"|${"`"}[^${"`"}]*${"`"})`;
  const line = new RegExp(String.raw`(\w+): \{ status: \d{3}, what: ${text}, next: ${text} \}`, "g");
  return Object.values(files).filter((file) => /defineErrors/.test(file)).flatMap((file) => [...file.matchAll(line)].map(([, code, what, next]) => ({ code: code!, what: what!.slice(1, -1), next: next!.slice(1, -1) })));
}

test("every message says what happened and what to do next, in plain words", () => {
  const all = messages();
  expect(all.length).toBeGreaterThan(200);
  for (const code of Object.keys(ERRORS)) expect(all.map((one) => one.code)).toContain(code);
  for (const { code, what, next } of all) {
    for (const words of [what, next]) {
      expect(words, code).toMatch(/^[A-Z$].*(?:[.!?]|\$\{\w+\})$/s);
      expect(words, code).not.toMatch(/\b(?:invalid|illegal|failed to|unable to|an error occurred|unauthori[sz]ed|forbidden|payload|administrator|please)\b/i);
    }
  }
});

test("the messages people meet most name one thing to do, and stay true to what caused them", () => {
  const read = (code: string) => { const { what, next } = new AppError(code); return `${what} ${next}`; };
  expect(read("not_found")).toBe("We couldn't find that. It may have been deleted, or the address may have a typo in it. Go back to Home and open it from there.");
  expect(read("no_rule")).toMatch(/a mistake in Groundroot, not in your account.*Report it/);
  expect(read("too_many_tries")).toMatch(/Wait 15 minutes, then try again\.$/);
  // The way through Cloudflare's own menus, and the name of the secret.
  for (const [code, secret, least] of [["encryption_secret_missing", "ENCRYPTION_SECRET", 32], ["setup_code_missing", "SETUP_CODE", 12]] as const) {
    expect(read(code)).toContain(`Workers & Pages, choose your Groundroot, then Settings, Variables and Secrets.`);
    expect(read(code)).toMatch(new RegExp(`secret (?:named )?${secret} .*at least ${least} characters`));
  }
});
