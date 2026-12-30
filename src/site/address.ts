// Which website is the company's own, and when two addresses mean one page.
import { and, eq } from "drizzle-orm";
import { publicAddress } from "../brain/website.ts";
import { openSettings } from "../connectors/settings.ts";
import type { Db } from "../db/index.ts";
import { facts, sources } from "../db/schema.ts";

/** An approved fact with this name says it. Without one, it is the website that was picked for Search Console. */
export const WEBSITE_FACT = "company.website";
/** Search Console names a site by its address, or by "sc-domain:" and its domain. */
const homeOf = (chosen: string): string | null => publicAddress(chosen.replace(/^sc-domain:/, "https://").replace(/^http:/, "https:"))?.href ?? null;

/** The first page of the company's own website, or null if nobody has said which one it is. */
export async function ownWebsite({ env, db }: { env: Pick<Env, "ENCRYPTION_SECRET">; db: Db }): Promise<string | null> {
  const [fact] = await db.select({ statement: facts.statement }).from(facts).where(and(eq(facts.key, WEBSITE_FACT), eq(facts.status, "approved"), eq(facts.audience, "public"))).limit(1);
  const said = /https:\/\/[^\s"'<>()]+/i.exec(fact?.statement ?? "")?.[0].replace(/[.,;:!?]+$/, "");
  const typed = said ? publicAddress(said) : null;
  if (typed) return typed.href;
  const [source] = await db.select().from(sources).where(and(eq(sources.kind, "search_console"), eq(sources.route, "direct"), eq(sources.status, "connected"))).limit(1);
  const chosen = source && (await openSettings(env, source)).choice?.id;
  return chosen ? homeOf(chosen) : null;
}

/** The same for every way to write one page: with or without "www.", a last slash, or what stands behind "?" or "#". Null for no address. */
export function pageKey(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const { hostname, pathname } = new URL(address);
  return hostname.replace(/^www\./, "") + (pathname.replace(/\/+$/, "") || "/");
}
/** The part of the address that Google Analytics knows a page by. */
export const pathOf = (key: string): string => key.slice(key.indexOf("/"));
