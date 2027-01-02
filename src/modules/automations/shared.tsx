import { createContext, use } from "react";
import { chatNames } from "../../core/chat.ts";
import type { Names } from "../../automations/words.ts";
import { useSignedIn } from "../../web/session.tsx";
import type { Body } from "./output.ts";

/** `done` says what happened and reads the page again. It never throws. */
export type Page = { body: Body; done: (message: string) => Promise<void> };
export const PageContext = createContext<Page | null>(null);
export const usePage = (): Page => use(PageContext)!;

/** What the IDs in a rule are called, for the sentence. */
export function useNames(): Names {
  const { body: { lists, currency } } = usePage(), { workspace: { chat } } = useSignedIn();
  const called = (rows: readonly { id: string; name: string }[]) => (id: string) => rows.find((one) => one.id === id)?.name ?? "";
  return { currency, chat: chatNames(chat), stage: called(lists.stages), pipeline: called(lists.pipelines), owner: called(lists.owners), person: called(lists.people), tool: called(lists.tools) };
}
