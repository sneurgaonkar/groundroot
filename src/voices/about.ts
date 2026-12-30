// What the CRM knows about the company behind a quote. Written as SQL, because
// it is filled in where the rows are written, when a quote is saved and when
// someone says that a call was with another company.
import { SOON_AFTER_MS } from "../calls/match.ts";

export const companyType = (company: string): string => `(SELECT nullif(trim(t.segment), '') FROM companies t WHERE t.id = ${company})`;

/** "customer" once a deal was won before the call, "sales" while one was open or about to be. Otherwise empty. */
export const callType = (company: string, at: string): string => `CASE
  WHEN EXISTS (SELECT 1 FROM deals d WHERE d.company_id = ${company} AND d.deleted_at IS NULL AND d.is_won = 1 AND d.closed_at <= ${at}) THEN 'customer'
  WHEN EXISTS (SELECT 1 FROM deals d WHERE d.company_id = ${company} AND d.deleted_at IS NULL AND d.created_on <= ${at} + ${SOON_AFTER_MS} AND (d.is_open = 1 OR d.closed_at >= ${at})) THEN 'sales' END`;
