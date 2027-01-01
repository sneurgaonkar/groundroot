// The list of companies, those that need attention first: a meeting coming up,
// then an open deal, then a recent call, then the rest by name.
import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { accountsApi } from "../core/api/accounts.ts";
import type { Db } from "../db/index.ts";
import { formatValue } from "../metrics/index.ts";

export type AccountPage = z.output<typeof accountsApi.accounts.returns>;
const PAGE = 25;
const DAY = 24 * 60 * 60_000;
/** A call this many days back still counts as recent. */
const RECENT_DAYS = 30;
/** Meetings further out don't need anyone yet. */
const SOON_DAYS = 14;

type Found = { id: string; name: string; domain: string | null; next: number | null; stage: string | null; amount: number | null; currency: string | null; open: number | null; called: number | null };

export async function listAccounts(db: Db, now: Date, { search = "", page = 1 }: { search?: string; page?: number }): Promise<AccountPage> {
  const [time, words] = [now.getTime(), `%${search.replace(/[\\%_]/g, "\\$&")}%`];
  // Each part reads one index once. Looking them up company by company takes ten times as long.
  const rows = await db.all<Found>(sql`
    WITH soon AS (SELECT company_id, min(starts_at) AS next FROM meetings WHERE starts_at >= ${time} AND starts_at < ${time + SOON_DAYS * DAY} AND company_id IS NOT NULL GROUP BY company_id),
    -- SQLite takes the other columns from the row that holds the max.
    selling AS (SELECT company_id, max(created_on) AS newest, stage, amount, currency, count(*) AS open FROM deals WHERE is_open = 1 AND deleted_at IS NULL AND company_id IS NOT NULL GROUP BY company_id),
    called AS (SELECT company_id, max(started_at) AS called FROM calls WHERE started_at <= ${time} AND company_id IS NOT NULL GROUP BY company_id)
    SELECT c.id, c.name, c.domain, soon.next, selling.stage, selling.amount, selling.currency, selling.open, called.called
    FROM companies c LEFT JOIN soon ON soon.company_id = c.id LEFT JOIN selling ON selling.company_id = c.id LEFT JOIN called ON called.company_id = c.id
    WHERE ${search === "" ? sql`1` : sql`(c.name LIKE ${words} ESCAPE '\\' OR c.domain LIKE ${words} ESCAPE '\\')`}
    ORDER BY CASE WHEN soon.next IS NOT NULL THEN 0 WHEN selling.open IS NOT NULL THEN 1 WHEN called.called >= ${time - RECENT_DAYS * DAY} THEN 2 ELSE 3 END,
      soon.next, CASE WHEN selling.open IS NOT NULL OR called.called >= ${time - RECENT_DAYS * DAY} THEN -coalesce(called.called, 0) END, c.name COLLATE NOCASE, c.id
    LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`);
  const instant = (at: number | null) => (at === null ? null : new Date(at).toISOString());
  return {
    accounts: rows.slice(0, PAGE).map(({ id, name, domain, next, stage, amount, currency, open, called }) => ({
      id, name, domain, nextMeeting: instant(next), lastCall: instant(called),
      deal: stage === null ? null : { stage, value: amount === null ? null : formatValue(amount, "money", currency), others: open! - 1 },
    })),
    page, more: rows.length > PAGE,
  };
}
