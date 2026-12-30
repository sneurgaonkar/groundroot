// Asks a tool something through the platform, and turns every kind of refusal
// into one of our own errors.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { TryAgain } from "../types.ts";
import { checkAllowed, type PluginId, type Purpose } from "./allowed.ts";
import { connectionState } from "./manage.ts";

/** One signed-in tool on the platform. */
export type Line = { key: string; url: string; plugin: PluginId; tenant: string };

const success = z.object({ data: z.unknown() });
const refusal = z.object({ error: z.string().optional(), code: z.string().optional(), providerStatus: z.number().optional(), body: z.unknown().optional() });

export async function callTool(line: Line, operation: string, args: Record<string, unknown>, purpose: Purpose = "read"): Promise<unknown> {
  checkAllowed(line.plugin, operation, args, purpose);
  const answer = await send(`${line.url}/${encodeURIComponent(line.tenant)}/${line.plugin}/call/${operation}`, {
    method: "POST", key: line.key, body: { args },
    // A second lock: with this, the platform itself refuses anything that writes.
    headers: purpose === "read" ? { "x-corsair-mode": "readonly" } : {},
  });
  if (answer.status === 200) return expectShape(success, answer.body).data;

  const parsed = refusal.safeParse(answer.body);
  const problem = parsed.success ? parsed.data : undefined;
  const code = problem?.error ?? problem?.code;
  if (code === "provider_error") throwForTool(problem?.providerStatus ?? 502, problem?.body, answer.waitSeconds);
  if (code === "not_connected") throw new AppError("tool_signed_out");
  if (answer.status === 401) throw new AppError("platform_key_wrong");
  if (answer.status === 403) throw new AppError("platform_blocks_reading");
  if (answer.status === 404) throw new AppError("tool_not_set_up");
  // For HubSpot and Slack the platform hides why a call failed. An ended
  // sign-in is the one reason that waiting never fixes, so we ask about it.
  if (code === "internal_error" && (await connectionState(line.key, line.plugin, line.tenant)) !== "connected") throw new AppError("tool_signed_out");
  throwIfBusy(answer.status, answer.waitSeconds);
  throw new AppError("tool_refused");
}

/** `status` is what the tool itself answered. */
function throwForTool(status: number, body: unknown, wait: number | null): never {
  const text = JSON.stringify(body ?? "").toLowerCase();
  // Google counts tokens by the hour and by the day, and only the text tells which one ran out.
  if (status === 429 && /per ?day|daily/.test(text)) throw new AppError("tool_daily_limit");
  // Search Console says 403 for "too many requests" too.
  if (status === 403 && /quotaexceeded|ratelimitexceeded/.test(text)) throw new TryAgain("tool_slow_down", wait);
  throwIfBusy(status, wait);
  if (status === 401) throw new AppError("tool_signed_out");
  if (status === 403) throw new AppError("tool_no_permission");
  if (status === 404) throw new AppError("tool_choice_gone");
  throw new AppError("tool_refused");
}
