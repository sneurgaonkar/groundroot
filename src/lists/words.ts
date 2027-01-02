// What the check of a list says, in words.
import type { z } from "zod";
import type { checkedList } from "../core/api/lists.ts";
import { MARKS, WHY_OUT } from "../core/api/lists.ts";
import { csvLine } from "../ops/audit.ts";
import { countRows, verdictOf, type Checked, type Counts, type Gap, type Mark, type Verdict, type WhyOut } from "./check.ts";
import type { ListRow, Stored } from "./store.ts";
import { whoIn } from "./table.ts";

const TITLES: Record<Verdict, string> = { go: "Go: the clean list is ready to use", fix: "Fix: look at a few things first", stop: "Stop: don't use this list" };
const REASONS: Record<ReturnType<typeof verdictOf>["reasons"][number], string> = {
  nobody: "Nobody with an email that works is left.",
  wrong_list: "More than half of the people on it had to be taken out. That is mostly the wrong file, such as an export of your customers.",
  emails: "Some emails are missing or can't be right. Correct them in your file and upload it again, or leave those people out.",
  unreadable: "Some rows can't be read. Correct them in your file and upload it again.",
  no_fit: "Some companies don't fit your ideal customer. Decide whether they should stay.",
  no_crm: "We couldn't look for customers and open deals. Connect your CRM first, or look for them yourself.",
  ready: "Use the clean list, and not the file you uploaded.",
};
const OUT: Record<WhyOut, string> = {
  forgotten: "Asked to be forgotten", opted_out: "Opted out of emails", own_staff: "Your own team", customer: "Customers", open_deal: "Companies with an open deal", competitor: "Competitors", duplicate: "On the list twice", unreadable: "Rows we can't read",
};
const MARKED: Record<Mark, string> = { no_email: "No email", broken_email: "An email that can't be right", no_fit: "Doesn't fit your ideal customer" };
const GAPS: Record<Gap, string> = {
  no_crm: "No contacts from a CRM are here, so nobody could be recognized as a customer, a deal or someone who opted out. You can add one under Connections.",
  crm_late: "Your CRM's data is older than a day, so a new customer or deal may be missing. Look under Connections.",
  no_opt_outs: "We don't know anyone who opted out yet. That comes from your CRM, if it is set up to tell us under Connections, and from the results you load for a cold email campaign. Until then, check opt-outs yourself.",
  no_competitors: "The Brain has no approved competitors, so none could be taken out.",
  no_ideal: "The Brain has no approved facts about your ideal customer, so we couldn't compare companies with them.",
  fit_unknown: "For some companies we don't know the size or the segment, so we can't say whether they fit. Columns named Employees and Industry in your file would help.",
};
const SHOWN = 200;

const nameOf = ({ first, last }: { first: string; last: string }) => [first, last].filter(Boolean).join(" ") || null;
export function showList({ row, file }: { row: ListRow; file: Stored | null }): z.output<typeof checkedList> {
  const saved = row.countsJson as unknown as Counts;
  const counts = file ? countRows(file, saved.gaps) : saved;
  const { verdict, reasons } = verdictOf(counts);
  const show = (rows: readonly Checked[]) => rows.slice(0, SHOWN).map((one) => { const who = whoIn(file!, one.cells); return { n: one.n, who: nameOf(who), email: who.email || null, company: who.company || null, say: one.say ?? "" }; });
  const out = file?.rows.filter((one) => one.out) ?? [], marked = file?.rows.filter((one) => one.marks) ?? [];
  return {
    id: row.id, checkedAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), verdict, title: TITLES[verdict], why: reasons.map((one) => REASONS[one]),
    rows: counts.rows, left: counts.left, usable: counts.usable,
    out: WHY_OUT.flatMap((id) => (counts.out[id] ? [{ id, title: OUT[id], count: counts.out[id] }] : [])), marked: MARKS.flatMap((id) => (counts.marked[id] ? [{ id, title: MARKED[id], count: counts.marked[id] }] : [])),
    notes: counts.gaps.map((gap) => GAPS[gap]), file: file && { out: show(out), outTotal: out.length, marked: show(marked), markedTotal: marked.length },
  };
}

/** The columns of the file as they came, and why in a last one. A cell that a spreadsheet would run is made harmless. */
export function toCsv({ columns, rows }: Stored, which: "clean" | "taken_out"): string {
  const some = rows.filter((row) => (row.out !== undefined) === (which === "taken_out"));
  const lead = (row: Checked) => (which === "taken_out" ? [String(row.n)] : []);
  return `\ufeff${csvLine([...(which === "taken_out" ? ["Row in your file"] : []), ...columns, which === "taken_out" ? "Why it was taken out" : "To check"])}${some.map((row) => csvLine([...lead(row), ...columns.map((_, i) => row.cells[i] ?? ""), row.say ?? ""])).join("")}`;
}
