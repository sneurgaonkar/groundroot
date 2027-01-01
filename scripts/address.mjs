// Is a web address free? Cloudflare's tool takes over an address that is in use
// without asking when a script runs it, so this looks first. Someone's own docs
// or website must never be replaced because of a typo.
import dns from "node:dns/promises";

/** "groundroot.example.com". Without https://, a path or a star. Null if it isn't one. */
export function cleanHost(text) {
  const host = text.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/.test(host) ? host : null;
}

const NOTHING = ["ENOTFOUND", "ENODATA"];
const asks = async (question) => {
  try {
    return await question();
  } catch (error) {
    if (NOTHING.includes(error.code)) return [];
    throw error;
  }
};

/**
 * "ours", "taken", "free", or "unknown" when nobody could be asked. `isOurs`
 * looks at an answer from that address and says if this very app gave it.
 */
export async function addressState({ host, isOurs, fetch = globalThis.fetch, resolver = dns }) {
  let found;
  try {
    found = (await Promise.all([asks(() => resolver.resolve4(host)), asks(() => resolver.resolve6(host)), asks(() => resolver.resolveCname(host))])).flat();
  } catch {
    return "unknown";
  }
  if (found.length === 0) return "free";
  try {
    return (await isOurs((path) => fetch(`https://${host}${path}`, { redirect: "manual", signal: AbortSignal.timeout(10_000) }))) ? "ours" : "taken";
  } catch {
    return "taken"; // It points somewhere, and we can't tell where. Better to ask than to replace it.
  }
}

/** Only a domain that Cloudflare looks after can be connected. Null when nobody could be asked. */
export async function isOnCloudflare(host, resolver = dns) {
  const parts = host.split(".");
  try {
    for (let i = 0; i < parts.length - 1; i++) {
      const servers = await asks(() => resolver.resolveNs(parts.slice(i).join(".")));
      if (servers.length > 0) return servers.every((server) => server.toLowerCase().endsWith(".ns.cloudflare.com"));
    }
    return false;
  } catch {
    return null;
  }
}

/** The app answers this way at /healthz, also when it isn't healthy. */
export const isApp = async (get) => {
  const body = await (await get("/healthz")).json();
  return typeof body?.ok === "boolean" && typeof body.version === "string";
};
/** The docs website has this line in its headers file. */
export const isDocs = async (get) => (await get("/")).headers.get("x-groundroot-docs") !== null;
