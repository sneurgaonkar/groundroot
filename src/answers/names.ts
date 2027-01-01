// Who an answer names, and which sentences are about the company. Plain code:
// what the model says about itself counts for nothing.
import { and, eq, like, not, sql } from "drizzle-orm";
import { nameInAddress } from "../brain/names.ts";
import { phrase, sentencesOf } from "../ai/verify.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX, watchedPages } from "../db/schema.ts";
import type { Named } from "./store.ts";

export type Company = { name: string; own: boolean };
const LEGAL = /[\s,]+(?:inc|llc|ltd|limited|corp|corporation|co|gmbh|ag|bv|plc|sarl|sa|oy|ab)\.?$/i;
const SHORTEST = 3;

/** Your own company under every name it goes by, its own first, and the competitors in Brain that someone approved. The sample's are not yours. */
export async function companiesOf(db: Db): Promise<Company[]> {
  const theirs = sql.raw(`facts.status = 'approved' and facts.id not glob '${SAMPLE_PREFIX}*'`);
  const rows = await db.all<{ name: string | null; own: number }>(sql`select name, 1 as own, 0 as place from workspace
    union all select term.value, 1, 1 from facts, json_each(facts.value_json, '$.contains') as term where facts.key = 'definition.brand_search_terms' and ${theirs}
    union all select json_extract(value_json, '$.name'), 0, 2 from facts where type = 'competitor' and ${theirs} order by place`);
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    // Search words are written small. As a name in a sentence one has a capital, or "relay" would be found in every text about relays.
    const plain = String(row.name ?? "").trim().replace(LEGAL, ""), name = plain.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
    if (name.length < SHORTEST || seen.has(name.toLowerCase())) return [];
    seen.add(name.toLowerCase());
    return [{ name, own: row.own === 1 }];
  });
}
/** Websites of your own among the pages you watch. A name alone doesn't always say what the address is. */
export async function ownHosts(db: Db): Promise<string[]> {
  const rows = await db.select({ url: watchedPages.url }).from(watchedPages).where(and(eq(watchedPages.kind, "own"), not(like(watchedPages.id, `${SAMPLE_PREFIX}%`)))).limit(100);
  return rows.map(({ url }) => new URL(url).hostname.replace(/^www\./, ""));
}

/** Without the numbers of its sources. */
export const withoutMarks = (text: string): string => text.replace(/ ?\[\d{1,2}\]/g, "");
/** Where a name stands. One with a capital has to have one there too, so that an ordinary word isn't taken for a company. */
function placeOf(text: string, name: string): number {
  for (const found of text.matchAll(phrase(name))) if (!/^\p{Lu}/u.test(name) || !/^\p{Ll}/u.test(found[0])) return found.index;
  return -1;
}
export const names = (text: string, name: string): boolean => placeOf(text, name) >= 0;

/** In the order the answer names them first. All your own names are one. */
export function namedIn(text: string, companies: readonly Company[]): Named[] {
  const words = withoutMarks(text), us = companies.find((one) => one.own)?.name;
  const found = companies.map(({ name, own }) => ({ name: own ? us! : name, own, at: placeOf(words, name) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at);
  return found.filter((one, i) => found.findIndex(({ name }) => name === one.name) === i).map(({ name, own }) => ({ name, own }));
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Whether a page is the company's own: "harborlane.example" for "Harbor Lane", or a website it watches as its own. */
export function isOwnPage(url: string, companies: readonly Company[], hosts: readonly string[]): boolean {
  if (!URL.canParse(url)) return false;
  const address = new URL(url), name = letters(nameInAddress(address) ?? "");
  return hosts.some((host) => address.hostname === host || address.hostname.endsWith(`.${host}`)) || companies.some((one) => one.own && letters(one.name) === name);
}

const GOES_ON = /^["'(*\s-]*(?:it|its|it's|they|their|the (?:company|tool|product|platform|software|app|service|vendor|price|plan|setup))\b/i;
const MOST_SENTENCES = 20;
/** Sentences with the company's name, and those right after one that go on about it. */
export function aboutUs(text: string, companies: readonly Company[]): string[] {
  const own = companies.filter((one) => one.own), others = companies.filter((one) => !one.own);
  const found: string[] = [];
  let going = false;
  for (const sentence of sentencesOf(withoutMarks(text)).map((one) => one.replace(/[*_`#]+/g, "").trim()).filter(Boolean)) {
    const ours = own.some((one) => names(sentence, one.name));
    going = ours || (going && GOES_ON.test(sentence) && !others.some((one) => names(sentence, one.name)));
    if (going) found.push(sentence.slice(0, 600));
  }
  return [...new Set(found)].slice(0, MOST_SENTENCES);
}
