// Calls that no quote should come from. Code decides it from who spoke and how
// much, before anything is sent to the AI, and the page lists them with the reason.
import type { LeftOut } from "./topics.ts";

/** Fewer words than this, both sides together, is a hello or a voicemail. */
const SHORT = 20;
/** Someone alone, waiting: "I'll give them two more minutes." */
const WAITING = 80;
const UNKNOWN = /^unknown(?: speaker)?$/i;

export function whyLeftOut(lines: readonly { speakerRef: string; isCustomer: boolean | number; text: string }[], minutes: number | null): LeftOut | null {
  if (lines.length === 0) return null;
  const words = lines.reduce((sum, { text }) => sum + (text.match(/\S+/g)?.length ?? 0), 0);
  const speakers = new Set(lines.map(({ speakerRef }) => speakerRef));
  const oneSpeaker = speakers.size === 1 || [...speakers].every((ref) => UNKNOWN.test(ref));
  if (!lines.some(({ isCustomer }) => isCustomer)) return oneSpeaker ? (words < WAITING ? "no_show" : "one_speaker") : "internal";
  if (words < SHORT && (minutes === null || minutes < 2)) return "too_short";
  // Everything under one name may hold our own side's words, so none of it counts as the customer's.
  return oneSpeaker ? "one_speaker" : null;
}
