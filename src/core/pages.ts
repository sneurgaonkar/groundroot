// Serves the built screens. Files that exist never get here: Cloudflare sends
// them from near the visitor (see "assets" in wrangler.jsonc). Everything else
// does, so that a password never travels over plain http and a missing file is
// never kept.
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

/** Assistants look for the sign-in under /.well-known. Where there is nothing, the start page in its place would send them in circles. */
export const isApi = (request: Request): boolean => /^\/(api(\/|$)|healthz$|mcp$|\.well-known\/)/.test(new URL(request.url).pathname);

/** The headers of these answers come from src/web/public/_headers. */
export async function servePage(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const found = await env.ASSETS.fetch(request);
  if (found.status !== 404) return found;
  // A script that an update removed has to be missing, not a page that the browser keeps for a year.
  if (url.pathname.startsWith("/assets/")) return new Response("Not found. Reload the page.", { status: 404, headers: { ...API_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  // Every page of the app is the same file. The screens read the address and show the right one.
  const page = await env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method, headers: request.headers }));
  // That file has the headers of "/". Some addresses have more, such as the ones that search engines must leave out, or others, such as the page that an assistant opens.
  const headers = new Headers(page.headers);
  for (const name of ["x-robots-tag", "cross-origin-opener-policy"]) {
    const own = found.headers.get(name);
    if (own) headers.set(name, own);
  }
  return new Response(page.body, { status: page.status, headers });
}
