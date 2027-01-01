import { createContext, use } from "react";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure } from "../../web/api.ts";
import type { Body } from "./output.ts";

export type Draft = Returns<"draft">;
export type ClaimShown = Draft["claims"][number];
export type RecipeShown = Body["recipes"][number];
/** What every part of the page shares: the lists, and how to get the newest ones. */
export type Shared = { body: Body; setBody: (next: Body) => void; reread: () => Promise<void> };
export const WriteContext = createContext<Shared | null>(null);
export function useWrite(): Shared {
  const shared = use(WriteContext);
  if (!shared) throw new Error("useWrite needs the Write page above it");
  return shared;
}
/** A browser can refuse, and then the person has to know. */
export async function putOnClipboard(write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch {
    throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
  }
}
