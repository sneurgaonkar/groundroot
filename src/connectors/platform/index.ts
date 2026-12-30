// The hosted connection platform. The owner signs in to a tool on its page, it
// keeps that sign-in, and Groundroot asks it for data with one key.
import type { BatchItem } from "drizzle-orm/batch";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import type { z } from "zod";
import type { platformView as platformShape } from "../../core/contract.ts";
import { AppError } from "../../core/errors.ts";
import { sources } from "../../db/schema.ts";
import type { ConnectorContext } from "../index.ts";
import { kindOf, openSettings, PLATFORM_KIND, PLATFORM_ROUTE } from "../settings.ts";
import { stateOf } from "../status.ts";
import type { Connector, ConnectionSettings, ToolKind } from "../types.ts";
import type { PluginId } from "./allowed.ts";
import type { Line } from "./call.ts";
import { hasKey, needKey, readKey, writeKey } from "./key.ts";
import { checkKey, connectionState, isKey, removeConnection, setUp, signInPage } from "./manage.ts";

export const PLATFORM_NAME = "Corsair";
const PLUGINS: Partial<Record<ToolKind, PluginId>> = { hubspot: "hubspot", google_analytics: "googleanalytics", search_console: "googlesearchconsole", slack: "slack" };

export async function platformView(context: ConnectorContext): Promise<z.output<typeof platformShape>> {
  return {
    name: PLATFORM_NAME, saved: await hasKey(context), link: "https://hub.corsair.dev/console",
    why: `${PLATFORM_NAME} handles the sign-in to HubSpot, Google and Slack, so you don't have to set up an app with each of them. It keeps those sign-ins, and the data Groundroot reads passes through it.`,
    steps: [
      `Open ${PLATFORM_NAME}'s dashboard with the link below and create an account. It has a free plan.`,
      "Create a project. Any name works.",
      "Open the project, then Project, then Keys.",
      "Copy the key. It starts with ck_cloud_.",
      "Paste it here and save. Treat it like a password.",
    ],
  };
}

/** Uses the key once before saving it, so a wrong one is never stored. */
export async function savePlatformKey(context: ConnectorContext, typed: string, alongside: BatchItem<"sqlite">[] = []): Promise<void> {
  const key = typed.trim();
  if (!isKey(key)) throw new AppError("platform_key_form");
  await writeKey(context, { key, url: await checkKey(key) }, alongside);
}

/** Ends every sign-in kept there, then forgets the key. */
export async function disconnectPlatform(context: ConnectorContext, alongside: BatchItem<"sqlite">[] = []): Promise<void> {
  const saved = await readKey(context);
  if (saved) {
    const rows = await context.db.select().from(sources).where(and(eq(sources.route, PLATFORM_ROUTE), ne(sources.kind, PLATFORM_KIND), isNotNull(sources.secretEncrypted)));
    try {
      for (const row of rows) {
        const plugin = PLUGINS[kindOf(row)];
        const { tenant } = await openSettings(context.env, row);
        if (plugin && tenant) await removeConnection(saved.key, plugin, tenant);
      }
    } catch (error) {
      // A key that stopped working can't end anything, and that is no reason to keep it.
      if (!(error instanceof AppError && error.code === "platform_key_wrong")) throw error;
    }
  }
  await writeKey(context, null, alongside);
}

export type PlatformLine = Pick<Connector, "connect" | "status" | "disconnect"> & { open(): Promise<Line> };

/** connect, status and disconnect are the same for every tool on the platform. */
export function platformLine(context: ConnectorContext, kind: ToolKind, { tenant }: ConnectionSettings): PlatformLine {
  const plugin = PLUGINS[kind];
  if (!plugin) throw new AppError("not_found");
  return {
    async open() {
      const { key, url } = await needKey(context);
      if (!url || !tenant) throw new AppError("tool_not_set_up");
      return { key, url, plugin, tenant };
    },
    async connect() {
      if (!tenant) throw new AppError("tool_not_set_up");
      const saved = await needKey(context);
      const url = await setUp(saved.key, plugin, tenant);
      if (url !== saved.url) await writeKey(context, { ...saved, url });
      return { next: "sign_in", url: await signInPage(saved.key, plugin, tenant, context.returnTo) };
    },
    status: () => stateOf(async () => {
      if (!tenant) return { state: "waiting" };
      const state = await connectionState((await needKey(context)).key, plugin, tenant);
      if (state === "none") return { state: "waiting" };
      return state === "connected" ? { state } : { state: "broken", code: "tool_signed_out" };
    }),
    async disconnect() {
      const saved = await readKey(context);
      // Without a key or a tenant there is nothing there that we could end.
      if (saved && tenant) await removeConnection(saved.key, plugin, tenant);
    },
  };
}
