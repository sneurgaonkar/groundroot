// The one place where a screen doesn't go through api.ts: it knocks at the
// address for assistants as an assistant without a key does, and looks whether
// the answer is the one that lets it go on to the sign-in.
import { MCP_PATH } from "../core/api/assistant.ts";
import { ApiFailure } from "./api.ts";

export const address = (): string => location.origin + MCP_PATH;
const FACTS = `/.well-known/oauth-protected-resource${MCP_PATH}`;
const ASK_MS = 10_000;

const STOPPED = () => new ApiFailure("door_stopped", "Something in front of Groundroot stopped the question before it got here.", "Most often that is Cloudflare's protection against bots. The guide says what to allow, under “When something doesn't work”.");
const ELSEWHERE = () => new ApiFailure("door_elsewhere", "Groundroot names another address for itself than the one you are on, so assistants would refuse it.", "Open Groundroot at its own address, without anything in between, and test again.");
const WRONG = () => new ApiFailure("door_wrong", "The address answered, but not in a way that an assistant understands.", "Reload this page, because Groundroot may have just been updated. If it stays like this, tell whoever runs Groundroot for you.");

async function ask(path: string, init: RequestInit = {}): Promise<{ response: Response; body: unknown }> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(ASK_MS) });
  } catch {
    throw new ApiFailure("offline", "The address didn't answer.", "Check your internet connection, then try again.");
  }
  const body: unknown = await response.json().catch(() => null);
  // Ours are always JSON. A page here is a check for people, which no program passes.
  if (response.headers.has("cf-mitigated") || (body === null && [403, 429, 503].includes(response.status))) throw STOPPED();
  return { response, body };
}

/** Passes, or throws an ApiFailure that says what is wrong. It gives no key, so it reads nothing and counts as nobody's use. */
export async function knock(): Promise<void> {
  const facts = await ask(FACTS);
  if (facts.response.status !== 200 || typeof facts.body !== "object" || facts.body === null) throw WRONG();
  if ((facts.body as { resource?: unknown }).resource !== address()) throw ELSEWHERE();
  const { response } = await ask(MCP_PATH, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  if (response.status !== 401 || !response.headers.get("www-authenticate")?.includes(location.origin + FACTS)) throw WRONG();
}
