// What makes an open deal one to look at. Clean-up and "Deals at risk" both take
// these from here, so the two never disagree about the same deal.
import { sql, type SQL } from "drizzle-orm";

/** So many days without any change to the deal itself. */
export const STALE_DAYS = 60;
const DAY_MS = 24 * 60 * 60_000;
/** What a disconnected tool brought is old, and nobody can act on it there. */
export const LIVE: SQL = sql`(select id, kind from sources where status <> 'disconnected')`;
/** When anything about the deal `d` last changed. */
export const LAST_CHANGE: SQL = sql`coalesce((select max(e.happened_at) from deal_events e where e.deal_id = d.id), d.created_on)`;
/** A deal that last changed at this moment or before hasn't changed for long enough. */
export const staleBefore = (now: Date): number => now.getTime() - STALE_DAYS * DAY_MS;
/** It should have closed already. The day itself still counts as in time. */
export const isPastClose = (closeDate: string | null, today: string): closeDate is string => closeDate !== null && closeDate < today;
