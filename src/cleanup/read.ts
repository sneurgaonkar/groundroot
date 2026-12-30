// What the Clean-up page shows. Names are looked up here and never saved with
// a proposal, so forgetting a person leaves none behind.
import { and, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { openSettings, recordLink, TOOLS, type ToolKind } from "../connectors/index.ts";
import { localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { ReadContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { companies, deals, people, proposals, SAMPLE_PREFIX, sources, user } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { PROPOSAL_KINDS, WRITABLE } from "./kinds.ts";
import type { Batch, CleanupBody, Shown } from "./shapes.ts";

/** Of each kind on the page. The next ones follow when these are dealt with. */
const EACH = 100;
const BATCHES = 5;
const SORTED = 50;
type Row = typeof proposals.$inferSelect;
const OBJECTS = { contact: "contacts", company: "companies", deal: "deals" } as const;

export async function readCleanup({ db, env, workspace, now }: ReadContext): Promise<CleanupBody> {
  const nth = db.$with("nth").as(db.select({ id: proposals.id, nth: sql<number>`row_number() over (partition by ${proposals.kind} order by coalesce((select d.amount from deals d where d.id = ${proposals.recordRef}), 0) desc, ${proposals.id})`.as("nth") }).from(proposals).where(eq(proposals.status, "open")));
  const [open, counts, sorted, batches, tools] = await Promise.all([
    db.with(nth).select({ row: proposals }).from(proposals).innerJoin(nth, eq(nth.id, proposals.id)).where(sql`${nth.nth} <= ${EACH}`).orderBy(sql`${nth.nth}`),
    db.select({ kind: proposals.kind, n: sql<number>`count(*)` }).from(proposals).where(eq(proposals.status, "open")).groupBy(proposals.kind),
    db.select().from(proposals).where(sql`${proposals.status} = 'dismissed' or (${proposals.status} = 'applied' and ${proposals.batchId} is null)`).orderBy(sql`${proposals.decidedAt} desc, ${proposals.id}`).limit(SORTED),
    db.select({ id: proposals.batchId }).from(proposals).where(isNotNull(proposals.batchId)).groupBy(proposals.batchId).orderBy(sql`max(${proposals.decidedAt}) desc`).limit(BATCHES),
    db.select().from(sources),
  ]);
  const inBatches = batches.length === 0 ? [] : await db.select().from(proposals).where(inArray(proposals.batchId, batches.map(({ id }) => id!))).orderBy(proposals.id);
  const rows = [...open.map(({ row }) => row), ...sorted, ...inBatches];
  const [names, links, by] = await Promise.all([namesOf(db, rows), linksOf({ db, env }, tools), peopleNamed(db, rows)]);

  const dayOf = (value: string | null) => (value?.includes("T") ? localDay(new Date(value), workspace.timeZone) : value);
  const show = (row: Row): Shown => {
    const kind = PROPOSAL_KINDS.find((one) => one === row.kind) ?? "stage_back";
    const object = OBJECTS[(row.recordKind ?? "deal") as keyof typeof OBJECTS];
    return {
      id: row.id, kind, why: row.why, tool: toolName(row.targetTool), sample: row.id.startsWith(SAMPLE_PREFIX),
      records: row.recordRef.split(" ").map((id) => {
        const record = names.get(id);
        return { name: record?.name ?? "A record that is gone", detail: record?.detail ?? null, link: record ? links(row.connectionId, object, record.externalId) : null };
      }),
      // For a deal, a day. For a website, what we would fill in.
      old: row.field === "closedate" ? dayOf(row.oldValue) : null, next: row.field === "closedate" ? dayOf(row.newValue) : row.newValue,
      canChange: WRITABLE.includes(kind) && canWriteTo(tools.find(({ id }) => id === row.connectionId)),
      state: stateOf(row), problem: row.errorCode ? wordsFor(row.errorCode) : null, canUndo: canUndo(row),
      by: by.get(row.decidedBy ?? "") ?? null, at: row.decidedAt?.toISOString() ?? null,
    };
  };
  const hubspot = tools.find(({ kind, route, status }) => kind === "hubspot" && route === "direct" && status === "connected");
  return {
    today: localDay(now, workspace.timeZone),
    tool: hubspot ? { id: hubspot.id, writes: canWriteTo(hubspot) } : null,
    open: open.map(({ row }) => show(row)),
    counts: PROPOSAL_KINDS.flatMap((kind) => { const n = counts.find((one) => one.kind === kind)?.n ?? 0; return n > 0 ? [{ kind, n }] : []; }),
    sorted: sorted.map(show),
    batches: batches.map(({ id }): Batch => {
      const mine = inBatches.filter((row) => row.batchId === id).map(show);
      return { id: id!, at: mine.map(({ at }) => at!).sort().at(-1)!, by: mine.find((row) => row.by)?.by ?? null, running: mine.some(({ state }) => state === "waiting" || state === "undoing"), rows: mine };
    }),
  };
}

const toolName = (kind: string) => (Object.hasOwn(TOOLS, kind) ? TOOLS[kind as ToolKind].title : "the sample");
const canWriteTo = (source: typeof sources.$inferSelect | undefined): boolean => source !== undefined && source.kind === "hubspot" && source.route === "direct" && source.status === "connected" && source.writesOn && source.writeSecretEncrypted !== null;
const wordsFor = (code: string) => { const { what, next } = new AppError(code); return { what, next }; };

/** A change that is in HubSpot, or may be. */
export const undoable: SQL = and(isNotNull(proposals.appliedAt), isNull(proposals.undoneAt), inArray(proposals.status, ["applied", "approved", "failed"]))!;
const canUndo = (row: Row): boolean => row.appliedAt !== null && row.undoneAt === null && ["applied", "approved", "failed"].includes(row.status);

function stateOf(row: Row): Shown["state"] {
  if (row.status === "open") return "open";
  if (row.status === "dismissed") return "left_out";
  if (row.status === "undone") return "undone";
  if (row.status === "approved") return "waiting";
  if (row.status === "failed") return row.appliedAt ? "unknown" : "not_changed";
  return row.batchId === null ? "done" : row.undoneAt ? "undoing" : "changed";
}

type Named = { name: string; detail: string | null; externalId: string };
async function namesOf(db: Db, rows: Row[]): Promise<Map<string, Named>> {
  const wanted = (kind: string) => sql`in (select value from json_each(${JSON.stringify([...new Set(rows.filter((row) => row.recordKind === kind).flatMap((row) => row.recordRef.split(" ")))])}))`;
  const [contacts, firms, open] = await Promise.all([
    db.select({ id: people.id, name: people.name, detail: companies.name, externalId: people.externalId }).from(people).leftJoin(companies, eq(companies.id, people.companyId)).where(sql`${people.id} ${wanted("contact")}`),
    db.select({ id: companies.id, name: companies.name, detail: companies.domain, externalId: companies.externalId }).from(companies).where(sql`${companies.id} ${wanted("company")}`),
    db.select({ id: deals.id, name: deals.name, detail: deals.stage, externalId: deals.externalId }).from(deals).where(sql`${deals.id} ${wanted("deal")}`),
  ]);
  return new Map([...contacts, ...firms, ...open].map(({ id, name, ...rest }) => [id, { name: name ?? "A contact without a name", ...rest }]));
}

async function linksOf({ db, env }: Pick<ReadContext, "db" | "env">, tools: (typeof sources.$inferSelect)[]) {
  const addresses = new Map<string, string | undefined>();
  for (const source of tools.filter(({ kind }) => kind === "hubspot")) {
    try {
      addresses.set(source.id, (await openSettings(env, source)).webAddress);
    } catch (error) {
      await recordError(db, codeOf(error), "cleanup_links", source.id); // The page works without links.
    }
  }
  return (connectionId: string | null, object: "contacts" | "companies" | "deals", externalId: string) => recordLink(addresses.get(connectionId ?? ""), object, externalId);
}

async function peopleNamed(db: Db, rows: Row[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => row.decidedBy ?? []))];
  const found = await db.select({ id: user.id, name: user.name }).from(user).where(sql`${user.id} in (select value from json_each(${JSON.stringify(ids)}))`);
  return new Map(found.map(({ id, name }) => [id, name]));
}
