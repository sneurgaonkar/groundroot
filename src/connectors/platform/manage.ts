// Sets up connections on the hosted platform. Plain web requests, no package:
// its package is far larger than the few calls we make.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy, type Answer } from "../send.ts";
import type { PluginId } from "./allowed.ts";

const HOST = "corsair.cloud";
const API = `https://api.${HOST}/v1/projects`;
const KEY = /^ck_cloud_([a-z0-9]+)\.\S{8,}$/;
/** Groundroot's own space on the platform, so it never touches what the owner set up there for something else. */
export const INSTANCE = "groundroot";

const instance = z.object({ writable: z.boolean(), url: z.string().nullable() });
const applied = z.object({ url: z.string() });
const access = z.object({ synced: z.boolean().optional() });
const session = z.object({ url: z.url({ protocol: /^https$/ }) });
const connections = z.object({ data: z.array(z.object({ integration: z.string(), tenant: z.string(), status: z.string() })) });

export const isKey = (key: string): boolean => KEY.test(key);

async function call(key: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const project = KEY.exec(key)?.[1];
  if (!project) throw new AppError("platform_key_form");
  const answer = await send(`${API}/${project}${path}`, { method, key, body });
  throwIfBusy(answer.status, answer.waitSeconds);
  if (answer.status === 401 || answer.status === 403) throw new AppError("platform_key_wrong");
  return answer;
}

async function change<T>(schema: z.ZodType<T>, key: string, method: string, path: string, body?: unknown): Promise<T> {
  const answer = await call(key, method, path, body);
  if (answer.status >= 300) throw new AppError("platform_refused");
  return expectShape(schema, answer.body);
}

/** The key goes along with every tool call, so it may only go to the platform. */
function toolAddress(url: string): string {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (parsed?.protocol !== "https:" || !parsed.hostname.endsWith(`.${HOST}`)) throw new AppError("tool_bad_answer");
  return url.replace(/\/+$/, "");
}

/** Checks a key by using it. Returns where tool calls go, or null if nothing is set up there yet. */
export async function checkKey(key: string): Promise<string | null> {
  const answer = await call(key, "GET", `/instances/${INSTANCE}`);
  if (answer.status === 404) {
    // Nothing set up yet, or a project that doesn't exist. This tells which.
    if ((await call(key, "GET", "/project")).status !== 200) throw new AppError("platform_key_wrong");
    return null;
  }
  if (answer.status !== 200) throw new AppError("tool_bad_answer");
  const { url } = expectShape(instance, answer.body);
  return url && toolAddress(url);
}

/** Turns a tool on for one connection. Every step can be repeated. Returns where tool calls go. */
export async function setUp(key: string, plugin: PluginId, tenant: string): Promise<string> {
  // "user_owned": the sign-in belongs to the person who makes it, not to the whole space.
  const space = await change(instance, key, "POST", "/instances", { instance_key: INSTANCE, credential_source: "user_owned" });
  await change(z.unknown(), key, "PUT", `/integrations/${INSTANCE}:${plugin}`, {});
  const { url } = await change(applied, key, "POST", `/instances/${INSTANCE}/apply`);
  // Posting to Slack is the only thing Groundroot ever writes.
  const posts = plugin === "slack";
  if (posts && !space.writable) await change(z.unknown(), key, "PATCH", `/instances/${INSTANCE}`, { writable: true });
  const line = await change(access, key, "PUT", `/access/${INSTANCE}:${tenant}`, { permission: posts ? "readwrite" : "readonly" });
  // The platform saved it but hasn't passed it on. Applying again does that.
  if (line.synced === false) await change(applied, key, "POST", `/instances/${INSTANCE}/apply`);
  return toolAddress(url);
}

/**
 * The page where the owner signs in to the tool. It works for about 10 minutes.
 * No Idempotency-Key: a second click makes a second link, and both work. With
 * one, a link that was already used could come back.
 */
export async function signInPage(key: string, plugin: PluginId, tenant: string, returnTo: string | undefined): Promise<string> {
  const body = { instance: INSTANCE, tenant, integrations: [plugin], ...(returnTo ? { delivery_url: returnTo } : {}) };
  return (await change(session, key, "POST", "/connect/sessions", body)).url;
}

export async function connectionState(key: string, plugin: PluginId, tenant: string): Promise<"connected" | "expired" | "none"> {
  const answer = await call(key, "GET", `/connections?instance=${INSTANCE}&tenant=${encodeURIComponent(tenant)}`);
  if (answer.status === 404) return "none";
  if (answer.status !== 200) throw new AppError("tool_bad_answer");
  const found = expectShape(connections, answer.body).data.find((row) => row.integration === plugin && row.tenant === tenant);
  if (!found) return "none";
  return found.status === "connected" ? "connected" : "expired";
}

/** The platform forgets the sign-in. Already gone counts as done. */
export async function removeConnection(key: string, plugin: PluginId, tenant: string): Promise<void> {
  const answer = await call(key, "DELETE", `/connections/${INSTANCE}:${plugin}:${encodeURIComponent(tenant)}`);
  if (answer.status !== 200 && answer.status !== 404) throw new AppError("platform_refused");
}
