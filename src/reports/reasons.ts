// The AI may word the reason beside an article. What to do with it was decided
// before, by the rules in metrics/content/rules.ts. A reason is kept together
// with code's own sentence, which holds every number. It is only shown while
// that sentence is still the same, so no reason outlives its numbers.
import { and, eq, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { AiContext, AskModel } from "../ai/index.ts";
import { fill, idsIn, verify, type Packet } from "../ai/verify.ts";
import { unsafe } from "../ask/words.ts";
import { idFrom } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { outputs } from "../db/schema.ts";
import { readArticles, wordsOfVerdict, type Action, type JudgedArticle, type MetricsContext, type Report } from "../metrics/index.ts";
import { codeOf, recordError } from "../ops/errors.ts";

export const REASON_TABLES = ["outputs", "module_settings", "ai_runs", "workspace", "sources", "site_pages", "search_rows", "daily_metrics", "campaigns"];
const MODULE = "reports", KIND = "article_reason";
/** Only new or changed reasons need the AI, so a night rarely has more. The rest waits for the next one. */
export const REASONS_A_NIGHT = 30;
const AT_ONCE = 3;
export const LONGEST_REASON = 280;

const isReason = and(eq(outputs.module, MODULE), eq(outputs.kind, KIND));
const saved = z.object({ code: z.string(), reason: z.string() });
const keyOf = (url: string, code: string) => `${url}\n${code}`;

/** Which words speak of doing something with an article. A reason must not ask for another thing than the rules did. */
const SPEAKS_OF: Record<Exclude<Action, "keep">, RegExp> = {
  refresh: /\b(?:refresh|updat|up to date|rewrit)/i, merge: /\b(?:merg|combin|fold|move)/i, promote: /\b(?:promot|link to (?:it|this)|links? from)/i, redirect: /\b(?:redirect|send)/i, remove: /\b(?:remov|delet|take (?:it|this) down)/i,
};
const MAY_ALSO: Partial<Record<Action, Action[]>> = { merge: ["redirect"] };

/** A sentence may start with one of these. The check would take any other word with a capital letter for a name. */
const ORDERS = "Add Ask Bring Clicks Combine Link Merge Move Point Promote Redirect Refresh Remove Rewrite Send Take Update Google";
function packetOf({ verdict, title, path }: JudgedArticle): Packet {
  const facts = Object.fromEntries(Object.entries(verdict.facts).map(([id, { label, shown, direction }]) => [id, { label, shown, ...(direction && { direction }) }]));
  return { facts, quotes: {}, changes: { c1: { on: "", title: title ?? path }, c2: { on: "", title: ORDERS } } };
}

/** What is wrong with a reason, in words for the AI's second try. */
export function problems(written: string, article: JudgedArticle): string[] {
  const packet = packetOf(article);
  // "Up to date" is what to do, and not a time.
  const found = verify(written.replace(/\bup[- ]to[- ]date\b/gi, "fresh"), packet).map((one) => one.why);
  const used = new Set(idsIn(written));
  if ([...used].some((id) => !id.startsWith("f"))) found.push("Use only the IDs of the facts.");
  const missing = Object.keys(packet.facts).filter((id) => !used.has(id));
  if (missing.length > 1) found.push(`Leave out at most one fact. These are missing: ${missing.join(", ")}.`);
  const { action } = article.verdict;
  for (const [other, words] of Object.entries(SPEAKS_OF)) if (other !== action && !(MAY_ALSO[action] ?? []).includes(other as Action) && words.test(written)) found.push(`The thing to do is "${action}". Don't ask for anything else.`);
  if (action !== "keep" && !SPEAKS_OF[action].test(written)) found.push(`Say what to do: ${action}.`);
  return [...new Set(found)];
}

/** Throws when the AI is off, at its limit or without a usable answer. Null when its material isn't safe to send. */
export async function reasonFor(ctx: AiContext, ask: AskModel, recipe: string, article: JudgedArticle): Promise<string | null> {
  const { verdict, title } = article;
  const facts = Object.entries(verdict.facts).map(([id, { label, shown }]) => ({ id, label, value: shown }));
  if ([title ?? "", ...facts.map((one) => one.value)].some((text) => unsafe(text))) return null;
  const schema = z.object({ reason: z.string().max(LONGEST_REASON).superRefine((text, check) => { for (const message of problems(text, article)) check.addIssue({ code: "custom", message }); }) });
  const { reason } = await ask(ctx, { job: "reports.reason", module: MODULE, instruction: recipe.trim(), material: { article: title ?? article.path, to_do: verdict.action, facts, our_own_sentence: verdict.text }, schema });
  return fill(reason, packetOf(article)).map((piece) => piece.text).join("");
}

type Tools = { env: Env; ask: AskModel; recipe: string; most?: number };
/** Safe to repeat: whatever has a reason for today's numbers is left alone. */
export async function writeReasons(ctx: MetricsContext, { env, ask, recipe, most = REASONS_A_NIGHT }: Tools): Promise<{ status: "ok" | "partial"; inputIds: string[] }> {
  const { db, now } = ctx;
  const articles = (await readArticles(ctx)).filter(({ verdict }) => verdict.action !== "keep" && Object.keys(verdict.facts).length > 0);
  const known = await reasons(db);
  const ids = new Map(await Promise.all(articles.map(async (one) => [one.url, await idFrom("", KIND, one.url)] as const)));
  // A reason for an article that is fine again, or gone, isn't kept.
  await db.delete(outputs).where(and(isReason, notInArray(outputs.id, sql`(select value from json_each(${JSON.stringify([...ids.values()])}))`)));
  const due = articles.filter((one) => !known.has(keyOf(one.url, wordsOfVerdict(one.verdict)))).slice(0, most);
  let failed = false, stop = false;
  for (let from = 0; from < due.length && !stop; from += AT_ONCE) {
    await Promise.all(due.slice(from, from + AT_ONCE).map(async (article) => {
      try {
        const reason = await reasonFor({ env, db, now }, ask, recipe, article);
        if (reason === null) return;
        const values = { module: MODULE, kind: KIND, subjectRef: article.url, bodyJson: { code: wordsOfVerdict(article.verdict), reason }, sourcesJson: [{ kind: "website", ref: article.url }], status: "approved" as const, updatedAt: now };
        await db.insert(outputs).values({ id: ids.get(article.url)!, ...values }).onConflictDoUpdate({ target: outputs.id, set: values });
      } catch (error) {
        const code = codeOf(error);
        // Off or used up: code's own sentences stand, and that is no fault.
        if (code === "ai_off" || code === "ai_limit") stop = true;
        else { failed = true; await recordError(db, code, "job:reports"); }
      }
    }));
  }
  return { status: failed ? "partial" : "ok", inputIds: due.map((one) => ids.get(one.url)!) };
}

async function reasons(db: Db): Promise<Map<string, string>> {
  const rows = await db.select({ url: outputs.subjectRef, body: outputs.bodyJson }).from(outputs).where(isReason);
  return new Map(rows.flatMap(({ url, body }) => { const one = saved.safeParse(body).data; return one && url ? [[keyOf(url, one.code), one.reason] as const] : []; }));
}

type Shown = Pick<Report, "report"> & { tables: { rows: { note?: string | undefined; link?: string | undefined }[] }[] };
/** Only the Content report has any. */
export const reasonsFor = async (db: Db, report: Report["report"]): Promise<ReadonlyMap<string, string>> => (report === "content" ? reasons(db) : new Map());
/** Puts each reason in the place of code's sentence, where the two still belong together. */
export function withReasons<R extends Shown>(report: R, known: ReadonlyMap<string, string>): R {
  if (known.size === 0) return report;
  return { ...report, tables: report.tables.map((table) => ({ ...table, rows: table.rows.map((row) => ({ ...row, note: (row.note && row.link && known.get(keyOf(row.link, row.note))) || row.note })) })) };
}
