// What an owner says about signups: what counts as one, the setup steps in
// their order, what real use is, and who doesn't count. Kept in the workspace,
// so that it is the same for every tool that signups come from.
import { z } from "zod";

export const MOST_STEPS = 6;
export const MOST_TESTERS = 200;
/** It stands inside a question to the tool, so nothing that could end the text or start another part. */
export const EVENT_NAME = /^[^'"`\\{};\p{Cc}]{1,200}$/u;
const event = z.string().trim().regex(EVENT_NAME, "Write the event as PostHog shows it, without quotation marks, brackets or semicolons.");
const domain = z.string().trim().toLowerCase().regex(/^([\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}$/u, "Write each domain like harborlane.example, without www or @.").max(253);

const shared = {
  /** null: signups come only from a file, which has columns in place of events. */
  signup: event.nullable(),
  steps: z.array(z.object({ name: z.string().trim().min(1, "Give each step a name.").max(60), event: event.nullable() })).max(MOST_STEPS),
  use: event.nullable(),
  domains: z.array(domain).max(50),
};
/** As it is saved. Testers are one-way fingerprints of their emails. */
export const signupRules = z.object({ ...shared, testers: z.array(z.string()).max(MOST_TESTERS) });
export type SignupRules = z.output<typeof signupRules>;
/** As the owner sends it. `testers` null keeps the ones there are, because nobody can read them back. */
export const newSignupRules = z.object({ ...shared, testers: z.array(z.email("Write one full email on each line.").max(254)).max(MOST_TESTERS).nullable() });

export const NO_RULES: SignupRules = { signup: null, steps: [], use: null, domains: [], testers: [] };
/** Rules that can't be read count as none. Then a tool isn't asked for anything, and says so. */
export const readRules = (saved: unknown): SignupRules => signupRules.safeParse(saved).data ?? NO_RULES;
/** Enough to ask a tool for: what a signup is, and what real use is. */
export const canAsk = (rules: SignupRules): rules is SignupRules & { signup: string; use: string } => rules.signup !== null && rules.use !== null && rules.steps.every((one) => one.event !== null);
