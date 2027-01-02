import { z } from "zod";
import { accountListsApi } from "../../core/api/account-lists.ts";
import { accountsApi } from "../../core/api/accounts.ts";

const coming = z.object({ day: z.iso.date(), meetings: z.number() });
export const output = z.object({
  /** How many meetings have a known company, and the next day that has one. Null for a role that gets no briefs. */
  briefs: z.object({ today: coming, tomorrow: coming, next: z.iso.date().nullable() }).nullable(),
  /** The worst of the calendars: none yet, not read for over a day, or a file that is over a week old. */
  calendar: z.enum(["none", "late", "old_file", "ok"]),
  /** Null when the address asks for one company or one day. */
  list: accountsApi.accounts.returns.nullable(),
  /** The lists of companies to win. Null on every other page. */
  lists: accountListsApi.accountLists.returns.nullable(),
});
export type Body = z.output<typeof output>;
