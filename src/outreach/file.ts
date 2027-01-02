// The two files for a sending tool: one row for each person, and the emails as
// templates. The places in the templates have the same names as the columns, so
// the common tools match them without any work by hand. docs/campaigns.md says
// which rules of theirs this follows.
import type { EmailSeries } from "../core/api/outreach.ts";
import { fingerprint } from "../core/crypto.ts";
import { isEmail, whoIn } from "../lists/table.ts";
import { csvLine } from "../ops/audit.ts";
import { mailsOf, type Ready } from "./series.ts";

export const HEADINGS = ["email", "firstName", "lastName", "companyName", "jobTitle", "senderName", "postalAddress", "optOut", "version"] as const;
const OPT_OUT = "Not for you? Reply with the word stop, and I won't write again.";

/** On one line, without what starts a formula in a spreadsheet or a place in a sending tool. An apostrophe in front would stand in the email. */
const safe = (text: string) => text.replace(/[{}|\p{C}\p{Z}]+/gu, " ").trim().replace(/^[=+\-@\s]+/, "");

/** By chance, and the same for this person in this campaign each time. */
const versionOf = async (secret: string, campaignId: string, email: string): Promise<"A" | "B"> => (((await fingerprint(secret, "outreach.version", `${campaignId}|${email}`)).charCodeAt(0) & 1) === 0 ? "A" : "B");

export async function peopleFile(secret: string, campaignId: string, { series, rows, at }: Ready): Promise<string> {
  const title = (cells: readonly string[]) => (at.jobTitle === undefined ? "" : cells[at.jobTitle] ?? "");
  const lines = await Promise.all(rows.filter((row) => !row.out).map((row) => ({ who: whoIn({ at }, row.cells), job: title(row.cells) })).filter(({ who }) => isEmail(who.email)).map(async ({ who, job }) => csvLine([
    who.email, safe(who.first) || "there", safe(who.last), safe(who.company) || "your company", safe(job), safe(series.sender), safe(series.address), OPT_OUT, series.other ? await versionOf(secret, campaignId, who.email) : "A",
  ])));
  return csvLine([...HEADINGS]) + lines.join("");
}

export function emailsFile(name: string, series: EmailSeries): string {
  const { emails, other } = series;
  let day = 1;
  const days = emails.map(({ wait }, i) => (day += i === 0 ? 0 : wait));
  const mails = mailsOf(series).map(({ where, subject, text }) => {
    const i = Number(/\d+/.exec(where)![0]) - 1;
    return [`=== ${where}, ${i === 0 ? "day 1" : `day ${days[i]}, ${emails[i]!.wait} ${emails[i]!.wait === 1 ? "day" : "days"} after the one before`} ===`, `Subject: ${subject || "(leave it empty, so that it goes out as a reply to the first email)"}`, text].join("\n\n");
  });
  const steps = [
    "Upload people.csv to your sending tool. Keep the names of the columns. Each one becomes a place such as {{firstName}}.",
    `Make ${emails.length} emails there, and copy each subject and text from below. Leave everything in {{ }} as it is.`,
    ...(other ? ["Two versions of the first email: people with A in the column \"version\" get version A, and people with B get version B. Make two campaigns in your tool, one for each, and split the people by that column."] : []),
    "Stop the series for everyone who replies. Your tool has a setting for it.",
    "When it ran, download the results there and load them in Groundroot, so that replies and opt-outs are known here.",
  ];
  return `${name}\n\n${steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}\n\n${mails.join("\n\n\n")}\n`;
}
