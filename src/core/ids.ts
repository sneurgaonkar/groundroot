/** A random id: 122 random bits, letters and digits only. */
export const newId = (): string => crypto.randomUUID().replaceAll("-", "");

/** A random token for a private link: 256 bits. Store only its hash. */
export function newToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
