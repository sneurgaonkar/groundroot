// How the rules and the kinds read on the page.
import type { Returns } from "../../core/contract.ts";
import { day, plural } from "../../web/format.ts";

export type List = Returns<"followups">;
export type Item = List["items"][number];
export type Rules = List["rules"];

export const KINDS: Record<Item["kind"], { title: string; note: (rules: Rules) => string }> = {
  answer: { title: "Waiting for an answer", note: ({ replyDays }) => `They wrote, and for more than ${plural(replyDays, "business day")} we can't see an answer.` },
  lead: { title: "New leads nobody has answered", note: ({ leadHours }) => `New in your CRM for more than ${plural(leadHours, "working hour")}, and we can't see an email, a call or a meeting with them. The newest come first.` },
  no_show: { title: "The guest didn't come", note: () => "Your CRM says that nobody came to the meeting, and we can't see an email, a call or a next meeting since." },
  meeting: { title: "After a meeting", note: ({ meetingDays }) => `You met more than ${plural(meetingDays, "business day")} ago, and we can't see an email, a call or a next meeting since.` },
  deal: { title: "Gone quiet", note: ({ quietDays }) => `Open deals with no contact for ${plural(quietDays, "day")} or more, and no meeting ahead.` },
};
export const KIND_ORDER = ["answer", "lead", "no_show", "meeting", "deal"] as const satisfies readonly Item["kind"][];

export const nameOf = ({ company, person, deal }: Pick<Item, "company" | "person" | "deal">): string => company?.name ?? person ?? deal?.name ?? "A contact in your CRM";
/** A working day has eight hours. */
export const waited = (hours: number): string => (hours < 16 ? plural(Math.floor(hours), "working hour") : plural(Math.floor(hours / 8), "working day"));
export function detailOf({ kind, title, since, deal, lead }: Item): string {
  const what = title && `“${title}”`;
  const when = since && day(since);
  const said = kind === "answer" ? [what ?? "An email", when] : kind === "meeting" || kind === "no_show" ? [what ?? "A meeting", when]
    : kind === "lead" ? [when && `Came in ${when}`, lead?.channel && `through ${lead.channel}`, lead && `has waited ${waited(lead.hours)}`] : [when ? `Last contact ${when}` : "No contact that we can see"];
  return [said.filter(Boolean).join(", "), deal && `${deal.name}, ${deal.stage}`].filter(Boolean).join(" · ");
}

const KIND_WORDS = { email: "emails", call: "calls", meeting: "meetings" } as const;
export const kindsInWords = (kinds: readonly (keyof typeof KIND_WORDS)[]): string => new Intl.ListFormat("en-US").format(kinds.map((kind) => KIND_WORDS[kind]));

/** What the fact says, in a sentence that the Brain can show. */
export const ruleSentence = ({ replyDays, meetingDays, quietDays, leadHours }: Rules): string =>
  `We answer a customer's email within ${plural(replyDays, "business day")}, get in touch with a new lead within ${plural(leadHours, "working hour")}, follow up within ${plural(meetingDays, "business day")} of a meeting, and don't let an open deal go without contact for ${plural(quietDays, "day")}.`;
