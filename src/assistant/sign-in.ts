// The sign-in for AI assistants, so that nobody has to copy a key: OAuth 2.1 as
// the Model Context Protocol asks for it (docs/decisions/0016). A program sends
// the person to our page. They see who asks and press Allow. The program gets a
// code that works for a minute, and trades it for access for an hour and a
// renewal code. All it can ever do is read, as that person.
import { and, count, desc, eq, exists, gt, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Fetch } from "../brain/website.ts";
import { ALLOW_PATH, MCP_PATH, type connectedView } from "../core/api/assistant.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { originOf, requirePassword } from "../core/auth/session.ts";
import { API } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { fieldsOf, route, type Route, type RouteContext, type ShownError, type SignedIn } from "../core/http.ts";
import { base64Url, newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { oauthClients, oauthConsents, oauthTokens, session, user } from "../db/schema.ts";
import { accessHash, countWrong, newAccess, resourceOf, type TokenKind } from "./keys.ts";
import { findProgram, hostOf, isHere, type Program } from "./programs.ts";
import { isOn, switchedOn } from "./switch.ts";

defineErrors({
  program_asks_wrong: { status: 400, what: "This program didn't ask in a safe way, so nothing was given.", next: "Close this page and connect again from your assistant. If that doesn't help, connect it with a key, under Your AI assistant." },
  program_return: { status: 400, what: "This program asked to send you to an address that isn't on its own list, so nothing was given.", next: "Close this page. If you did start this from your assistant, tell its maker. You can connect it with a key instead, under Your AI assistant." },
  program_elsewhere: { status: 400, what: "This program asked for access to another address than this Groundroot, so nothing was given.", next: "In your assistant, check the address of Groundroot. It is on the page Your AI assistant." },
  connected_many: { status: 409, what: "You already have 20 connected assistants.", next: "Disconnect one you don't use any more, under Your AI assistant. Then connect this one again." },
  grant_wrong: { status: 400, what: "This code doesn't work here. It was used, ran out or was ended.", next: "Connect again from your assistant." },
  grant_kind: { status: 400, what: "Access is given only for a code or a renewal code.", next: "Use the grant type authorization_code or refresh_token." },
});

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_LIFE = MINUTE;
export const ACCESS_LIFE = 60 * MINUTE;
/** A connection that nobody uses ends by itself. One in use is asked for again after a year. */
const UNUSED_DAYS = 30;
const MOST_DAYS = 365;
const MOST_CONNECTED = 20;
/** After this long, someone else could be at the screen. */
const JUST_SIGNED_IN = 10 * MINUTE;
/** Each in 15 minutes. An AI provider's customers share its addresses. */
const LOOKS_PER_PERSON = 60;
const RENEWALS = 30;
const PER_ADDRESS = 1_000;
const FORM_BYTES = 16 * 1024;
/** There is only one: to read. Whatever a program asks for, this is what it gets. */
export const SCOPE = "read";
/** In our guide, docs/assistant.md. Others work too, with a warning. */
const KNOWN = new Set(["claude.ai", "chatgpt.com"]);

export const works = (now: Date) => and(isNull(oauthConsents.endedAt), gt(oauthConsents.expiresAt, now));

// --- What programs read first ---

/** Told to a program that comes without a working key. */
export const challenge = (request: Request): string =>
  `Bearer resource_metadata="${originOf(request)}/.well-known/oauth-protected-resource${MCP_PATH}", scope="${SCOPE}"${request.headers.get("authorization") ? ', error="invalid_token"' : ""}`;

const PUBLIC_FACTS: Route[] = [
  route({ method: "GET", path: `/.well-known/oauth-protected-resource${MCP_PATH}`, access: "public", by: "program", handler: async ({ request }) => ({
    resource: resourceOf(request), authorization_servers: [originOf(request)], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: "Groundroot",
  }) }),
  route({ method: "GET", path: "/.well-known/oauth-authorization-server", access: "public", by: "program", handler: async ({ request }) => {
    const here = originOf(request);
    return {
      issuer: here, authorization_endpoint: here + ALLOW_PATH, token_endpoint: here + API.giveAccess.path, revocation_endpoint: here + API.giveBack.path,
      response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"], revocation_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
      scopes_supported: [SCOPE], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
    };
  } }),
];

// --- Asking the person ---

type Asked = { program: Program; back: string; challenge: string; state: string | undefined };

/** The only comparison of return addresses there is: letter by letter, as the program registered them. */
const sameReturn = (registered: string, asked: string): boolean => registered === asked;

/** Reads what a program asked for, the same way for the page and for the click, so nothing between the two is trusted. */
async function readAsked({ db, request, actor }: SignedIn<unknown>, text: string, fetcher: Fetch): Promise<Asked> {
  if (!(await switchedOn(db))) throw new AppError("assistant_off");
  let sent: Record<string, string>;
  try { sent = fieldsOf(text); } catch { throw new AppError("program_asks_wrong"); }
  const { client_id: clientId = "", redirect_uri: back = "", state, resource } = sent;
  const program = await findProgram({ db, fetcher, userId: actor.id, own: new URL(request.url).hostname }, clientId);
  if (!program.redirectUris.some((one) => sameReturn(one, back))) throw new AppError("program_return");
  // Without S256, whoever catches the code on its way could use it.
  if (sent.response_type !== "code" || sent.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(sent.code_challenge ?? "")) throw new AppError("program_asks_wrong");
  if (resource !== resourceOf(request)) throw new AppError("program_elsewhere");
  return { program, back, challenge: sent.code_challenge!, state };
}

/** Put together as text, so that the registered address stays letter for letter what it was. */
function returnTo({ back, state }: Pick<Asked, "back" | "state">, request: Request, answer: Record<string, string>): string {
  const more = new URLSearchParams({ ...answer, ...(state !== undefined && { state }), iss: originOf(request) });
  return `${back}${back.includes("?") ? "&" : "?"}${more}`;
}

async function passwordNeeded({ db, actor }: SignedIn<unknown>): Promise<boolean> {
  const [mine] = await db.select({ since: session.createdAt }).from(session).where(eq(session.id, actor.sessionId));
  return !mine || Date.now() - mine.since.getTime() > JUST_SIGNED_IN;
}

// --- Codes ---

/** A new code or access, and the row that remembers its fingerprint. */
async function make({ db, env }: Pick<RouteContext, "db" | "env">, consentId: string, kind: TokenKind, expiresAt: Date, more: { challenge?: string; redirectUri?: string } = {}) {
  const token = newAccess(kind);
  return { token, row: db.insert(oauthTokens).values({ id: newId(), consentId, kind, tokenHash: await accessHash(env.ENCRYPTION_SECRET, token), expiresAt, ...more }) };
}

async function findToken({ db, env, ipHash }: RouteContext<unknown>, token: string, kinds: readonly TokenKind[]) {
  const [found] = await db.select({ token: oauthTokens, consent: oauthConsents, clientId: oauthClients.clientId }).from(oauthTokens)
    .innerJoin(oauthConsents, eq(oauthConsents.id, oauthTokens.consentId)).innerJoin(oauthClients, eq(oauthClients.id, oauthConsents.clientId))
    .where(eq(oauthTokens.tokenHash, await accessHash(env.ENCRYPTION_SECRET, token)));
  if (found && kinds.includes(found.token.kind)) return found;
  await countWrong(db, ipHash);
  return null;
}

/** Ends a connection for good, once. */
const end = (db: Db, { id, actorId, action, ipHash }: { id: string; actorId: string | null; action: string; ipHash: string }): [BatchItem<"sqlite">, BatchItem<"sqlite">] => [
  db.update(oauthConsents).set({ endedAt: new Date() }).where(and(eq(oauthConsents.id, id), isNull(oauthConsents.endedAt))),
  auditInsert(db, { actorId, action, targetKind: "assistant", targetId: id, result: "ok", ipHash }),
];

const sha256 = async (text: string) => base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

type Sent = z.output<typeof API.giveAccess.body>;
/** Trades a code, once. A second try with the same one means that two parties have it, so the connection ends for both. */
async function trade(ctx: RouteContext<Sent>, kind: "code" | "refresh", sent: string) {
  const { db, body, request, ipHash } = ctx;
  const found = await findToken(ctx, sent, [kind]);
  if (!found) throw new AppError("grant_wrong");
  const { token, consent } = found;
  const usedTwice = async () => {
    if (!consent.endedAt) await db.batch(end(db, { id: consent.id, actorId: consent.userId, action: "assistant.reused", ipHash }));
    return new AppError("grant_wrong");
  };
  if (token.usedAt) throw await usedTwice();

  const now = new Date();
  const fits = token.expiresAt > now && !consent.endedAt && consent.expiresAt > now
    && body.client_id === found.clientId && consent.resource === resourceOf(request) && (body.resource === undefined || body.resource === consent.resource)
    && (kind === "refresh" || (body.redirect_uri === token.redirectUri && /^[\w.~-]{43,128}$/.test(body.code_verifier ?? "") && await sha256(body.code_verifier!) === token.challenge));
  if (!fits) { await countWrong(db, ipHash); throw new AppError("grant_wrong"); }
  await takeTry(db, `assistant-renew:${consent.id}`, RENEWALS);

  const until = new Date(Math.min(now.getTime() + UNUSED_DAYS * DAY, consent.createdAt.getTime() + MOST_DAYS * DAY));
  const access = await make(ctx, consent.id, "access", new Date(Math.min(now.getTime() + ACCESS_LIFE, until.getTime())));
  const refresh = await make(ctx, consent.id, "refresh", until);
  const row = (more: Parameters<typeof and>[0]) => exists(db.select({ id: oauthTokens.id }).from(oauthTokens).where(and(eq(oauthTokens.id, token.id), more)));
  try {
    await changeIf(db, {
      assistant_off: isOn(db),
      grant_wrong: exists(db.select({ id: oauthConsents.id }).from(oauthConsents).where(and(eq(oauthConsents.id, consent.id), works(now)))),
      used_twice: row(isNull(oauthTokens.usedAt)),
    }, [
      db.update(oauthTokens).set({ usedAt: now }).where(eq(oauthTokens.id, token.id)),
      db.update(oauthConsents).set({ expiresAt: until }).where(eq(oauthConsents.id, consent.id)),
      access.row, refresh.row,
    ]);
  } catch (error) {
    // Someone else used it between our look and our change.
    throw error instanceof AppError && error.code === "used_twice" ? await usedTwice() : error;
  }
  return { access_token: access.token, token_type: "Bearer" as const, expires_in: ACCESS_LIFE / 1000, refresh_token: refresh.token, scope: SCOPE };
}

/** Errors in the form that programs know (RFC 6749). The words are for whoever reads the program's log. */
const CODES: Record<string, string> = { grant_wrong: "invalid_grant", grant_kind: "unsupported_grant_type", assistant_off: "access_denied", too_many_tries: "temporarily_unavailable" };
const oauthError = ({ status, code, what, next }: ShownError) => ({ error: CODES[code] ?? (status >= 500 ? "server_error" : "invalid_request"), error_description: `${what} ${next}`.replaceAll('"', "'") });

// --- The list on the page ---

export async function listConnected(db: Db, actor: { id: string; role: string }, now: Date) {
  const rows = await db.select({ consent: oauthConsents, program: oauthClients, person: user.name }).from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthConsents.clientId)).innerJoin(user, eq(user.id, oauthConsents.userId))
    .where(and(works(now), actor.role === "owner" ? undefined : eq(oauthConsents.userId, actor.id))).orderBy(desc(oauthConsents.createdAt), oauthConsents.id);
  const show = ({ consent, program }: (typeof rows)[number]): z.output<typeof connectedView> =>
    ({ id: consent.id, host: hostOf(program.clientId), name: program.name, since: consent.createdAt.toISOString(), lastUsedAt: consent.lastUsedAt?.toISOString() ?? null });
  return {
    connected: rows.filter(({ consent }) => consent.userId === actor.id).map(show),
    othersConnected: rows.filter(({ consent }) => consent.userId !== actor.id).map((row) => ({ ...show(row), person: row.person })),
  };
}

export const buildSignInRoutes = ({ fetcher }: { fetcher: Fetch }): Route[] => [
  ...PUBLIC_FACTS,

  route({
    ...API.lookAtProgram,
    handler: async (ctx) => {
      await takeTry(ctx.db, `program-look:${ctx.actor.id}`, LOOKS_PER_PERSON);
      const { program, back } = await readAsked(ctx, ctx.body.asked, fetcher);
      return { host: program.host, name: program.name, back: new URL(back).host, onThisComputer: isHere(back), known: KNOWN.has(program.host), passwordNeeded: await passwordNeeded(ctx) };
    },
  }),

  route({
    ...API.answerProgram,
    handler: async (ctx) => {
      const { db, actor, body, request, ipHash } = ctx;
      await takeTry(db, `program-look:${actor.id}`, LOOKS_PER_PERSON);
      const asked = await readAsked(ctx, body.asked, fetcher);
      if (!body.allow) return { to: returnTo(asked, request, { error: "access_denied" }) };
      if (await passwordNeeded(ctx)) {
        if (!body.password) throw new AppError("bad_input", { password: "Type your password." });
        await requirePassword(ctx, body.password, "assistant.allow", "password");
      }
      const now = new Date();
      const id = newId();
      const expiresAt = new Date(now.getTime() + CODE_LIFE);
      const code = await make(ctx, id, "code", expiresAt, { challenge: asked.challenge, redirectUri: asked.back });
      const mine = db.select({ n: count() }).from(oauthConsents).where(and(eq(oauthConsents.userId, actor.id), works(now)));
      await changeIf(db, {
        // Signed out everywhere a moment ago? Then this page is no longer theirs to answer.
        signed_out: exists(db.select({ id: session.id }).from(session).where(eq(session.id, actor.sessionId))),
        assistant_off: isOn(db),
        connected_many: sql`${mine} < ${MOST_CONNECTED}`,
      }, [
        // It lasts as long as its code. The trade makes it last.
        db.insert(oauthConsents).values({ id, clientId: asked.program.id, userId: actor.id, resource: resourceOf(request), expiresAt }),
        code.row,
        auditInsert(db, { actorId: actor.id, action: "assistant.allow", targetKind: "assistant", targetId: id, result: "ok", ipHash }),
      ]);
      return { to: returnTo(asked, request, { code: code.token }) };
    },
  }),

  route({
    ...API.endConnected,
    handler: async ({ db, actor, params, ipHash }) => {
      const [found] = await db.select({ id: oauthConsents.id, endedAt: oauthConsents.endedAt }).from(oauthConsents)
        .where(and(eq(oauthConsents.id, params.id!), actor.role === "owner" ? undefined : eq(oauthConsents.userId, actor.id)));
      if (!found) throw new AppError("not_found");
      if (!found.endedAt) await db.batch(end(db, { id: found.id, actorId: actor.id, action: "assistant.end", ipHash }));
      return { ok: true };
    },
  }),

  route({
    ...API.giveAccess, by: "program", form: true, maxBytes: FORM_BYTES, errorBody: oauthError,
    handler: async (ctx) => {
      const { db, body, ipHash } = ctx;
      await takeTry(db, `assistant-address:${ipHash}`, PER_ADDRESS);
      if (!(await switchedOn(db))) throw new AppError("assistant_off");
      if (body.grant_type === "authorization_code" && body.code) return trade(ctx, "code", body.code);
      if (body.grant_type === "refresh_token" && body.refresh_token) return trade(ctx, "refresh", body.refresh_token);
      throw new AppError(["authorization_code", "refresh_token"].includes(body.grant_type) ? "bad_input" : "grant_kind");
    },
  }),

  route({
    ...API.giveBack, by: "program", form: true, maxBytes: FORM_BYTES, errorBody: oauthError,
    handler: async (ctx) => {
      const { db, body, ipHash } = ctx;
      await takeTry(db, `assistant-address:${ipHash}`, PER_ADDRESS);
      const found = await findToken(ctx, body.token, ["access", "refresh"]);
      // The same answer for one we never gave, as the standard asks (RFC 7009).
      if (found && !found.consent.endedAt) await db.batch(end(db, { id: found.consent.id, actorId: found.consent.userId, action: "assistant.end", ipHash }));
      return {};
    },
  }),
];
