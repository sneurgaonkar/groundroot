// Words, days and the calendar's sums. Nothing here draws anything.
import { addDays, weekStart } from "../../core/dates.ts";
import { formatValue } from "../../metrics/format.ts";
import { day } from "../../web/format.ts";
import type { IconName } from "../../web/icons.tsx";
import type { Body } from "./output.ts";

export type Campaign = Body["campaigns"][number];
export type Status = Campaign["status"];

export const STATUS = { planned: ["plain", "Planned"], running: ["good", "Running"], paused: ["warn", "Paused"], ended: ["strong", "Ended"] } as const;

/** A sign for the kind of channel. Its name always stands beside it. */
const SIGNS: Record<string, IconName> = { LinkedIn: "ads", "Google Ads": "ads", "Other ads": "ads", "Organic social": "chat", Email: "email", "Cold email": "email", Referral: "crm", Events: "calendar" };
export const signOf = (channel: string): IconName => SIGNS[channel] ?? "campaigns";

/** "Mar 1, 2027 to Mar 12, 2027", or as much of it as is known. */
export function when({ startsOn, endsOn, status }: Pick<Campaign, "startsOn" | "endsOn" | "status">): string {
  if (startsOn && endsOn) return startsOn === endsOn ? day(startsOn) : `${day(startsOn)} to ${day(endsOn)}`;
  if (startsOn) return `${status === "planned" ? "Starts" : "Since"} ${day(startsOn)}`;
  return endsOn ? `Until ${day(endsOn)}` : "No dates yet";
}
export const isDue = ({ status, startsOn }: Pick<Campaign, "status" | "startsOn">, today: string): boolean => status === "planned" && startsOn !== null && startsOn <= today;

const digits = (currency: string): number => new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
/** "$12,000" becomes 1200000 cents. null for nothing typed, NaN for what isn't an amount. */
export function readMoney(typed: string, currency: string): number | null {
  const text = typed.replaceAll(/[\s,$€£]/g, "");
  if (text === "") return null;
  return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 10 ** digits(currency)) : NaN;
}
export const writeMoney = (amount: number | null, currency: string): string => (amount === null ? "" : String(amount / 10 ** digits(currency)));
export const money = (amount: number, currency: string): string => formatValue(amount, "money", currency);

// --- The calendar ---

export const monthOf = (date: string): string => date.slice(0, 7);
export const isMonth = (text: string | null): text is string => text !== null && /^20\d\d-(0[1-9]|1[0-2])$/.test(text);
export function monthAfter(month: string, count: number): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, number - 1 + count, 1)).toISOString().slice(0, 7);
}
export const monthName = (month: string): string => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

/** The first and last day to draw. null if the campaign has no first day. One that runs without a last day goes on. */
function stretch({ startsOn, endsOn, status }: Campaign): { from: string; to: string } | null {
  if (!startsOn) return null;
  return { from: startsOn, to: endsOn && endsOn >= startsOn ? endsOn : status === "ended" ? startsOn : "9999-12-31" };
}
export type Bar = { campaign: Campaign; /** Columns 1 to 7. */ from: number; to: number; begins: boolean; ends: boolean };
export type Week = { days: string[]; bars: Bar[] };
export function weeksOf(month: string, weekStartsOn: number, campaigns: readonly Campaign[]): Week[] {
  const weeks: Week[] = [];
  for (let first = weekStart(`${month}-01`, weekStartsOn); monthOf(first) <= month; first = addDays(first, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
    const bars = campaigns.flatMap((campaign): Bar[] => {
      const span = stretch(campaign);
      if (!span || span.from > days[6]! || span.to < first) return [];
      return [{ campaign, from: span.from < first ? 1 : days.indexOf(span.from) + 1, to: span.to > days[6]! ? 7 : days.indexOf(span.to) + 1, begins: span.from >= first, ends: span.to <= days[6]! }];
    });
    weeks.push({ days, bars });
  }
  return weeks;
}
export const inMonth = (month: string, campaigns: readonly Campaign[]): Campaign[] => campaigns.filter((campaign) => {
  const span = stretch(campaign);
  return span !== null && monthOf(span.from) <= month && monthOf(span.to) >= month;
});
