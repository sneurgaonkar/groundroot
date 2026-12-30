// How the rules and the kinds read on the page.
import type { Returns } from "../../core/contract.ts";
import { day, plural } from "../../web/format.ts";

export type List = Returns<"followups">;
export type Item = List["items"][number];
export type Rules = List["rules"];

export const KINDS: Record<Item["kind"], { title: string; note: (rules: Rules) => string }> = {
  answer: { title: "Waiting for an answer", note: ({ replyDays }) => `They wrote, and for more than ${plural(replyDays, "business day")} we can't see an answer.` },
  meeting: { title: "After a meeting", note: ({ meetingDays }) => `You met more than ${plural(meetingDays, "business day")} ago, and we can't see an email, a call or a next meeting since.` },
  deal: { title: "Gone quiet", note: ({ quietDays }) => `Open deals with no contact for ${plural(quietDays, "day")} or more, and no meeting ahead.` },
};
export const KIND_ORDER = ["answer", "meeting", "deal"] as const satisfies readonly Item["kind"][];

export const nameOf = ({ company, person, deal }: Pick<Item, "company" | "person" | "deal">): string => company?.name ?? person ?? deal?.name ?? "A contact in your CRM";
export function detailOf({ kind, title, since, deal }: Item): string {
  const what = title && `“${title}”`;
  const when = since && day(since);
  const said = kind === "answer" ? [what ?? "An email", when] : kind === "meeting" ? [what ?? "A meeting", when] : [when ? `Last contact ${when}` : "No contact that we can see"];
  return [said.filter(Boolean).join(", "), deal && `${deal.name}, ${deal.stage}`].filter(Boolean).join(" · ");
}

const KIND_WORDS = { email: "emails", call: "calls", meeting: "meetings" } as const;
export const kindsInWords = (kinds: readonly (keyof typeof KIND_WORDS)[]): string => new Intl.ListFormat("en-US").format(kinds.map((kind) => KIND_WORDS[kind]));

/** What the fact says, in a sentence that the Brain can show. */
export const ruleSentence = ({ replyDays, meetingDays, quietDays }: Rules): string =>
  `We answer a customer's email within ${plural(replyDays, "business day")}, follow up within ${plural(meetingDays, "business day")} of a meeting, and don't let an open deal go without contact for ${plural(quietDays, "day")}.`;
