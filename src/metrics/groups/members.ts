// Which of the website's pages belong to a group.
import { pageKey, pathOf } from "../../site/index.ts";

export type Which = { pattern: string | null; urls: readonly string[] | null };

/** The start of an address without what doesn't matter in it: "https://", "www." and what follows "?" or "#". */
const startOf = (pattern: string): string => pattern.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/[?#].*$/, "");

/** "*" stands for any part. The end is open, so the first place that fits is always good enough. */
function fits(text: string, pattern: string): boolean {
  const [first = "", ...rest] = pattern.split("*");
  if (!text.startsWith(first)) return false;
  let from = first.length;
  for (const part of rest) {
    const at = text.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

export function belongs({ pattern, urls }: Which): (url: string) => boolean {
  if (pattern) {
    const start = startOf(pattern), byPath = start.startsWith("/");
    return (url) => { const key = pageKey(url); return key !== null && fits(byPath ? pathOf(key) : key, start); };
  }
  const listed = new Set((urls ?? []).map(pageKey));
  return (url) => listed.has(pageKey(url));
}

export const coversInWords = ({ pattern, urls }: Which): string => {
  if (pattern) return `Addresses that start with ${startOf(pattern)}`;
  const count = urls?.length ?? 0;
  return count === 1 ? "One address from a list" : `${count.toLocaleString("en-US")} addresses from a list`;
};
