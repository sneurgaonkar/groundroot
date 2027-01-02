// Files of people for the sample company, with what should come of each. The
// answers are worked out by hand from the rules on the page, not by the code
// that the app runs.
import type { SampleRows } from "./generate.ts";

/** They told the sample's CRM that they don't want emails. Their companies never had a deal. */
export const OPTED_OUT = ["smp_person_0171", "smp_person_0185", "smp_person_0204"];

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
