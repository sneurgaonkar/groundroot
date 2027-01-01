/** A random id: 122 random bits, letters and digits only. */
export const newId = (): string => crypto.randomUUID().replaceAll("-", "");

/** A random token for a private link: 256 bits. Store only its hash. */
export function newToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The same parts always give the same id, so work that is repeated finds what the first try saved. */
export async function idFrom(prefix: string, ...parts: readonly (string | number | null)[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts))));
  return prefix + [...bytes.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
