// Six-digit codes from an authenticator app: RFC 6238 with the settings every
// app understands (SHA-1, 30 seconds, 6 digits). Better Auth checks the code
// too, but doesn't say which 30 seconds it belongs to. We need to know, because
// that is how a code is kept from working twice.
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

/** Base32 has no 0, 1, 8 or 9, so nothing in it looks like another letter. */
export function base32(bytes: Uint8Array): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((five) => LETTERS[parseInt(five.padEnd(5, "0"), 2)]).join("");
}

function fromBase32(text: string): Uint8Array<ArrayBuffer> {
  const bits = [...text].map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, "0")).join("");
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2));
}

/** 160 bits, as the standard recommends: 32 letters, short enough to type. */
export const newKey = (): string => base32(crypto.getRandomValues(new Uint8Array(20)));

export const stepAt = (time: number): number => Math.floor(time / STEP_MS);
export const startOf = (step: number): Date => new Date(step * STEP_MS);

export async function codeFor(key: string, step: number): Promise<string> {
  const hmac = await crypto.subtle.importKey("raw", fromBase32(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(step));
  const sum = new DataView(await crypto.subtle.sign("HMAC", hmac, counter));
  const number = sum.getUint32(sum.getUint8(19) & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

/** The 30 seconds a code belongs to, or null if it is wrong. A clock may be off by half a minute either way. */
export async function stepOf(key: string, code: string, now = Date.now()): Promise<number | null> {
  let found: number | null = null;
  for (const step of [-1, 0, 1].map((off) => stepAt(now) + off)) if ((await codeFor(key, step)) === code) found = step;
  return found;
}

/** What the QR code holds. Opening it on a phone adds the account to the app. */
export const linkFor = (key: string, email: string): string => `otpauth://totp/Groundroot:${encodeURIComponent(email)}?secret=${key}&issuer=Groundroot`;
