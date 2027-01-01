// Encryption for saved keys, and one-way fingerprints. Everything comes from
// the one ENCRYPTION_SECRET the installer typed, which never leaves the Worker.
import { AppError } from "./errors.ts";
import { base64Url } from "./ids.ts";

const text = new TextEncoder();
const MIN_SECRET_LENGTH = 32;
const rootKeys = new Map<string, Promise<CryptoKey>>();

/** Slow on purpose, so a weak password is harder to guess. Kept in memory once made. */
function rootKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new AppError("encryption_secret_missing");
  }
  let key = rootKeys.get(secret);
  if (!key) {
    key = (async () => {
      const password = await crypto.subtle.importKey("raw", text.encode(secret), "PBKDF2", false, ["deriveBits"]);
      const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt: text.encode("groundroot/root/v1"), iterations: 100_000 },
        password,
        256,
      );
      return crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey", "deriveBits"]);
    })();
    rootKeys.set(secret, key);
    key.catch(() => rootKeys.delete(secret));
  }
  return key;
}

const hkdf = (label: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: text.encode(`groundroot/${label}`) });

/** A separate secret for one purpose, so that one leaking doesn't expose the others. */
export async function deriveSecret(secret: string, purpose: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.deriveBits(hkdf(purpose), await rootKey(secret), 256)));
}

async function aesKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(hkdf("encrypt"), await rootKey(secret), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/**
 * AES-256-GCM. `context` says what the value belongs to, such as "source:abc".
 * A value moved to another row fails to open.
 */
export async function encryptBytes(secret: string, context: string, value: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(context) }, await aesKey(secret), value),
  );
  const out = new Uint8Array(1 + iv.length + sealed.length);
  out[0] = 1; // format version
  out.set(iv, 1);
  out.set(sealed, 1 + iv.length);
  return out;
}

export async function decryptBytes(secret: string, context: string, sealed: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const key = await aesKey(secret);
  try {
    if (sealed[0] !== 1) throw new Error("unknown format");
    return new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.slice(1, 13), additionalData: text.encode(context) }, key, sealed.slice(13)),
    );
  } catch {
    throw new AppError("decrypt_failed");
  }
}

export async function encryptText(secret: string, context: string, value: string): Promise<string> {
  const bytes = await encryptBytes(secret, context, text.encode(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function decryptText(secret: string, context: string, sealed: string): Promise<string> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(sealed), (char) => char.charCodeAt(0));
  } catch {
    throw new AppError("decrypt_failed");
  }
  return new TextDecoder().decode(await decryptBytes(secret, context, bytes));
}

/** A one-way fingerprint that can be compared but not turned back. */
export async function fingerprint(secret: string, purpose: string, value: string): Promise<string> {
  const key = await crypto.subtle.deriveKey(hkdf(`fingerprint/${purpose}`), await rootKey(secret), { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
  return base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(value))));
}

export const emailFingerprint = (secret: string, email: string) => fingerprint(secret, "email", email.trim().toLowerCase());

/** Compares without giving away, through timing, how much matched. */
export async function sameText(secret: string, a: string, b: string): Promise<boolean> {
  return (await fingerprint(secret, "compare", a)) === (await fingerprint(secret, "compare", b));
}
