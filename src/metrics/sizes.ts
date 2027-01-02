// The sizes of companies that numbers and lists are split by. One set, so that
// a report and a suggestion mean the same by "50 to 99 people".
import { sql, type SQL } from "drizzle-orm";

export const SIZES: readonly [label: string, most: number][] = [["Under 50 people", 49], ["50 to 99 people", 99], ["100 to 249 people", 249], ["250 to 999 people", 999], ["1,000 people or more", Infinity]];
export const sizeOf = (employees: number): string => SIZES.find(([, most]) => employees <= most)![0];
/** The same in SQL. null if the number isn't known. */
export const sizeIn = (employees: SQL): SQL => sql`case when ${employees} is null then null ${sql.join(SIZES.slice(0, -1).map(([label, most]) => sql`when ${employees} <= ${most} then ${label}`), sql` `)} else ${SIZES.at(-1)![0]} end`;
