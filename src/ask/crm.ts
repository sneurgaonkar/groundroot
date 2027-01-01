// What Ask finds in notes, meetings, calls and emails from the CRM. The text was
// written by anyone, also from outside, so it is quoted and never followed.
import { crmMark, crmText, textsAreOn, type FoundText } from "../crm-text/store.ts";
import { excerptOf } from "../crm-text/excerpt.ts";
import type { TextKind } from "../connectors/types.ts";
import { addDays, formatDay, instantOf, localDay } from "../core/dates.ts";
import type { LookupContext } from "./lookups.ts";
import type { Found } from "./packet.ts";
import { span, whenOf, type Span } from "./periods.ts";
import { seesCalls } from "./seen.ts";
import { holdsContact, holdsOrder, pickQuotes } from "./words.ts";

const WORDS: Record<TextKind, { one: string; about: string }> = {
  note: { one: "Note", about: "A note about" }, meeting: { one: "Meeting", about: "Notes of a meeting with" }, call: { one: "Call", about: "Notes of a call with" }, email: { one: "Email", about: "An email with" },
};
/** With fewer texts about deals than this, all others are looked at too. */
const FEW = 3;
const NOBODY = "a company we couldn't match";

export type CrmFound = { quotes: Found["quotes"]; on: boolean; hidden: boolean; leftOut: boolean; finished: boolean };
const NOTHING: CrmFound = { quotes: [], on: false, hidden: false, leftOut: false, finished: true };

export async function lookInCrm(ctx: LookupContext, phrases: readonly string[], period: Span | null, most: number): Promise<CrmFound> {
  const { env, workspace, now, role } = ctx;
  if (ctx.withoutCrmText || phrases.length === 0 || !(await textsAreOn(env))) return NOTHING;
  // The same rule as for what was said on calls.
  if (!seesCalls(role, workspace)) return { ...NOTHING, on: true, hidden: true };
  const zone = workspace.timeZone;
  const question = {
    phrases, now, keepDays: workspace.transcriptDays,
    from: period && instantOf(period.from, "00:00", zone), to: period && instantOf(addDays(period.to, 1), "00:00", zone),
  };
  let leftOut = false;
  const shown = (texts: readonly FoundText[]) => texts.flatMap(({ company, ...one }) => {
    const text = excerptOf(one.text, phrases);
    const name = company ?? NOBODY;
    if (text === null || holdsContact(name) || holdsOrder(name)) { leftOut = true; return []; }
    return [{ ...one, text, company: name }];
  });
  const first = await crmText.find(env, { ...question, deals: true });
  const found = pickQuotes(shown(first.texts), most);
  let finished = first.finished;
  if (found.length < FEW) {
    const rest = await crmText.find(env, { ...question, deals: false });
    // After those about deals, however well they fit.
    found.push(...pickQuotes(shown(rest.texts), most - found.length));
    finished &&= rest.finished;
  }
  return {
    on: true, hidden: false, leftOut, finished,
    quotes: found.map(({ kind, text, company, happenedAt, sourceId }) => {
      const day = localDay(happenedAt, zone);
      return {
        // It stands where a customer's name stands, so that nobody takes a colleague's note for a customer's words.
        company: `${WORDS[kind].about} ${company}`, text, when: whenOf(span(day, day), now, workspace, { event: true }),
        source: { kind: "quote" as const, label: `${WORDS[kind].one} in your CRM: ${company}`, detail: formatDay(day), link: null, crm: crmMark(sourceId, kind) },
      };
    }),
  };
}
