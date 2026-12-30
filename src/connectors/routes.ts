// Connecting, choosing, syncing and disconnecting, for owners only. A working
// connection is never touched until the new one is known to work.
import { and, eq, ne } from "drizzle-orm";
import type { z } from "zod";
import { auditInsert } from "../core/audit.ts";
import { isOwner } from "../core/auth/guard.ts";
import { API, type nextStep } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { sources } from "../db/schema.ts";
import { startDelete, startSync } from "../sync/index.ts";
import { openConnector, platformView, postNote, savePlatformKey, type ConnectorContext, type OpenConnector } from "./index.ts";
import { openSettings, routeInDatabase, routeOf } from "./settings.ts";
import { addSource, asIf, endPlatformAccess, findSource, saveSource, switchRoute } from "./switch.ts";
import { syncs, TOOLS } from "./tools.ts";
import { TryAgain, type Choice, type ConnectionSettings, type Connector, type RouteName, type SourceRow, type ToolKind } from "./types.ts";

type Next = z.output<typeof nextStep>;
type Known = SourceRow & { kind: ToolKind };

/** Tests pass their own, so nothing leaves the machine. */
export type ConnectionHelpers = {
  openConnector: OpenConnector;
  savePlatformKey: typeof savePlatformKey;
  platformView: typeof platformView;
  startSync: typeof startSync;
  startDelete: typeof startDelete;
  postNote: typeof postNote;
};

/** How long a sign-in address works. */
const SIGN_IN_MINUTES = 10;

defineErrors({
  tool_no_answer: { status: 503, what: "The tool didn't answer just now.", next: "Nothing was changed. Wait a minute, then try again." },
  platform_key_needed: { status: 409, what: "Signing in needs one more key first.", next: "Reload the page, then press Connect again. It walks you through it." },
  sign_in_waiting: { status: 409, what: "We don't see a finished sign-in yet.", next: "Finish it in the other tab, then press Continue here. If that tab is gone, get a new link." },
  sign_in_expired: { status: 409, what: "The sign-in link has expired.", next: "Get a new link and sign in again. It takes about a minute." },
  sign_in_none: { status: 409, what: "There is no sign-in to finish.", next: "Press Connect to start one." },
  sign_in_address: { status: 503, what: "We got a sign-in address that isn't safe to open, so we stopped.", next: "Try again. If it keeps happening, use another way to connect, such as a file." },
  choice_gone: { status: 409, what: "That choice isn't in the account you signed in to any more.", next: "Pick another one from the list. If the right one is missing, sign in with the account that has it." },
  nothing_to_sync: { status: 409, what: "This doesn't update by itself.", next: "For a file, upload a newer one. Slack has nothing to update." },
  not_connected: { status: 409, what: "This tool isn't connected right now.", next: "Press Connect first." },
  load_not_started: { status: 503, what: "It's connected, but loading its data couldn't be started.", next: "Press Sync now. Otherwise it starts by itself tonight." },
  note_no_channel: { status: 409, what: "No channel is picked for notes yet.", next: "Pick a channel first, then send the test note." },
  access_not_ended: { status: 503, what: "Groundroot has stopped reading from this tool, but we couldn't end the access on the other side.", next: "Press Disconnect again in a few minutes. You can also remove the access in the tool itself, in its list of connected apps." },
  access_not_ended_deleting: { status: 503, what: "The data is being deleted, but we couldn't end the access on the other side.", next: "Remove it in the tool itself, in its list of connected apps." },
});

/** "Slow down" and "no answer" become words a person can act on. */
async function ask<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TryAgain) throw new AppError("tool_no_answer");
    throw error;
  }
}

/** Small letters, no doubles. */
const tidyWords = (words: string[]) => [...new Set(words.map((word) => word.toLowerCase()))];

type Ctx = SignedIn<unknown, unknown>;
const audit = ({ db, actor, ipHash }: Ctx, action: string, targetId?: string, result: "ok" | "failed" = "ok") =>
  auditInsert(db, { actorId: actor.id, action, targetKind: "source", targetId, result, ipHash });
const byOwner = ({ db, actor }: Ctx) => ({ no_access: isOwner(db, actor.id) });

/** Runs a check on a key or a sign-in. A refusal goes in the activity log. */
async function checked<T>(ctx: Ctx, action: string, targetId: string | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await ask(work);
  } catch (error) {
    if (error instanceof AppError) await audit(ctx, action, targetId, "failed").run();
    throw error;
  }
}

async function mustWork(connector: Connector): Promise<void> {
  const status = await connector.status();
  if (status.state !== "connected") throw new AppError(status.state === "broken" ? status.code : "sign_in_waiting");
}

export function buildConnectionRoutes(helpers: ConnectionHelpers): Route[] {
  const { openConnector } = helpers;
  const open = async (context: ConnectorContext, source: SourceRow, routeName: RouteName, settings: ConnectionSettings) =>
    openConnector(context, await asIf(context.env, source, routeName, settings));

  /** Starts loading, if the tool brings data at all. */
  async function load(ctx: Ctx, source: Known): Promise<Next> {
    if (!syncs(source.kind)) return { next: "done", id: source.id };
    try {
      await helpers.startSync(ctx.env, ctx.db, source.id);
    } catch (error) {
      // The connection itself was saved, so say that rather than only that the sync failed.
      throw error instanceof AppError && error.code !== "sync_not_started" ? error : new AppError("load_not_started");
    }
    return { next: "syncing", id: source.id };
  }

  /** A confirmed sign-in: put it to use, or first ask which website or channel. */
  async function afterSignIn(ctx: Ctx, source: Known, settings: ConnectionSettings, connector: Connector): Promise<Next> {
    if (TOOLS[source.kind].choice) {
      const choices = await ask(() => connector.read("choices", {}));
      // Someone may have signed in to another account this time.
      if (!settings.choice || !choices.some((choice) => choice.id === settings.choice!.id)) {
        const pending = { route: "platform" as const, startedAt: new Date().toISOString(), signedIn: true };
        await saveSource(ctx, source, { settings: { ...settings, pending }, checks: byOwner(ctx), alongside: [audit(ctx, "connection.sign_in", source.id)] });
        return { next: "choose", id: source.id };
      }
    }
    await switchRoute(ctx, source, { route: "platform", settings }, { openConnector, checks: byOwner(ctx), alongside: [audit(ctx, "connection.sign_in", source.id)] });
    return load(ctx, source);
  }

  /** What can be picked in the signed-in account: the new one if there is one, or the one in use. */
  async function signedIn(ctx: Ctx, source: Known): Promise<{ settings: ConnectionSettings; choices: Choice[] }> {
    const settings = await openSettings(ctx.env, source);
    const inUse = routeOf(source) === "platform" && source.status !== "disconnected";
    if (!TOOLS[source.kind].choice || !(settings.pending?.signedIn || inUse)) throw new AppError("not_connected");
    return { settings, choices: await ask(async () => (await open(ctx, source, "platform", settings)).read("choices", {})) };
  }

  return [
    route({
      ...API.savePlatformKey,
      handler: async (ctx) => {
        await takeTry(ctx.db, `platform-key:${ctx.actor.id}`, 10);
        await checked(ctx, "platform_key.save", undefined, () => helpers.savePlatformKey(ctx, ctx.body.key, [audit(ctx, "platform_key.save")]));
        return { ok: true };
      },
    }),

    route({
      ...API.connect,
      handler: async (ctx): Promise<Next> => {
        const { env, db, body } = ctx;
        const { kind } = body;
        if (!TOOLS[kind].routes.includes(body.route)) throw new AppError("bad_input", { route: "Choose one of the ways shown for this tool." });
        if (body.route === "direct" && !body.key) throw new AppError("bad_input", { key: "Paste the key." });
        await takeTry(db, `connect:${ctx.actor.id}`, 20);

        const [found] = await db.select().from(sources).where(and(eq(sources.kind, kind), ne(sources.route, "sample")));
        const now = new Date();
        const id = found?.id ?? newId();
        const source = (found ?? { id, kind, route: routeInDatabase(body.route), label: TOOLS[kind].title, status: "disconnected", secretEncrypted: null, allowedActions: [], lastOkAt: null, createdAt: now, updatedAt: now }) as Known;
        const settings = await openSettings(env, source);
        /** Notes what is asked for, next to the way in that is in use. */
        const save = async (next: ConnectionSettings) => (found
          ? saveSource(ctx, source, { settings: next, checks: byOwner(ctx), alongside: [audit(ctx, "connection.connect", id)] })
          : addSource(ctx, id, kind, body.route, next, [audit(ctx, "connection.connect", id)], byOwner(ctx))) as Promise<Known>;

        if (body.route === "csv") {
          // The import confirms it. Until then, whatever works now keeps working.
          await save({ ...settings, pending: { route: "csv", startedAt: now.toISOString(), signedIn: false } });
          return { next: "upload", id };
        }

        if (body.route === "direct") {
          const next = { ...settings, key: body.key };
          await checked(ctx, "connection.connect", id, async () => {
            const connector = await open(ctx, source, "direct", next);
            await connector.connect();
            await mustWork(connector);
          });
          const row = found ? source : await addSource(ctx, id, kind, "direct", {}, [], byOwner(ctx));
          await switchRoute(ctx, row, { route: "direct", settings: next }, { openConnector, checks: byOwner(ctx), alongside: [audit(ctx, "connection.connect", id)] });
          return load(ctx, source);
        }

        if (!(await helpers.platformView(ctx)).saved) throw new AppError("platform_key_needed");
        const next: ConnectionSettings = { ...settings, tenant: settings.tenant ?? newId(), pending: { route: "platform", startedAt: now.toISOString(), signedIn: false } };
        const returnTo = `${new URL(ctx.request.url).origin}/m/connections?signed-in=${id}`;
        const connector = await open({ env, db, returnTo }, source, "platform", next);
        const result = await checked(ctx, "connection.connect", id, () => connector.connect());
        if (result.next === "sign_in" && (!URL.canParse(result.url) || new URL(result.url).protocol !== "https:")) throw new AppError("sign_in_address");
        const saved = await save(next);
        return result.next === "sign_in" ? { next: "sign_in", id, url: result.url } : afterSignIn(ctx, saved, next, connector);
      },
    }),

    route({
      ...API.finishSignIn,
      handler: async (ctx): Promise<Next> => {
        // Roomy, because the page also checks by itself when the person comes back to it.
        await takeTry(ctx.db, `finish:${ctx.actor.id}`, 120);
        const source = await findSource(ctx.db, ctx.params.id);
        const settings = await openSettings(ctx.env, source);
        const { pending } = settings;
        if (pending?.route !== "platform") {
          // The other tab was faster.
          if (routeOf(source) === "platform" && source.status === "connected") return { next: syncs(source.kind) ? "syncing" : "done", id: source.id };
          throw new AppError("sign_in_none");
        }
        if (pending.signedIn) return { next: "choose", id: source.id };
        const connector = await open(ctx, source, "platform", settings);
        const status = await ask(() => connector.status());
        if (status.state === "waiting") throw new AppError(Date.now() - Date.parse(pending.startedAt) > SIGN_IN_MINUTES * 60_000 ? "sign_in_expired" : "sign_in_waiting");
        if (status.state === "broken") {
          await audit(ctx, "connection.sign_in", source.id, "failed").run();
          throw new AppError(status.code);
        }
        return afterSignIn(ctx, source, settings, connector);
      },
    }),

    route({
      ...API.connectionChoices,
      handler: async (ctx) => ({ choices: (await signedIn(ctx, await findSource(ctx.db, ctx.params.id))).choices }),
    }),

    route({
      ...API.choose,
      handler: async (ctx): Promise<Next> => {
        const { body } = ctx;
        const source = await findSource(ctx.db, ctx.params.id);
        const { settings, choices } = await signedIn(ctx, source);
        const picked = choices.find((choice) => choice.id === body.choiceId);
        if (!picked) throw new AppError("choice_gone");

        const brandWords = TOOLS[source.kind].choice!.asksBrandWords ? tidyWords(body.brandWords ?? settings.brandWords ?? []) : undefined;
        if (brandWords?.length === 0) throw new AppError("bad_input", { brandWords: "Enter at least one word, such as your company's name." });

        const otherSite = settings.choice !== undefined && settings.choice.id !== picked.id;
        const otherWords = brandWords !== undefined && JSON.stringify(brandWords) !== JSON.stringify(settings.brandWords ?? []);
        if (!settings.pending && settings.choice && !otherSite && !otherWords) return { next: "done", id: source.id };

        const { id, label } = picked;
        await switchRoute(ctx, source, { route: "platform", settings: { ...settings, choice: { id, label }, ...(brandWords && { brandWords }) } }, {
          openConnector, otherSite, otherWords, checks: byOwner(ctx), alongside: [audit(ctx, "connection.choose", source.id)],
        });
        return load(ctx, source);
      },
    }),

    route({
      ...API.syncNow,
      handler: async (ctx): Promise<Next> => {
        const source = await findSource(ctx.db, ctx.params.id);
        if (routeOf(source) === "csv" || !syncs(source.kind)) throw new AppError("nothing_to_sync");
        if (source.status === "disconnected") throw new AppError("not_connected");
        await takeTry(ctx.db, `sync:${ctx.actor.id}`, 20);
        // False means that one was running already, which is what was asked for.
        if (await helpers.startSync(ctx.env, ctx.db, source.id)) await audit(ctx, "connection.sync", source.id).run();
        return { next: "syncing", id: source.id };
      },
    }),

    route({
      ...API.disconnect,
      handler: async (ctx) => {
        const { env, db } = ctx;
        const source = await findSource(db, ctx.params.id);
        const { key: _key, pending: _pending, ...kept } = await openSettings(env, source).catch((error: unknown) => {
          // Settings that can't be opened any more must not stop anyone from disconnecting.
          if (error instanceof AppError && error.code === "decrypt_failed") return {} as ConnectionSettings;
          throw error;
        });
        const remove = ctx.query.data === "delete";
        // First here, so that reading stops at once whatever the other side answers.
        const saved = await saveSource(ctx, source, {
          values: { status: "disconnected" }, settings: kept, checks: byOwner(ctx), evenWhileDeleting: true,
          alongside: [audit(ctx, "connection.disconnect", source.id), ...(remove ? [audit(ctx, "connection.delete", source.id)] : [])],
        });
        let ended = true;
        try {
          if (routeOf(source) === "csv") await (await openConnector(ctx, saved)).disconnect();
          await endPlatformAccess(ctx, saved, openConnector);
        } catch (error) {
          if (!(error instanceof TryAgain) && !(error instanceof AppError)) throw error;
          ended = false; // Told below, once everything on this side is done.
        }
        if (remove) await helpers.startDelete(env, db, source.id);
        if (!ended) throw new AppError(remove ? "access_not_ended_deleting" : "access_not_ended");
        return { ok: true };
      },
    }),

    route({
      ...API.sendTestNote,
      handler: async (ctx) => {
        const source = await findSource(ctx.db, ctx.params.id);
        if (source.kind !== "slack") throw new AppError("not_found");
        if (source.status === "disconnected") throw new AppError("not_connected");
        await takeTry(ctx.db, `test-note:${ctx.actor.id}`, 5);
        const sent = await ask(() => helpers.postNote(ctx, "This is a test note from Groundroot. Notes about failed syncs and missed backups arrive in this channel."));
        if (!sent) throw new AppError("note_no_channel");
        await audit(ctx, "connection.test_note", source.id).run();
        return { ok: true };
      },
    }),
  ];
}

export const connectionRoutes: Route[] = buildConnectionRoutes({ openConnector, savePlatformKey, platformView, startSync, startDelete, postNote });
