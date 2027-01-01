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
  /** null: the product sends no such event yet, or signups come from a file, which has columns in place of events. */
  signup: event.nullable(),
  steps: z.array(z.object({ name: z.string().trim().min(1, "Give each step a name.").max(60), event: event.nullable() })).max(MOST_STEPS),
  /** null: nothing shows real use yet, or it comes from a file. */
  use: event.nullable(),
  domains: z.array(domain).max(50),
};
/** As it is saved. Testers are one-way fingerprints of their emails. */
export const signupRules = z.object({ ...shared, /** Keep how often each event happened each day. Never set for a file. */ dailyTotals: z.boolean().default(false), testers: z.array(z.string()).max(MOST_TESTERS) });
export type SignupRules = z.output<typeof signupRules>;
/** As the owner sends it. `testers` null keeps the ones there are, because nobody can read them back. Without `dailyTotals`, that stays as it is. */
export const newSignupRules = z.object({ ...shared, dailyTotals: z.boolean().optional(), testers: z.array(z.email("Write one full email on each line.").max(254)).max(MOST_TESTERS).nullable() });

export const NO_RULES: SignupRules = { signup: null, steps: [], use: null, domains: [], dailyTotals: false, testers: [] };
/** What an owner saved, or null if nobody did or it can't be read. Then a tool isn't asked for anything, and says so. */
export const savedRules = (saved: unknown): SignupRules | null => signupRules.safeParse(saved).data ?? null;
export const readRules = (saved: unknown): SignupRules => savedRules(saved) ?? NO_RULES;
/** Enough to ask a tool for people: what a signup is, and what each step is. */
export const canAsk = (rules: SignupRules): rules is SignupRules & { signup: string } => rules.signup !== null && rules.steps.every((one) => one.event !== null);
