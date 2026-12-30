// Who doesn't count as a signup, and why.
import { emailFingerprint } from "../core/crypto.ts";
import { domainOf } from "../core/domains.ts";
import type { SignupRules } from "./shape.ts";

export const LEFT_OUT = {
  staff: "Your own team, by the email domain of an owner here",
  domain: "Email domains on your list",
  tester: "Testers on your list",
} as const;
export type LeftOut = keyof typeof LEFT_OUT;

/** Why someone doesn't count, or null. */
export async function leftOutBy(rules: SignupRules, email: string | null, { secret, ownDomains }: { secret: string; ownDomains: ReadonlySet<string> }): Promise<LeftOut | null> {
  if (!email) return null;
  const at = domainOf(email);
  if (ownDomains.has(at)) return "staff";
  if (rules.domains.some((one) => at === one || at.endsWith(`.${one}`))) return "domain";
  return rules.testers.includes(await emailFingerprint(secret, email)) ? "tester" : null;
}
