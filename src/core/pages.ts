// Serves the built screens. The Worker sees every request first, so that a
// password never travels over plain http and a missing file is never cached.
import { API_HEADERS } from "./http.ts";
import { AppError, defineErrors } from "./errors.ts";
import { newId } from "./ids.ts";
import { log } from "./log.ts";

const ON_THIS_COMPUTER = new Set(["localhost", "127.0.0.1", "[::1]"]);

defineErrors({
  needs_https: { status: 403, what: "This address answers only over https, so nothing was done.", next: "Use https:// in the address. If you sent a password or a key, change it: it may have been read on the way." },
  old_tls: { status: 403, what: "Your browser or program uses an outdated kind of secure connection, so we refused it.", next: "Update it, then try again." },
});
const OLD_TLS = new Set(["TLSv1", "TLSv1.1"]);

/**
 * Null means the connection is safe enough to go on. Plain http is sent to
 * https for a page. A program that calls the API gets an error instead: with a
 * redirect it would keep working, and keep sending its secrets in the open.
 */
export function checkConnection(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.protocol === "http:" && !ON_THIS_COMPUTER.has(url.hostname)) {
    if (isApi(request)) return refuse("needs_https");
    url.protocol = "https:";
    return new Response(null, { status: 308, headers: { location: url.href, "cache-control": "no-store" } });
  }
  // A custom domain can still have these switched on in Cloudflare.
  return OLD_TLS.has(String(request.cf?.tlsVersion)) ? refuse("old_tls") : null;
}

function refuse(code: string): Response {
  const { status, what, next } = new AppError(code);
  const ref = newId().slice(0, 12);
  log("warn", code, { status, ref });
  return Response.json({ error: { code, what, next, ref } }, { status, headers: API_HEADERS });
}

/**
 * Assistants look for sign-in addresses under /.well-known. There are none, and
 * the start page in their place would send them in circles.
 */
export const isApi = (request: Request): boolean => /^\/(api(\/|$)|healthz$|mcp$|\.well-known\/)/.test(new URL(request.url).pathname);

/** The headers of these answers come from src/web/public/_headers. */
export async function servePage(request: Request, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  // An unknown address gets the app's start page. That is right for a page, but
  // a script that an update removed must be missing, not a page kept for a year.
  if (new URL(request.url).pathname.startsWith("/assets/") && response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("Not found. Reload the page.", { status: 404, headers: { ...API_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  }
  return response;
}
