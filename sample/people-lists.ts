// Files of people for the sample company, with what should come of each. The
// answers are worked out by hand from the rules on the page, not by the code
// that the app runs.
import type { SampleRows } from "./generate.ts";

/** They told the sample's CRM that they don't want emails. Their companies never had a deal. */
export const OPTED_OUT = ["smp_person_0171", "smp_person_0185", "smp_person_0204"];

/** Who was at the webinar, and who is expected at the open house. Nobody is on a list twice. */
export function eventLists({ people, companies, deals }: Pick<SampleRows, "people" | "companies" | "deals">) {
  const contacts = people.filter((one) => one.companyId !== null), firms = new Map(companies.map((one) => [one.id, one]));
  const open = new Set(deals.filter((deal) => deal.isOpen).map((deal) => deal.companyId)), any = new Set(deals.map((deal) => deal.companyId));
  const row = (campaignId: string, { email, name, companyId, id }: { email: string; name?: string | null; companyId?: string | null; id?: string }, ...[invited, signedUp, came, talked]: boolean[]) => ({ campaignId, email, name: name ?? null, companyId: companyId ?? null, personId: id ?? null, invited: !!invited, signedUp: !!signedUp, came: !!came, talked: !!talked });
  // The webinar: 30 invited, 18 of them signed up, and 8 of those came. 4 of the 8 talked to us. Two more came without an invitation, and aren't in the CRM.
  const webinar = contacts.filter((_, i) => i % 5 === 2).slice(0, 30).map((one, i) => row("smp_campaign_5", one, true, i < 18, i < 8, i < 4));
  const strangers = [{ email: "kai.winter@far-orchard.example", name: "Kai Winter" }, { email: "sol.reyes@far-orchard.example", name: "Sol Reyes" }].map((one) => row("smp_campaign_5", one, false, false, true, false));
  // The open house: two from companies with an open deal and three that never bought, all signed up. Four more are invited.
  const busy = contacts.filter((one) => open.has(one.companyId!) && firms.has(one.companyId!)), calm = contacts.filter((one) => !any.has(one.companyId!));
  const house = [busy[0]!, busy.find((one) => one.companyId !== busy[0]!.companyId)!, ...calm.slice(10, 17)].map((one, i) => row("smp_campaign_6", one, true, i < 5));
  return [...webinar, ...strangers, ...house];
}
export const EVENT_KEY = { webinar: { invited: 30, signedUp: 18, came: 10, talked: 4, missed: 10, people: 32, known: 30 }, house: { invited: 9, signedUp: 5, came: 0, talked: 0, greet: 2 } };

const line = (cells: readonly string[]) => cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",");

/** A list with each kind of problem. `forgotten` is someone on it who asked to be forgotten. */
export function plantedList({ people, companies, deals }: Pick<SampleRows, "people" | "companies" | "deals">) {
  const won = new Set(deals.filter((deal) => deal.isWon).map((deal) => deal.companyId)), open = new Set(deals.filter((deal) => deal.isOpen).map((deal) => deal.companyId)), any = new Set(deals.map((deal) => deal.companyId));
  const contacts = people.filter((one) => one.companyId !== null);
  const company = (id: string | null | undefined) => companies.find((one) => one.id === id)!;
  const cells = (one: (typeof people)[number]) => [one.email, one.name!, company(one.companyId)?.name ?? "Quillmere Shifts", "", ""];
  const customer = contacts.find((one) => won.has(one.companyId!))!, deal = contacts.find((one) => open.has(one.companyId!) && !won.has(one.companyId!))!;
  const optedOut = people.find((one) => one.id === OPTED_OUT[0])!, staff = people.find((one) => one.isInternal)!;
  const fits = contacts.filter((one) => !any.has(one.companyId!) && !OPTED_OUT.includes(one.id!) && company(one.companyId).employees! >= 30 && company(one.companyId).employees! <= 250);
  const small = contacts.find((one) => !any.has(one.companyId!) && !OPTED_OUT.includes(one.id!) && company(one.companyId).employees! < 30)!;
  // The heading is row 1, so the first person is in row 2.
  const rows: { cells: string[]; out?: string; marks?: string[] }[] = [
    { cells: cells(fits[0]!) },
    { cells: cells(customer), out: "customer" },
    // Nobody in the CRM, but the company's website is a customer's.
    { cells: ["new.colleague@" + company(customer.companyId).domain!, "New Colleague", "", "", ""], out: "customer" },
    { cells: cells(deal), out: "open_deal" },
    { cells: cells(optedOut), out: "opted_out" },
    { cells: [fits[0]!.email.toUpperCase(), "The same again", "", "", ""], out: "duplicate" },
    { cells: ["rowan.forgotten@stillwater-clinic.example", "Rowan Forgotten", "Stillwater Clinic", "", ""], out: "forgotten" },
    { cells: ["sales@brindlecrew.example", "Casey Rival", "", "", ""], out: "competitor" },
    { cells: ["kit@mail.example", "Kit Rival", "Ovelshift, Inc.", "", ""], out: "competitor" },
    { cells: cells(staff), out: "own_staff" },
    { cells: ["", "Noor Haddad", "Cedar Point Clinic", "80", ""], marks: ["no_email"] },
    { cells: ["jo.berg(at)cedar-point.example", "Jo Berg", "Cedar Point Clinic", "80", ""], marks: ["broken_email"] },
    { cells: cells(small), marks: ["no_fit"] },
    { cells: ["big@far-network.example", "Ada Long", "Far Network", "4,000", ""], marks: ["no_fit"] },
    { cells: ["lee@cedar-point.example", "Lee Park", "Cedar Point Clinic", "80", "=HYPERLINK(1)"] },
    ...fits.slice(1, 7).map((one) => ({ cells: cells(one) })),
  ];
  const csv = `${["Email", "Full name", "Company", "Employees", "Note"].join(",")}\r\n${rows.map((row) => line(row.cells)).join("\r\n")}\r\n`;
  return {
    csv, forgotten: "rowan.forgotten@stillwater-clinic.example",
    key: {
      verdict: "fix", rows: 21, left: 12, usable: 10,
      out: { forgotten: 1, opted_out: 1, own_staff: 1, customer: 2, open_deal: 1, competitor: 2, duplicate: 1 }, marked: { no_email: 1, broken_email: 1, no_fit: 2 },
      byRow: Object.fromEntries(rows.flatMap(({ out, marks }, i) => (out ? [[i + 2, out]] : marks ? [[i + 2, marks.join()]] : []))) as Record<number, string>,
    },
  };
}

const END = "\n\n{{senderName}}\n\n{{postalAddress}}\n{{optOut}}";
/** The emails of the sample's cold email campaign. They claim nothing that the Brain would have to back. */
export const COLD_SERIES = {
  who: "Office managers at clinics with more than one site", whyNow: "Winter is the season when many people call in sick.", nextStep: "Reply with a yes, and get a short call.", sender: "Maya from Quillmere Shifts", address: "12 Sample Street, Columbus, OH 43004",
  emails: [
    { subject: "Sick calls at six", text: `Hi {{firstName}},\n\nwho finds the cover at {{companyName}} when someone calls in sick at six in the morning?\n\nIf that is you, would a short call next week help?${END}`, wait: 0 },
    { subject: "", text: `Hi {{firstName}},\n\none more thought: try writing down for a week who you called first, and who said yes.\n\nWould you like to go through it together?${END}`, wait: 4 },
    { subject: "", text: `Hi {{firstName}},\n\nthis is my last email. If covering sick days comes up later, just reply to this one.\n\nHave a good winter.${END}`, wait: 7 },
  ],
  other: { subject: "Who covers a sick day?", text: `Hi {{firstName}},\n\nsomeone at {{companyName}} calls in sick, and the morning shift starts soon. Whom do you call first?\n\nIf that is your job, would a short call next week help?${END}` },
};
type Result = { email: string; step: number; version: "A" | "B"; event: "delivered" | "bounced" | "replied" | "opted_out"; happenedOn: string };
/** What came back from it. The first person works where the newest deal was made, and replied before that. */
export function coldResults({ people, deals }: Pick<SampleRows, "people" | "deals">, day: (after: number) => string): Result[] {
  const has = new Set(deals.map((deal) => deal.companyId)), contacts = people.filter((one) => one.companyId !== null && !OPTED_OUT.includes(one.id!));
  const newest = deals.filter((deal) => contacts.some((one) => one.companyId === deal.companyId)).toSorted((a, b) => b.createdOn.getTime() - a.createdOn.getTime())[0]!;
  const list = [contacts.find((one) => one.companyId === newest.companyId)!, ...contacts.filter((one) => !has.has(one.companyId!)).slice(-24)];
  const replied: Record<number, number> = { 0: 1, 2: 1, 5: 1, 9: 2 }, out: Record<number, number> = { 7: 1, 11: 3 };
  return list.flatMap(({ email }, i) => {
    const first = i % 2 === 0 ? "A" as const : "B" as const;
    if (i === 24) return [{ email, step: 1, version: first, event: "bounced" as const, happenedOn: day(0) }];
    return [0, 4, 11].flatMap((after, at): Result[] => {
      const step = at + 1, version = step === 1 ? first : "A" as const;
      if (step > Math.min(replied[i] ?? 3, out[i] ?? 3)) return [];
      const event = (what: Result["event"], later: number): Result => ({ email, step, version, event: what, happenedOn: day(after + later) });
      return [event("delivered", 0), ...(replied[i] === step ? [event("replied", 1)] : []), ...(out[i] === step ? [event("opted_out", 1)] : [])];
    });
  });
}
export const COLD_KEY = {
  emails: [{ step: 1, delivered: 24, bounced: 1, replied: 3, optedOut: 1 }, { step: 2, delivered: 20, bounced: 0, replied: 1, optedOut: 0 }, { step: 3, delivered: 19, bounced: 0, replied: 0, optedOut: 1 }],
  people: { delivered: 24, replied: 4, optedOut: 2, known: 4 }, versions: [{ delivered: 12, replied: 2 }, { delivered: 12, replied: 1 }],
};
