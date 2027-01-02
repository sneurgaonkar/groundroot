// What a sync says about itself. Only counts, ids and our own wording: never a
// value from a record, because these texts are stored and shown.
import { ACTIVITY_WORDS, TOOLS } from "../connectors/tools.ts";
import { ACTIVITY_KINDS, type ActivityObject, type ObjectName, type Skipped, type ToolKind } from "../connectors/types.ts";
import { AppError, defineErrors, ERRORS } from "../core/errors.ts";

defineErrors({
  sync_not_started: { status: 503, what: "The sync couldn't be started.", next: "Try again in a few minutes." },
  sync_no_file: { status: 409, what: "There is no uploaded file to read.", next: "Open Connections and upload one." },
  sync_lost_lock: { status: 409, what: "The sync was stopped, because the tool was disconnected or another sync took over.", next: "Start the sync again if the tool is still connected." },
  sync_too_long: { status: 500, what: "This tool has more records than one sync can read, so some are still missing.", next: "Nothing to do. The next sync goes on from where this one ended." },
  sync_same_page: { status: 503, what: "The tool sent the same page over and over.", next: "Sync again in an hour. If it keeps happening, tell the person who runs Groundroot for you." },
});

export const EXAMPLES = 20;
const activity = <T>(make: (name: string) => T) => Object.fromEntries(ACTIVITY_KINDS.map((kind) => [`activity_${kind}`, make(ACTIVITY_WORDS[kind])])) as Record<ActivityObject, T>;
export const LABELS: Record<ObjectName, string> = { pipelines: "Pipelines", owners: "Owners", forms: "Forms", ...activity((name) => `${name} in your CRM`), companies: "Companies", contacts: "Contacts", deals: "Deals", days: "Daily numbers", searches: "Pages and searches by week", links: "Links to your pages", meetings: "Meetings", calls: "Calls", tickets: "Support tickets", messages: "Sentences", signups: "Signups", events: "Daily totals of events", subscriptions: "Subscriptions", invoices: "Invoices" };
const NOUNS: Record<ObjectName, [one: string, many: string]> = {
  pipelines: ["pipeline", "pipelines"], owners: ["owner", "owners"], forms: ["form", "forms"], ...activity((name): [string, string] => [name.toLowerCase().slice(0, -1), name.toLowerCase()]),
  companies: ["company", "companies"], contacts: ["contact", "contacts"], deals: ["deal", "deals"], days: ["daily number", "daily numbers"], searches: ["search number", "search numbers"], links: ["page with links", "pages with links"], meetings: ["meeting", "meetings"], calls: ["call", "calls"], tickets: ["ticket", "tickets"], messages: ["sentence", "sentences"], signups: ["signup", "signups"], events: ["daily number", "daily numbers"], subscriptions: ["subscription", "subscriptions"], invoices: ["invoice", "invoices"] };
/** What a calendar leaves out can be a whole calendar, and what a chat leaves out a whole channel. */
const LEFT_OUT: typeof NOUNS = { ...NOUNS, meetings: ["calendar or meeting", "calendars or meetings"], messages: ["channel or sentence", "channels or sentences"] };
const amount = (n: number, object: ObjectName, nouns = NOUNS) => `${n.toLocaleString("en-US")} ${nouns[object][n === 1 ? 0 : 1]}`;

/** Ids and row numbers only. Someone's file may use an email address as the id. */
export const safeRef = (ref: string): string => (/^((Row|Calendar|Channel|Entry) \d{1,9}|[\w.:#-]{1,64})$/.test(ref) ? ref : "A record whose ID we can't show");

/** How reading one kind of record ended. */
export type Outcome = {
  object: ObjectName;
  /** When the read began. Everything in it is at least this fresh. null if nothing was read. */
  started: string | null;
  rowsIn: number;
  skipped: number;
  /** Left out because the person asked to be forgotten. */
  forgotten: number;
  examples: Skipped[];
  /** Why it didn't get to the end, or null if it did. */
  code: string | null;
  /** The tool lost so many records at once that we didn't believe it. */
  kept: { missing: number; total: number } | null;
  /** The key may not read it. That is no failure: the page says what is missing because of it. */
  noRight: boolean;
  /** The records came in, and the key may not read what was written in them. */
  noTexts?: boolean;
  /** What this account has no place for, such as a close date. */
  lacks?: string[];
};

function reason(code: string, tool: string): string {
  switch (code) {
    case "tool_slow_down": return `${tool} kept asking us to slow down. The next sync goes on from there.`;
    case "tool_timeout": return `${tool} didn't answer in time, five tries in a row. The next sync goes on from there.`;
    case "tool_unavailable": return `${tool} wasn't available, five tries in a row. The next sync goes on from there.`;
  }
  const error = new AppError(code);
  // The general wording talks about a reference code, which a sync doesn't have.
  return error.what === ERRORS.internal.what ? "Something went wrong on our side. The next sync tries again." : `${error.what} ${error.next}`;
}

/** What didn't come in, one line each. null when nothing is missing. */
export function missingText(kind: ToolKind, outcomes: readonly Outcome[]): string | null {
  const tool = TOOLS[kind].title;
  const lines: string[] = [];
  let room = EXAMPLES;
  const empty = (one: Outcome) => one.code !== null && one.rowsIn === 0;
  for (const [i, outcome] of outcomes.entries()) {
    const { object, rowsIn, code, skipped, examples, kept } = outcome;
    if (code && !empty(outcome)) lines.push(`${LABELS[object]}: only the first ${amount(rowsIn, object)} came in. ${reason(code, tool)}`);
    // The same reason is told once, with everything that it kept out.
    else if (code && outcomes.findIndex((one) => empty(one) && one.code === code) === i) {
      const names = outcomes.filter((one) => empty(one) && one.code === code).map((one) => LABELS[one.object]);
      lines.push(`${new Intl.ListFormat("en-US").format(names)}: nothing came in. ${reason(code, tool)}`);
    }
    if (skipped > 0) {
      const shown = examples.slice(0, room);
      room -= shown.length;
      lines.push(`${amount(skipped, object, LEFT_OUT)} ${skipped === 1 ? "was" : "were"} left out.`, ...shown.map(({ ref, why }) => `- ${ref}: ${why}`));
      if (skipped > shown.length && shown.length > 0) lines.push(`- and ${(skipped - shown.length).toLocaleString("en-US")} more`);
    }
    if (kept) lines.push(`${kept.missing.toLocaleString("en-US")} of ${amount(kept.total, object)} are no longer in ${tool}. That is a lot at once, so we kept them here. Check that the account you connected can still see all your records.`);
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

export const STOPPED_PARTWAY = "The sync stopped partway. The next one goes on from the same place.";
