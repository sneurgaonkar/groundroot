/** Only an address inside this app, so a crafted link can't send people elsewhere. */
export function safeBack(back: string | null): string {
  if (!back || !URL.canParse(back, location.origin)) return "/";
  const url = new URL(back, location.origin);
  return url.origin === location.origin && !back.startsWith("/sign-in") && !back.startsWith("/two-step") ? url.pathname + url.search + url.hash : "/";
}
