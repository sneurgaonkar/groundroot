// What each page asks the server for when it opens. The page itself and whoever
// starts it early ask with the same words, so it is asked once.
import type { Role } from "../core/http.ts";
import { call, type Input, type Key } from "./api.ts";
import { nameOf, start } from "./kept.ts";
import type { Session } from "./session.tsx";

type Modules = Session["modules"];
type Question = { key: Key; input: object };
const ask = <K extends Key>(key: K, input: Omit<Input<K>, "signal" | "onEarly"> = {} as Input<K>): Question => ({ key, input });

/** The first module in the menu is the first page. */
export const firstModule = (modules: Modules, role: Role): string | undefined => modules.find((module) => module.enabled && module.roles.includes(role))?.name;
export const moduleQuestion = (name: string, sub: string | undefined, query: Record<string, string>) =>
  ({ key: sub === undefined ? "module" : "subPage", input: { params: { name, ...(sub !== undefined && { page: sub }) }, query } }) as const;

const FIXED: Record<string, Question[]> = {
  "/people": [ask("people")], "/assistant": [ask("assistant")], "/your-data": [ask("yourData")], "/activity": [ask("audit")],
  "/health": [ask("health")], "/runs": [ask("runs", { query: {} })],
};
/** None for a page that doesn't exist or that loads nothing. */
export function questionsOf({ pathname, search }: Pick<URL, "pathname" | "search">, first: string | undefined): Question[] {
  const query = Object.fromEntries(new URLSearchParams(search));
  // Typed words can go to the AI, to find what means the same. Nobody pays for a page that wasn't opened.
  if ("words" in query) return [];
  const [, name = first, sub] = /^\/m\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?$/.exec(pathname) ?? [];
  if (name && (pathname === "/" || pathname.startsWith("/m/"))) return [moduleQuestion(name, sub, query)];
  return FIXED[pathname] ?? [];
}
export function startQuestions(list: readonly Question[]): void {
  for (const { key, input } of list) start(key, nameOf(key, JSON.stringify(input)), () => (call as (key: Key, input: unknown) => Promise<unknown>)(key, input));
}
