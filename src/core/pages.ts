// Serves the built screens. The Worker sees every request first, so that a
// password never travels over plain http and a missing file is never cached.
const ON_THIS_COMPUTER = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Sends plain http to https. Null means the request is fine as it is. */
export function toHttps(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.protocol !== "http:" || ON_THIS_COMPUTER.has(url.hostname)) return null;
  url.protocol = "https:";
  return new Response(null, { status: 308, headers: { location: url.href, "cache-control": "no-store" } });
}

export const isApi = (request: Request): boolean => /^\/(api(\/|$)|healthz$)/.test(new URL(request.url).pathname);

/** The headers of these answers come from src/web/public/_headers. */
export async function servePage(request: Request, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  // An unknown address gets the app's start page. That is right for a page, but
  // a script that an update removed must be missing, not a page kept for a year.
  if (new URL(request.url).pathname.startsWith("/assets/") && response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("Not found. Reload the page.", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
  }
  return response;
}
