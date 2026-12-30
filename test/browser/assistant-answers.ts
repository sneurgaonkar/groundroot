import type { Returns } from "../../src/core/contract.ts";

const key = (id: string, label: string, lastFour: string, more: object = {}) => ({ id, label, lastFour, createdAt: "2027-02-20T15:00:00.000Z", expiresAt: "2027-05-21T15:00:00.000Z", lastUsedAt: null, over: false, ...more });
export const ASSISTANT: Returns<"assistant"> = {
  on: true,
  keys: [key("k1", "Claude on my laptop", "x7Qa", { lastUsedAt: "2027-03-01T14:10:00.000Z" }), key("k2", "Cursor", "-9Bd", { expiresAt: "2027-02-27T15:00:00.000Z", over: true })],
  others: [{ ...key("k3", "Desktop", "mm41"), person: "Dev Kowalczyk" }],
};
export const NO_KEYS: Returns<"assistant"> = { on: true, keys: [], others: [] };
export const ASSISTANT_OFF: Returns<"assistant"> = { on: false, keys: [], others: [] };
export const MADE: Returns<"makeKey"> = { key: "grk_madeUp0madeUp1madeUp2madeUp3madeUp4madeUp5x", expiresAt: "2027-05-30T15:00:00.000Z" };
