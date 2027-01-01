// Connecting, choosing, syncing and disconnecting, for owners only. A working
// connection is never touched until the new one is known to work.
import { and, eq, inArray, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import { consentGiven, consentStands } from "../calls/consent.ts";
import { askModel } from "../ai/index.ts";
import { suggestNamesWith, type SuggestNames } from "../brain/names.ts";
import { copiesWith } from "../copy-out/store.ts";
import { auditInsert } from "../core/audit.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { ownDomainsOf } from "../core/domains.ts";
import { getWorkspace } from "../core/settings.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { isChat } from "../core/chat.ts";
import { API, type nextStep } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { textsRow } from "../crm-text/store.ts";
import { dailyMetrics, signups, sources, syncCursors, user, workspace } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { forgetReports } from "../reports/saved.ts";
import { canAsk, readRules, type SignupRules } from "../signups/shape.ts";
import { startDelete, startSync } from "../sync/index.ts";
import { dropOtherChannels } from "../current/messages.ts";
import { calendarChoice, calendarsOf } from "./google/calendar.ts";
import { channelChoice, postChannelNotice } from "./slack-channels/index.ts";
import { keyEmail, openConnector, postNote, sharesKeyWith, tidyKey, type ConnectorContext, type OpenConnector } from "./index.ts";
import { reloads, standardReload } from "./late.ts";
import { TOTAL } from "./posthog/index.ts";
import { projectOf } from "./posthog/key.ts";
import { NO_WRITES, openSettings, routeOf } from "./settings.ts";
import { addSource, allowedActions, asIf, findSource, saveSource, switchRoute } from "./switch.ts";
import { takeOver, uploadedBefore } from "./salesforce/takeover.ts";
import { look, readAddress, readSheet, sheetsApi, findTab, uploadOf, type Sheet } from "./sheets/index.ts";
import { readsSheet, syncs, TOOLS } from "./tools.ts";
import { checkMatch } from "./csv/import.ts";
import { discard } from "./csv/store.ts";
import { guessMatch } from "./csv/table.ts";
import { bigquery } from "./warehouse/bigquery.ts";
import { TABLE_KINDS, type ApprovedTables, type TableKind } from "./warehouse/names.ts";
import { onlyTables, tablesChoice, type Warehouse } from "./warehouse/tables.ts";
import { isAnswerKind, TEXT_KINDS, textFlag, TryAgain, type Choice, type ConnectionSettings, type Connector, type SourceRow, type ToolKind } from "./types.ts";

type Next = z.output<typeof nextStep>;
type Known = SourceRow & { kind: ToolKind };

/** Tests pass their own, so nothing leaves the machine. */
export type ConnectionHelpers = {
  openConnector: OpenConnector;
  startSync: typeof startSync;
  startDelete: typeof startDelete;
  postNote: typeof postNote;
  postChannelNotice: typeof postChannelNotice;
  suggestNames: SuggestNames;
  openWarehouse: (key: string) => Warehouse;
};

defineErrors({
  tool_no_answer: { status: 503, what: "The tool didn't answer just now.", next: "Nothing was changed. Wait a minute, then try again." },
  key_not_shared: { status: 409, what: "There is no key from another Google tool to use here.", next: "Reload the page, then paste the key." },
  choice_gone: { status: 409, what: "That one isn't in the list any more.", next: "Pick another one. If the right one is missing, open the tool itself and share it with the account that your key belongs to. Then open this list again." },
  channel_gone: { status: 409, what: "One of those channels isn't in the list any more.", next: "Close this and open it again. If a channel is missing, invite the app to it in Slack first." },
  calendar_not_shared: { status: 400, what: "Not every calendar in your list is shared with the service account, so nothing was saved.", next: "Ask that person to follow the steps above, or take their address off the list. A new share can take a few minutes." },
  nothing_to_sync: { status: 409, what: "This doesn't update by itself.", next: "For a file, upload a newer one. Slack notes and Teams have nothing to update, and AI models are asked once a month." },
  reload_not_here: { status: 409, what: "This tool's days can't be read again by themselves.", next: "It works for tools with daily numbers that are connected with a key. For a file, upload a newer one." },
  signups_at_posthog: { status: 409, what: "PostHog is connected, and its signups are the ones that count here. So the steps are set there.", next: "Change them at PostHog under Connections, or disconnect PostHog first." },
  signups_not_read_again: { status: 503, what: "Your choice is saved, but your file couldn't be read again with it.", next: "Save once more in a minute, or upload the file again." },
  not_connected: { status: 409, what: "This tool isn't connected right now.", next: "Press Connect first." },
  load_not_started: { status: 503, what: "It's connected, but loading its data couldn't be started.", next: "Press Sync now. Otherwise it starts by itself tonight." },
  activity_not_started: { status: 503, what: "Your choice is saved, but copying couldn't be started.", next: "Press Sync now. Otherwise it starts by itself tonight." },
  file_not_deleted: { status: 503, what: "Groundroot has stopped using the file, but the copy it keeps couldn't be deleted just now.", next: "Press Delete its data to try again. If you'd rather keep the numbers, the copy goes away with your next upload." },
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

async function findCalendar(db: Db, id: string | undefined): Promise<Known> {
  const source = await findSource(db, id);
  if (source.kind !== "google_calendar") throw new AppError("not_found");
  return source;
}

async function findChannels(db: Db, id: string | undefined): Promise<Known> {
  const source = await findSource(db, id);
  if (source.kind !== "slack_channels") throw new AppError("not_found");
  return source;
}

async function findTables(db: Db, id: string | undefined): Promise<Known> {
  const source = await findSource(db, id);
  if (TOOLS[source.kind].choice?.what !== "tables") throw new AppError("not_found");
  return source;
}

async function findSheet(db: Db, id: string | undefined): Promise<Known> {
  const source = await findSource(db, id);
  if (!TOOLS[source.kind].sheet) throw new AppError("not_found");
  return source;
}
/** Of a sheet that is being picked, with the newest key. */
function withNewestKey(settings: ConnectionSettings): ConnectionSettings {
  const key = settings.waiting?.key ?? settings.key;
  if (!key) throw new AppError("not_connected");
  return { ...settings, key };
}

async function findSignups(db: Db, id: string | undefined): Promise<Known> {
  const source = await findSource(db, id);
  if (TOOLS[source.kind].choice?.what !== "steps") throw new AppError("not_found");
  return source;
}
const rulesOf = async (db: Db): Promise<SignupRules> => readRules((await getWorkspace(db)).signupRulesJson);
/** What Connections says is set for a product tool. */
const totalsToo = ({ dailyTotals }: SignupRules) => (dailyTotals ? ", daily totals of all events" : "");
const stepsLabel = ({ steps }: SignupRules) => (steps.length === 0 ? "No setup steps" : `${steps.length} setup ${steps.length === 1 ? "step" : "steps"}`);

const uploadFor = (kind: ToolKind, object: TableKind) => TOOLS[kind].uploads.find((one) => one.object === object)!;

/** Small letters, no doubles. */
const tidyWords = (words: string[]) => [...new Set(words.map((word) => word.toLowerCase()))];

type Ctx = SignedIn<unknown, unknown>;
const audit = ({ db, actor, ipHash }: Ctx, action: string, targetId?: string, result: "ok" | "failed" = "ok") =>
  auditInsert(db, { actorId: actor.id, action, targetKind: "source", targetId, result, ipHash });
const byOwner = ({ db, actor }: Ctx) => ({ no_access: isOwner(db, actor.id) });

/** Runs a check on a key. A refusal goes in the activity log. */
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
  if (status.state !== "connected") throw new AppError(status.state === "broken" ? status.code : "not_connected");
}

/** The key that another Google tool already uses, first of all one that works. It never goes to the browser and back. */
async function sharedKey({ env, db }: Ctx, kind: ToolKind): Promise<string> {
  const others = sharesKeyWith(kind);
  const [source] = others.length > 0 ? await db.select().from(sources).where(and(inArray(sources.kind, others), eq(sources.route, "direct"), ne(sources.status, "disconnected"))).orderBy(sources.status) : [];
  const key = source && (await openSettings(env, source)).key;
  if (!key) throw new AppError("key_not_shared");
  return key;
}

/** One website, ad account or model from a list. Calendars, channels, steps and tables have routes of their own. */
const picksOne = (kind: ToolKind): boolean => ["website", "account", "model"].includes(TOOLS[kind].choice?.what ?? "");

export function buildConnectionRoutes(helpers: ConnectionHelpers): Route[] {
  const { openConnector } = helpers;
  const open = async (context: ConnectorContext, source: SourceRow, settings: ConnectionSettings) =>
    openConnector(context, await asIf(context.env, source, "direct", settings));

  /** Starts loading, if the tool brings data at all. */
  async function load(ctx: Ctx, source: Known, { channels }: ConnectionSettings): Promise<Next> {
    // A channel is read only once its notice is posted, so at first there is nothing to load.
    const waits = channels && !Object.values(channels).some(({ notice }) => notice === "posted");
    if (waits || !syncs(source.kind)) return { next: "done", id: source.id };
    try {
      await helpers.startSync(ctx.env, ctx.db, source.id);
    } catch (error) {
      // The connection itself was saved, so say that rather than only that the sync failed.
      throw error instanceof AppError && error.code !== "sync_not_started" ? error : new AppError("load_not_started");
    }
    return { next: "syncing", id: source.id };
  }

  /** What can be picked with a key: the new one if it still waits for a choice, or the one in use. */
  async function choicesFor(ctx: Ctx, source: Known, wanted?: ConnectionSettings): Promise<{ settings: ConnectionSettings; choices: Choice[] }> {
    const saved = wanted ?? (await openSettings(ctx.env, source));
    const inUse = routeOf(source) === "direct" && source.status !== "disconnected";
    const key = saved.waiting?.key ?? (inUse ? saved.key : undefined);
    if (!TOOLS[source.kind].choice || !key) throw new AppError("not_connected");
    const settings = { ...saved, key };
    return { settings, choices: await ask(async () => (await open(ctx, source, settings)).read("choices", {})) };
  }

  /** Tries the choice, then makes it the one in use and starts loading. */
  async function useChoice(ctx: Ctx, source: Known, next: ConnectionSettings, changed: { otherSite: boolean; otherWords: boolean }, alongside: BatchItem<"sqlite">[] = []): Promise<Next> {
    await checked(ctx, "connection.choose", source.id, async () => mustWork(await open(ctx, source, next)));
    await switchRoute(ctx, source, { route: "direct", settings: next }, { openConnector, ...changed, checks: byOwner(ctx), alongside: [...alongside, audit(ctx, "connection.choose", source.id)] });
    return load(ctx, source, next);
  }

  /** The columns of a table that an owner is about to allow, with the newest key. */
  const columnsOf = async (settings: ConnectionSettings, table: string): Promise<string[]> => {
    const key = settings.waiting?.key ?? settings.key;
    if (!key) throw new AppError("not_connected");
    return (await onlyTables(helpers.openWarehouse(key), [table]).columns(table)).map(({ name }) => name);
  };

  return [
    route({
      ...API.connect,
      handler: async (ctx): Promise<Next> => {
        const { env, db, body } = ctx;
        const { kind } = body;
        if (!TOOLS[kind].routes.includes(body.route)) throw new AppError("bad_input", { route: "Choose one of the ways shown for this tool." });
        if (body.route === "direct" && !body.key && !body.sharedKey) throw new AppError("bad_input", { key: "Paste the key." });
        await takeTry(db, `connect:${ctx.actor.id}`, 20);
        // Transcripts wait for the owner's word that everyone on the calls agrees.
        const bringsCalls = TOOLS[kind].objects.includes("calls");
        if (bringsCalls && !(await consentGiven(db))) throw new AppError("calls_no_consent");
        const checks = { ...byOwner(ctx), ...(bringsCalls && { calls_no_consent: consentStands }) };

        const [found] = await db.select().from(sources).where(and(eq(sources.kind, kind), ne(sources.route, "sample")));
        const now = new Date();
        const id = found?.id ?? newId();
        const source = (found ?? { id, kind, route: body.route, label: TOOLS[kind].title, status: "disconnected", secretEncrypted: null, allowedActions: [], lastOkAt: null, createdAt: now, updatedAt: now }) as Known;
        const settings = await openSettings(env, source);
        /** Notes what is asked for, next to the way in that is in use. */
        const save = (next: ConnectionSettings) => (found
          ? saveSource(ctx, source, { settings: next, checks, alongside: [audit(ctx, "connection.connect", id)] })
          : addSource(ctx, id, kind, body.route, next, [audit(ctx, "connection.connect", id)], checks));

        if (body.route === "csv") {
          // The import confirms it. Until then, whatever works now keeps working.
          await save({ ...settings, pending: { route: "csv", startedAt: now.toISOString(), signedIn: false } });
          return { next: "upload", id };
        }

        if (TOOLS[kind].sheet) {
          const next = await checked(ctx, "connection.connect", id, async (): Promise<ConnectionSettings & { works: boolean }> => {
            const key = body.sharedKey ? await sharedKey(ctx, kind) : tidyKey(kind, body.key!);
            // An account that may write there must not read here as well.
            if (await copiesWith(env, db, keyEmail(kind, { key }))) throw new AppError("copy_key_reads", { key: "Use the key of another service account." });
            const connector = await open(ctx, source, { ...settings, key });
            await connector.connect();
            // With the sheet from before, if that one still opens. If not, the owner names it again.
            return { ...settings, key, works: readsSheet(source) && settings.sheet !== undefined && (await connector.status()).state === "connected" };
          });
          const { works, ...whole } = next;
          if (!works) {
            await save({ ...settings, waiting: { key: whole.key!, startedAt: now.toISOString() } });
            return { next: "choose", id };
          }
          await switchRoute(ctx, source, { route: "direct", settings: whole }, { openConnector, checks, alongside: [audit(ctx, "connection.connect", id)] });
          return load(ctx, source, whole);
        }

        const picks = TOOLS[kind].choice !== null;
        const { choice, webAddress: _account, ...rest } = settings;
        const next = await checked(ctx, "connection.connect", id, async (): Promise<ConnectionSettings> => {
          const key = body.sharedKey ? await sharedKey(ctx, kind) : tidyKey(kind, body.key!, body.address, body.clientId);
          // An account that may write there must not read here as well.
          if (await copiesWith(env, db, keyEmail(kind, { key }))) throw new AppError("copy_key_reads", { key: "Use the key of another service account." });
          if (kind === "posthog" && choice && choice.id !== projectOf(key)) throw new AppError("posthog_other_project");
          const tried: ConnectionSettings = { ...rest, key };
          const connector = await open(ctx, source, tried);
          await connector.connect();
          // Someone may have made the new key for another account, which can't see the old website.
          const seen = picks && choice ? await (await open(ctx, source, { ...tried, choice })).read("choices", {}) : [];
          // Of several calendars or channels, one is enough: a sync then says which others are missing.
          const same = choice && (kind !== "posthog" || canAsk(await rulesOf(db))) && (picksOne(kind) ? seen.some((one) => one.id === choice.id) : seen.length > 0);
          const whole = same ? { ...tried, choice } : tried;
          if (same || !picks) await mustWork(await open(ctx, source, whole));
          return whole;
        });
        if (picks && !next.choice) {
          await save({ ...settings, waiting: { key: next.key!, startedAt: now.toISOString() } });
          return { next: "choose", id };
        }
        // Files and sheets from this Salesforce that came in under "Another CRM" keep their history here.
        const moved = kind === "salesforce" && !found ? await checked(ctx, "connection.connect", id, () => uploadedBefore(db, next)) : null;
        if (moved) {
          const { sheet: _sheet, ...had } = await openSettings(env, moved);
          const { checks: still, statements } = takeOver(db, moved, TOOLS.salesforce.title, allowedActions(kind));
          const row = await switchRoute(ctx, moved, { route: "direct", settings: { ...had, key: next.key } }, { openConnector, otherTool: true, checks: { ...checks, ...still }, alongside: [...statements, audit(ctx, "connection.connect", moved.id)] });
          return load(ctx, { ...row, kind }, next);
        }
        const row = found ? source : await addSource(ctx, id, kind, "direct", {}, [], checks);
        await switchRoute(ctx, row, { route: "direct", settings: next }, { openConnector, checks, alongside: [audit(ctx, "connection.connect", id)] });
        return load(ctx, source, next);
      },
    }),

    route({
      ...API.connectionChoices,
      handler: async (ctx) => {
        // Roomy, because the owner looks again after each change at Google.
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findSource(ctx.db, ctx.params.id);
        const { settings, choices } = await choicesFor(ctx, source);
        return { choices, email: keyEmail(source.kind, settings) };
      },
    }),

    route({
      ...API.suggestNames,
      handler: async (ctx) => {
        // It opens a website and uses AI, so it is kept rarer than looking at the list.
        await takeTry(ctx.db, `names:${ctx.actor.id}`, 15);
        const source = await findSource(ctx.db, ctx.params.id);
        if (!TOOLS[source.kind].choice?.asksBrandWords) throw new AppError("not_found");
        // Only a website that the tool lists for this key, never any address that is sent.
        const picked = (await choicesFor(ctx, source)).choices.find((choice) => choice.id === ctx.body.choiceId);
        if (!picked) throw new AppError("choice_gone");
        return helpers.suggestNames(ctx, picked.id, new URL(ctx.request.url).hostname);
      },
    }),

    route({
      ...API.choose,
      handler: async (ctx): Promise<Next> => {
        const { body } = ctx;
        const source = await findSource(ctx.db, ctx.params.id);
        if (!picksOne(source.kind)) throw new AppError("not_found"); // the others have routes of their own, below
        const { settings, choices } = await choicesFor(ctx, source);
        const picked = choices.find((choice) => choice.id === body.choiceId);
        if (!picked) throw new AppError("choice_gone");

        const brandWords = TOOLS[source.kind].choice!.asksBrandWords ? tidyWords(body.brandWords ?? settings.brandWords ?? []) : undefined;
        if (brandWords?.length === 0) throw new AppError("bad_input", { brandWords: "Enter at least one word, such as your company's name." });

        const otherSite = settings.choice !== undefined && settings.choice.id !== picked.id;
        const otherWords = brandWords !== undefined && JSON.stringify(brandWords) !== JSON.stringify(settings.brandWords ?? []);
        if (!settings.waiting && source.status === "connected" && settings.choice && !otherSite && !otherWords) return { next: "done", id: source.id };

        const { id, label } = picked;
        const next: ConnectionSettings = { ...settings, choice: { id, label }, ...(brandWords && { brandWords }) };
        return useChoice(ctx, source, next, { otherSite, otherWords });
      },
    }),

    route({
      ...API.calendars,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findCalendar(ctx.db, ctx.params.id);
        const { settings, choices } = await choicesFor(ctx, source);
        const shared = new Set(choices.map((one) => one.id));
        return { email: keyEmail(source.kind, settings), calendars: calendarsOf(settings).map((address) => ({ address, shared: shared.has(address) })) };
      },
    }),

    route({
      ...API.saveCalendars,
      handler: async (ctx): Promise<Next> => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findCalendar(ctx.db, ctx.params.id);
        const addresses = [...new Set(ctx.body.calendars)];
        const saved = await openSettings(ctx.env, source);
        const next = { ...saved, choice: calendarChoice(addresses) };
        const { settings, choices } = await checked(ctx, "connection.choose", source.id, () => choicesFor(ctx, source, next));
        const shared = new Set(choices.map((one) => one.id));
        // By its place in the list. An error never repeats an address.
        const missing = addresses.flatMap((address, i) => (shared.has(address) ? [] : [i + 1]));
        if (missing.length > 0) {
          await audit(ctx, "connection.choose", source.id, "failed").run();
          throw new AppError("calendar_not_shared", { calendars: `Not shared yet: ${missing.length === 1 ? "number" : "numbers"} ${missing.join(", ")} in your list.` });
        }
        return useChoice(ctx, source, settings, { otherSite: saved.choice !== undefined && saved.choice.id !== next.choice.id, otherWords: false });
      },
    }),

    route({
      ...API.channels,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findChannels(ctx.db, ctx.params.id);
        const { settings: { channels = {} }, choices } = await choicesFor(ctx, source);
        const seen = new Set(choices.map(({ id }) => id));
        // One that the app has left stays on the list, so that its tick can be taken away.
        const all = [...choices, ...Object.entries(channels).filter(([id]) => !seen.has(id)).map(([id, { label }]) => ({ id, label: `${label}, which the app isn't in any more` }))];
        return { channels: all.map(({ id, label }) => ({ id, label, picked: Object.hasOwn(channels, id) })) };
      },
    }),

    route({
      ...API.saveChannels,
      handler: async (ctx): Promise<Next> => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findChannels(ctx.db, ctx.params.id);
        const { settings, choices } = await checked(ctx, "connection.choose", source.id, () => choicesFor(ctx, source));
        const before = settings.channels ?? {}, names = new Map(choices.map(({ id, label }) => [id, label]));
        const ids = [...new Set(ctx.body.channels)].sort();
        if (ids.some((id) => !names.has(id) && !Object.hasOwn(before, id))) throw new AppError("channel_gone");
        const channels = Object.fromEntries(ids.map((id) => [id, { ...(before[id] ?? { notice: "none" as const, at: null }), label: names.get(id) ?? before[id]!.label }]));
        return useChoice(ctx, source, { ...settings, channels, choice: channelChoice(ids) }, { otherSite: false, otherWords: settings.choice?.id !== ids.join(" ") }, dropOtherChannels(ctx.db, source.id, ids));
      },
    }),

    route({
      ...API.postNotice,
      handler: async (ctx) => {
        const { env, db, body: { channel, there } } = ctx;
        await takeTry(db, `notice:${ctx.actor.id}`, 60);
        const source = await findChannels(db, ctx.params.id);
        if (source.status === "disconnected") throw new AppError("not_connected");
        const settings = await openSettings(env, source), picked = settings.channels?.[channel];
        if (!picked) throw new AppError("channel_gone");
        if (picked.notice === "posted") return { ok: true };
        const note = (row: SourceRow, notice: "none" | "unsure" | "posted", at: Date | null, result?: "ok" | "failed") => saveSource(ctx, row, {
          settings: { ...settings, channels: { ...settings.channels, [channel]: { label: picked.label, notice, at: at?.toISOString() ?? null } } }, checks: byOwner(ctx), alongside: result ? [audit(ctx, "connection.notice", source.id, result)] : [],
        });
        // Someone who has seen it in Slack says so. Reading starts now, not when it may have arrived.
        if (there) {
          if (picked.notice !== "unsure") throw new AppError("connection_changed");
          await note(source, "posted", new Date(), "ok");
          return { ok: true };
        }
        // Noted before it leaves: whatever happens after this, it is never posted a second time by itself.
        const asked = await note(source, "unsure", null);
        try {
          await helpers.postChannelNotice(settings, channel);
        } catch (error) {
          const unsure = error instanceof TryAgain && error.code !== "tool_slow_down";
          await note(asked, unsure ? "unsure" : "none", null, "failed");
          throw unsure ? new AppError("slack_notice_unsure") : error instanceof TryAgain ? new AppError("tool_no_answer") : error;
        }
        await note(asked, "posted", new Date(), "ok");
        return { ok: true };
      },
    }),

    route({
      ...API.tables,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findTables(ctx.db, ctx.params.id);
        const settings = await openSettings(ctx.env, source), { tables = {} } = settings;
        return { email: keyEmail(source.kind, settings), tables: TABLE_KINDS.flatMap((object) => (tables[object] ? [{ object, ...tables[object] }] : [])) };
      },
    }),

    route({
      ...API.tableColumns,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findTables(ctx.db, ctx.params.id), { object, table } = ctx.query;
        const saved = await openSettings(ctx.env, source), before = saved.tables?.[object];
        const columns = await ask(() => columnsOf(saved, table));
        // A warehouse writes "created_at" where a file says "Created at".
        const spoken = new Map(columns.map((name) => [name.replaceAll("_", " "), name]));
        const known = before?.table === table ? Object.fromEntries(Object.entries(before.match).map(([ours, theirs]) => [ours, theirs.replaceAll("_", " ")])) : {};
        const guess = guessMatch(uploadFor(source.kind, object), [...spoken.keys()], known);
        return { table, columns, match: Object.fromEntries(Object.entries(guess).map(([ours, theirs]) => [ours, spoken.get(theirs)!])) };
      },
    }),

    route({
      ...API.saveTables,
      handler: async (ctx): Promise<Next> => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findTables(ctx.db, ctx.params.id);
        const saved = await openSettings(ctx.env, source), before = saved.tables ?? {}, key = saved.waiting?.key ?? saved.key;
        if (!key) throw new AppError("not_connected");
        const tables: ApprovedTables = {};
        const wrong: Record<string, string> = {};
        for (const { object, table, match } of ctx.body.tables) {
          const columns = await checked(ctx, "connection.choose", source.id, () => columnsOf(saved, table));
          try {
            tables[object] = { table, match: checkMatch(uploadFor(source.kind, object), columns, match).match };
          } catch (error) {
            if (!(error instanceof AppError) || !error.fields) throw error;
            for (const [name, why] of Object.entries(error.fields)) wrong[`${object}-${name}`] = why;
          }
        }
        if (Object.keys(wrong).length > 0) throw new AppError("bad_input", wrong);
        // The rows of a table that was read stay until their data is deleted. Two tables would leave a mix that nobody can take apart.
        const read = new Set((await ctx.db.select({ object: syncCursors.object }).from(syncCursors).where(eq(syncCursors.sourceId, source.id))).map(({ object }) => object));
        if (TABLE_KINDS.some((object) => before[object] && before[object].table !== tables[object]?.table && read.has(object))) throw new AppError("warehouse_other_table");
        const changed = JSON.stringify(tables) !== JSON.stringify(before);
        if (!saved.waiting && !changed && source.status === "connected") return { next: "done", id: source.id };
        return useChoice(ctx, source, { ...saved, key, tables, choice: tablesChoice(tables) }, { otherSite: false, otherWords: changed });
      },
    }),

    route({
      ...API.sheet,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findSheet(ctx.db, ctx.params.id);
        const settings = await openSettings(ctx.env, source), { sheet } = settings;
        return { email: keyEmail(source.kind, settings), sheet: sheet ? { address: `https://docs.google.com/spreadsheets/d/${sheet.id}/edit`, name: sheet.name, tab: sheet.tab, object: sheet.object } : null };
      },
    }),

    route({
      ...API.sheetTabs,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findSheet(ctx.db, ctx.params.id);
        const settings = withNewestKey(await openSettings(ctx.env, source));
        const { id, tab } = readAddress(ctx.body.address);
        const { name, tabs } = await ask(() => sheetsApi(settings).about(id));
        return { name, tabs: tabs.map((one) => one.name), picked: tabs.find((one) => one.id === tab)?.name ?? null };
      },
    }),

    route({
      ...API.sheetColumns,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const { env, body: { address, tab, object } } = ctx;
        const source = await findSheet(ctx.db, ctx.params.id);
        uploadOf(source.kind, object);
        const settings = withNewestKey(await openSettings(env, source)), api = sheetsApi(settings), { id } = readAddress(address);
        return ask(async () => look(env, source, api, id, findTab((await api.about(id)).tabs, tab), object, settings, newId()));
      },
    }),

    route({
      ...API.saveSheet,
      handler: async (ctx): Promise<Next> => {
        const { env, db, body } = ctx;
        // Each one reads the whole tab.
        await takeTry(db, `import:${ctx.actor.id}`, 30);
        const source = await findSheet(db, ctx.params.id);
        const { file: _file, ...saved } = await openSettings(env, source);
        const settings = withNewestKey(saved), api = sheetsApi(settings), { id } = readAddress(body.address);
        const { object, tab } = body, trial = newId();
        uploadOf(source.kind, object);
        const sheet = await checked(ctx, "connection.choose", source.id, async (): Promise<Sheet> => {
          const { name, tabs } = await api.about(id);
          const wanted: Sheet = { id, name: name.slice(0, 300), tab: findTab(tabs, tab).name, object, match: body.match, fixed: body.fixed ?? {} };
          // A try that leaves nothing behind: a date or a number that can be read in two ways shows here, next to its column, and not at night.
          try {
            return { ...wanted, ...(await readSheet(env, source, api, wanted, await getWorkspace(db), trial)) };
          } finally {
            await discard(env, source.id, trial);
          }
        });
        const changed = JSON.stringify(sheet) !== JSON.stringify(saved.sheet);
        return useChoice(ctx, source, { ...settings, sheet, matches: { ...saved.matches, [object]: sheet.match }, fixed: { ...saved.fixed, [object]: sheet.fixed } }, { otherSite: false, otherWords: changed });
      },
    }),

    route({
      ...API.signupRules,
      handler: async (ctx) => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findSignups(ctx.db, ctx.params.id);
        const { testers, ...rules } = await rulesOf(ctx.db);
        const owners = await ctx.db.select({ email: user.email }).from(user).where(eq(user.role, "owner"));
        const events = source.kind === "posthog" ? (await choicesFor(ctx, source)).choices.map((one) => one.id) : null;
        return { rules, testers: testers.length, ownDomains: [...ownDomainsOf(owners.map((one) => one.email))].sort(), events };
      },
    }),

    route({
      ...API.saveSignupRules,
      handler: async (ctx): Promise<Next> => {
        const { env, db, body } = ctx;
        await takeTry(db, `choices:${ctx.actor.id}`, 60);
        const source = await findSignups(db, ctx.params.id);
        const before = await rulesOf(db);
        const testers = body.testers === null ? before.testers : [...new Set(await Promise.all(body.testers.map((email) => emailFingerprint(env.ENCRYPTION_SECRET, email))))].sort();
        const { signup, steps, use } = body;
        const rules: SignupRules = { signup, steps, use, domains: [...new Set(body.domains)].sort(), dailyTotals: source.kind === "posthog" && (body.dailyTotals ?? before.dailyTotals), testers };
        const set = db.update(workspace).set({ signupRulesJson: rules });
        if (source.kind === "posthog") {
          if (rules.steps.some((one) => one.event === null)) throw new AppError("bad_input", { steps: "Pick an event for each step." });
          const settings = await openSettings(env, source), key = settings.waiting?.key ?? settings.key;
          if (!key) throw new AppError("not_connected");
          const changed = JSON.stringify(rules) !== JSON.stringify(before);
          if (!settings.waiting && !changed && source.status === "connected") return { next: "done", id: source.id };
          // Those counted by the old rules go first, so that the two never mix. Daily totals follow no rule, and the sync takes them away once nobody wants them.
          const recount = JSON.stringify({ ...rules, dailyTotals: false }) !== JSON.stringify({ ...before, dailyTotals: false });
          const old = recount ? [db.delete(signups).where(eq(signups.sourceId, source.id)), db.delete(dailyMetrics).where(and(eq(dailyMetrics.sourceId, source.id), eq(dailyMetrics.metric, TOTAL)))] : [];
          return useChoice(ctx, source, { ...settings, key, choice: { id: projectOf(key), label: `${rules.signup === null ? "No signup event yet" : stepsLabel(rules)}${totalsToo(rules)}` } }, { otherSite: false, otherWords: changed }, [set, ...old]);
        }
        const [posthog] = await db.select({ id: sources.id }).from(sources).where(and(eq(sources.kind, "posthog"), ne(sources.status, "disconnected")));
        if (posthog) throw new AppError("signups_at_posthog");
        const settings = await openSettings(env, source);
        const used = (readsSheet(source) ? settings.sheet : settings.file) !== undefined && source.status !== "disconnected";
        // A file has columns in place of events. Its people stay, and the newest file is read again below.
        const mine: SignupRules = { ...rules, signup: null, use: null, steps: rules.steps.map(({ name }) => ({ name, event: null })) };
        await saveSource(ctx, source, {
          settings: { ...settings, choice: { id: "file", label: stepsLabel(mine) } }, mustBeIdle: used, checks: byOwner(ctx),
          alongside: [db.update(workspace).set({ signupRulesJson: mine }), forgetReports(db), audit(ctx, "connection.choose", source.id)],
        });
        if (!used) return { next: "done", id: source.id };
        const started = await helpers.startSync(env, db, source.id).catch(async (error: unknown) => { await recordError(db, codeOf(error), "saveSignupRules"); return false; });
        if (!started) throw new AppError("signups_not_read_again");
        return { next: "syncing", id: source.id };
      },
    }),

    route({
      ...API.saveActivityKinds,
      handler: async (ctx) => {
        const { env, db } = ctx;
        await takeTry(db, `choices:${ctx.actor.id}`, 60);
        const source = await findSource(db, ctx.params.id);
        const { activity = [], texts: withText = [] } = TOOLS[source.kind];
        if (activity.length === 0) throw new AppError("not_found");
        if (routeOf(source) !== "direct" || source.status === "disconnected") throw new AppError("not_connected");
        const kinds = activity.filter((kind) => ctx.body.kinds.includes(kind));
        if (ctx.body.kinds.some((kind) => !activity.includes(kind)) || ctx.body.texts?.some((kind) => !withText.includes(kind))) throw new AppError("bad_input", { kinds: "Choose from the kinds shown for this tool." });
        const had = TEXT_KINDS.filter((kind) => source.activityKinds?.includes(textFlag(kind)));
        const texts = (ctx.body.texts ?? had).filter((kind) => kinds.includes(kind) && withText.includes(kind)).map(textFlag);
        const other = TEXT_KINDS.some((kind) => had.includes(kind) !== texts.includes(textFlag(kind)));
        await saveSource(ctx, source, { values: { activityKinds: kinds.length > 0 ? [...kinds, ...texts] : null }, settings: await openSettings(env, source), checks: byOwner(ctx), alongside: [audit(ctx, "connection.activity", source.id), ...(other ? [audit(ctx, "connection.activity_text", source.id)] : []),
          // Turned on now, all texts of a kind are read, also if some of an earlier time were deleted.
          ctx.db.delete(syncCursors).where(and(eq(syncCursors.sourceId, source.id), inArray(syncCursors.object, TEXT_KINDS.filter((kind) => !had.includes(kind) && texts.includes(textFlag(kind))).map(textsRow))))] });
        // It brings what was picked, and removes what wasn't. If a sync is running already, it starts one for this as soon as it ends.
        try {
          await helpers.startSync(env, db, source.id, new Date(), "activity");
        } catch (error) {
          throw error instanceof AppError && error.code !== "sync_not_started" ? error : new AppError("activity_not_started");
        }
        return { ok: true };
      },
    }),

    route({
      ...API.syncNow,
      handler: async (ctx): Promise<Next> => {
        const source = await findSource(ctx.db, ctx.params.id);
        if (routeOf(source) === "csv" || !syncs(source.kind)) throw new AppError("nothing_to_sync");
        if (source.status === "disconnected") throw new AppError("not_connected");
        if (routeOf(source) === "retired") throw new AppError("connection_retired");
        await takeTry(ctx.db, `sync:${ctx.actor.id}`, 20);
        // False means that one was running already, which is what was asked for.
        if (await helpers.startSync(ctx.env, ctx.db, source.id)) await audit(ctx, "connection.sync", source.id).run();
        return { next: "syncing", id: source.id };
      },
    }),

    route({
      ...API.reloadDays,
      handler: async (ctx) => {
        const source = await findSource(ctx.db, ctx.params.id);
        if (!reloads(source)) throw new AppError("reload_not_here");
        if (source.status === "disconnected") throw new AppError("not_connected");
        const { days } = ctx.body;
        // The standard is kept as nothing, so that it can change with a later version.
        const reloadDays = days === standardReload(source.kind) ? null : days;
        if (reloadDays !== source.reloadDays) await changeIf(ctx.db, byOwner(ctx), [ctx.db.update(sources).set({ reloadDays }).where(eq(sources.id, source.id)), audit(ctx, "connection.reload_days", source.id)]);
        return { ok: true };
      },
    }),

    route({
      ...API.disconnect,
      handler: async (ctx) => {
        const { env, db } = ctx;
        const source = await findSource(db, ctx.params.id);
        const { key: _key, pending: _pending, waiting: _waiting, channels, ...rest } = await openSettings(env, source).catch((error: unknown) => {
          // Settings that can't be opened any more must not stop anyone from disconnecting.
          if (error instanceof AppError && error.code === "decrypt_failed") return {} as ConnectionSettings;
          throw error;
        });
        // Whoever connects again later has to tell the people in each channel again.
        const kept: ConnectionSettings = { ...rest, ...(channels && { channels: Object.fromEntries(Object.entries(channels).map(([one, { label }]) => [one, { label, notice: "none" as const, at: null }])) }) };
        const remove = ctx.query.data === "delete";
        // First here, so that reading stops at once whatever happens to the file.
        const saved = await saveSource(ctx, source, {
          values: { status: "disconnected", ...NO_WRITES, ...(isAnswerKind(source.kind) && { allowedActions: source.allowedActions.filter((action) => action !== "ask") }) }, settings: kept, checks: byOwner(ctx), evenWhileDeleting: true,
          alongside: [audit(ctx, "connection.disconnect", source.id), ...(remove ? [audit(ctx, "connection.delete", source.id)] : [])],
        });
        // Deleting the data deletes the file too, and keeps trying by itself.
        if (remove) await helpers.startDelete(env, db, source.id);
        else if (readsSheet(source) || (routeOf(source) === "csv" && TOOLS[source.kind].uploads.length > 0)) {
          try {
            await (await openConnector(ctx, saved)).disconnect();
          } catch (error) {
            await recordError(db, "old_file_not_deleted", "disconnect", codeOf(error));
            throw new AppError("file_not_deleted");
          }
        }
        return { ok: true };
      },
    }),

    route({
      ...API.sendTestNote,
      handler: async (ctx) => {
        const source = await findSource(ctx.db, ctx.params.id);
        if (!isChat(source.kind)) throw new AppError("not_found");
        if (source.status === "disconnected") throw new AppError("not_connected");
        await takeTry(ctx.db, `test-note:${ctx.actor.id}`, 5);
        const sent = await ask(() => helpers.postNote(ctx, "This is a test note from Groundroot. Notes about failed syncs and missed backups arrive in this channel.", { only: source.id }));
        if (!sent) throw new AppError("not_connected");
        await audit(ctx, "connection.test_note", source.id).run();
        return { ok: true };
      },
    }),
  ];
}

export const connectionRoutes: Route[] = buildConnectionRoutes({ openConnector, startSync, startDelete, postNote, postChannelNotice, openWarehouse: (key) => bigquery(key), suggestNames: suggestNamesWith({ ask: askModel, fetcher: (url, init) => fetch(url, init) }) });
