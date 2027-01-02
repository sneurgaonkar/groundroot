// New leads that nobody owns. The same rule as the number of new leads says who
// counts, and an owner on the lead or on its contact says that someone has it.
// A CRM that names no owner at all isn't one where every lead is free, so those
// tools are named and their leads left out.
import { sql } from "drizzle-orm";
import { FREE_MAIL } from "../core/domains.ts";
import { SAMPLE_PREFIX, sources } from "../db/schema.ts";
import { onlySample } from "./contact.ts";
import { loadDefinitions } from "./definitions.ts";
import { LOOK_BACK_DAYS } from "./followups.ts";
import { firstContacts } from "./people.ts";
import type { MetricsContext } from "./types.ts";

export type OwnerlessLead = {
  id: string; at: number; /** When it came to us. */ seen: number; channel: string | null; person: string | null;
  company: { id: string; name: string; region: string | null; segment: string | null; employees: number | null; ownerId: string | null } | null;
};
export type OwnerlessLeads = { sample: boolean; /** Is there a tool that brings leads, and do any of them say who owns one? */ state: "ok" | "none" | "silent"; /** Labels of the tools that don't say it. */ silent: string[]; leads: OwnerlessLead[] };

export async function readOwnerlessLeads(ctx: MetricsContext, lookBack = LOOK_BACK_DAYS): Promise<OwnerlessLeads> {
  const { db, now } = ctx;
  const to = now.getTime() + 1, from = now.getTime() - lookBack * 24 * 60 * 60_000;
  const owned = (table: "leads" | "people" | "companies") => sql`exists (select 1 from ${sql.raw(table)} where owner_id is not null and source_id = s.id)`;
  const [sample, { settings }, all] = await Promise.all([onlySample(db), loadDefinitions(ctx), db.all<{ id: string; label: string; tells: number }>(sql`select s.id, s.label, (${owned("leads")} or ${owned("people")} or ${owned("companies")}) as tells
    from ${sources} s where s.status <> 'disconnected' and exists (select 1 from leads where source_id = s.id) order by s.label, s.id`)]);
  const tools = all.filter(({ id }) => id.startsWith(SAMPLE_PREFIX) === sample), telling = tools.filter(({ tells }) => tells === 1);
  const mail = JSON.stringify([...FREE_MAIL].flatMap((domain) => [domain, `www.${domain}`]));
  type Row = Omit<OwnerlessLead, "company"> & { companyId: string | null; company: string | null; region: string | null; segment: string | null; employees: number | null; ownerId: string | null };
  const rows = (await Promise.all(telling.map(({ id }) => db.all<Row>(sql`with ${firstContacts({ sourceId: id, imports: settings.countImports }, { from, to })}
    select n.id, n.at, l.created_at as seen, nullif(n.channel, '') as channel, p.name as person, c.id as companyId, c.name as company, c.region, c.segment, c.employees, c.owner_id as ownerId
    from new_people n join leads l on l.id = n.id left join people p on p.id = n.person left join companies c on c.id = n.company_id and coalesce(lower(c.domain), '') not in (select value from json_each(${mail}))
    where l.owner_id is null and p.owner_id is null and not coalesce(p.is_internal, 0)`)))).flat();
  return {
    sample, state: tools.length === 0 ? "none" : telling.length === 0 ? "silent" : "ok", silent: tools.filter(({ tells }) => tells === 0).map(({ label }) => label),
    leads: rows.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map(({ companyId, company, region, segment, employees, ownerId, ...lead }) => ({ ...lead, company: companyId ? { id: companyId, name: company!, region, segment, employees, ownerId } : null })),
  };
}
