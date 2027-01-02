// What the made-up company's Groundroot found on the websites of the companies
// on its second list. Nobody visits them, because none of them exists.
import type { companyNews, outputs } from "../src/db/schema.ts";
import type { SampleRows } from "./generate.ts";
import { addDays, localDay } from "./dates.ts";

type Company = SampleRows["companies"][number];
const FOUND: { kind: (typeof companyNews.$inferInsert)["kind"]; title: string; says: (name: string) => string; path: string; /** Days before the visit, if the page gives a day. */ before: number | null }[] = [
  { kind: "place", title: "New office or region", says: (name) => `${name} opens a third location this month, with evening hours from the first day.`, path: "/news/third-location", before: 4 },
  { kind: "hiring", title: "New job in a team you serve: office manager", says: () => "Office Manager, full time", path: "/careers", before: null },
  { kind: "funding", title: "New funding", says: (name) => `${name} has closed a $6 million loan round to renew its clinics.`, path: "/news/new-loan", before: 9 },
];
/** How many companies asked programs to stay away. */
const REFUSED = 1;

export function companyNewsFor(companies: readonly Company[], seenAt: Date): { companyNews: (typeof companyNews.$inferInsert)[]; visits: (typeof outputs.$inferInsert)[] } {
  const made = { createdAt: seenAt, updatedAt: seenAt };
  return {
    companyNews: FOUND.map(({ kind, title, says, path, before }, i) => {
      const { id, name, domain } = companies[i]!;
      return { id: `smp_news_${i + 1}`, ...made, companyId: id!, kind, title, sentence: says(name), url: `https://${domain}${path}`, happenedOn: before === null ? null : addDays(localDay(seenAt, "UTC"), -before), seenAt, fingerprint: `smp_news_${i + 1}`, dismissedAt: null };
    }),
    visits: companies.map(({ id }, i) => ({ id: `${id}_news_visit`, module: "accounts", kind: "news_visit", subjectRef: id!, bodyJson: { state: i >= companies.length - REFUSED ? "refused" : "ok", left: [], read: [], judged: [] }, sourcesJson: [], status: "approved" as const, ...made })),
  };
}
