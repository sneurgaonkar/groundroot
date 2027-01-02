// Who a program says it is, when it asks to be let in. Claude, ChatGPT and
// others each describe themselves at an https address of their own, and that
// address is their name. So nobody can pass for a program whose website they
// don't run, and no program has to register here first.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { publicAddress, takeBytes, type Fetch } from "../brain/website.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { oauthClients } from "../db/schema.ts";

defineErrors({
  program_unknown: { status: 400, what: "We couldn't check which program this is, so nothing was given.", next: "Close this page and connect again from your assistant. If that doesn't help, connect it with a key, under Your AI assistant." },
});

/** Its description is a few lines. The time is short, because a person waits. */
const MOST_BYTES = 5_000;
const FETCH_MS = 5_000;
const FRESH_FOR = 60 * 60_000;
const PER_PERSON = 30;

const described = z.object({
  client_id: z.string(),
  client_name: z.string().optional(),
  redirect_uris: z.array(z.string()).min(1).max(20),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  client_secret: z.never().optional(),
});

export type Program = { id: string; clientId: string; host: string; name: string; redirectUris: string[] };
type Row = typeof oauthClients.$inferSelect;
export const hostOf = (clientId: string): string => new URL(clientId).hostname;
const asProgram = (row: Row): Program => ({ id: row.id, clientId: row.clientId, host: hostOf(row.clientId), name: row.name, redirectUris: row.redirectUrisJson });

/** Its address must be plain https on a public website, and written in one way only, because it is compared as text. */
function addressOf(clientId: string, own: string): URL {
  const url = publicAddress(clientId, own);
  if (!url || url.href !== clientId || url.pathname === "/" || url.search !== "") throw new AppError("program_unknown");
  return url;
}

/** On the person's own computer, where https isn't possible. */
export const isHere = (address: string): boolean => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(\/|$)/.test(address);
function canReturnTo(address: string): boolean {
  if (address.length > 2_000 || /[\s#\\]/.test(address) || !URL.canParse(address)) return false;
  const url = new URL(address);
  return !url.username && !url.password && (url.protocol === "https:" || isHere(address));
}

/** Letters that hide or turn text around are left out, so that a name can't dress up as part of our page. */
const cleanName = (name: string): string => name.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 60);

async function fetchDescription(fetcher: Fetch, url: URL): Promise<z.output<typeof described>> {
  let response: Response;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    // No redirects: whoever answers must be the address itself.
    response = await fetcher(url.href, { headers: { accept: "application/json", "user-agent": "Groundroot (checks who asks to connect)" }, redirect: "manual", signal: AbortSignal.timeout(FETCH_MS) });
    if (response.status !== 200 || !/^application\/([a-z0-9.-]+\+)?json\b/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new AppError("program_unknown");
    }
    bytes = await takeBytes(response, MOST_BYTES + 1);
  } catch {
    throw new AppError("program_unknown"); // No answer in time is the same to the person as a wrong one.
  }
  if (bytes.length > MOST_BYTES) throw new AppError("program_unknown");
  let json: unknown;
  try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new AppError("program_unknown"); }
  const read = described.safeParse(json);
  if (!read.success || read.data.client_id !== url.href) throw new AppError("program_unknown");
  const { token_endpoint_auth_method: one, token_endpoint_auth_methods_supported: several } = read.data;
  // We keep no secret or key of a program, so it has to be able to sign in without one.
  if (several ? !several.includes("none") : one !== undefined && one !== "none") throw new AppError("program_unknown");
  return read.data;
}

/** The program at this address, asked at most once an hour. Only for someone who is signed in, so that strangers can't make us open addresses. */
export async function findProgram({ db, fetcher, userId, own }: { db: Db; fetcher: Fetch; userId: string; own: string }, clientId: string, now = new Date()): Promise<Program> {
  const url = addressOf(clientId, own);
  const [saved] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId));
  if (saved && now.getTime() - saved.fetchedAt.getTime() < FRESH_FOR) return asProgram(saved);
  await takeTry(db, `program:${userId}`, PER_PERSON);
  const found = await fetchDescription(fetcher, url);
  const redirectUrisJson = found.redirect_uris.filter(canReturnTo);
  const values = { name: cleanName(found.client_name ?? "") || url.hostname, redirectUrisJson, fetchedAt: now };
  const [row] = await db.insert(oauthClients).values({ id: newId(), clientId, ...values }).onConflictDoUpdate({ target: oauthClients.clientId, set: values }).returning();
  return asProgram(row!);
}
