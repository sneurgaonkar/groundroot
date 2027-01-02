// The only way a screen talks to the Worker. Addresses, inputs and answers come
// from src/core/contract.ts, and every way of failing becomes one ApiFailure.
import type { z } from "zod";
import { entryApi, errorBody, IN_PARTS } from "../core/api/entry.ts";
import type { Api, Returns } from "../core/contract.ts";
import { forget } from "./kept.ts";

export class ApiFailure extends Error {
  constructor(readonly code: string, readonly what: string, readonly next: string, readonly ref?: string, readonly fields: Record<string, string> = {}) {
    super(code);
    this.name = "ApiFailure";
  }
}

export const checkFields = (fields: Record<string, string>) =>
  new ApiFailure("bad_input", "Some of what you entered can't be used.", "Check the marked fields and try again.", undefined, fields);

const offline = () => new ApiFailure("offline", "We couldn't reach Groundroot.", "Check your internet connection, then try again.");
const slow = () => new ApiFailure("slow", "Groundroot is taking too long to answer.", "Wait a minute, then try again.");
const unreadable = (status: number) => new ApiFailure(`unreadable_${status}`, "Groundroot sent an answer this page can't read.", "Reload the page. It may have just been updated.");

const READ_TIMEOUT_MS = 30_000;

export type Key = keyof Api;
type EarlyOf<K extends Key> = Api[K] extends { early: infer E extends z.ZodType } ? { /** Gets a first part of the answer, if there is one. */ onEarly?: (early: z.output<E>) => void } : { onEarly?: undefined };
type BodyOf<K extends Key> = Api[K] extends { body: infer B extends z.ZodType } ? { body: z.input<B> } : { body?: undefined };
type QueryOf<K extends Key> = Api[K] extends { query: infer Q extends z.ZodType } ? { query?: z.input<Q> } : { query?: undefined };
export type Input<K extends Key> = BodyOf<K> & QueryOf<K> & EarlyOf<K> & {
  params?: Record<string, string>;
  /** A file sent as it is, in place of a JSON body. */
  file?: File;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

type Listener = () => void;
let onSignedOut: Listener = () => {};
/** Called whenever any answer says that the person is signed out, or just became an owner and must set up two-step sign-in. */
export const listenForSignedOut = (listener: Listener): void => { onSignedOut = listener; };

let rest: Promise<Api> | undefined;
/** Everything that only someone who is signed in can ask for. It is large, so the sign-in page does without it. */
export const loadRest = (): Promise<Api> => (rest ??= import("../core/contract.ts").then(({ API }) => API, () => {
  rest = undefined; // the next try starts over
  throw navigator.onLine ? unreadable(0) : offline();
}));
const definitionOf = async <K extends Key>(key: K): Promise<Api[K]> => (key in entryApi ? (entryApi as Pick<Api, keyof typeof entryApi> as Api)[key] : (await loadRest())[key]);

/** The server won't show this person that page any more, or there is nobody signed in. */
export const TAKEN_AWAY: ReadonlySet<string> = new Set(["signed_out", "two_step_needed", "no_access", "not_found", "module_off"]);

export async function call<K extends Key>(key: K, ...[input]: Api[K] extends { body: z.ZodType } ? [Input<K>] : [Input<K>?]): Promise<Returns<K>> {
  const definition = await definitionOf(key);
  if (definition.method === "GET") return send(definition, input);
  // What is on its way while something is saved may be from just before it. And
  // a change that failed here, such as by a lost connection, can still have been made.
  forget();
  try {
    return await send(definition, input);
  } finally {
    forget();
  }
}

async function send<K extends Key>(definition: Api[K], input: Input<K> | undefined): Promise<Returns<K>> {
  const { method, path, returns } = definition;
  const { params = {}, body, query, file, signal, headers = {} } = (input ?? {}) as { [P in keyof Input<Key>]: Input<Key>[P] } & { body?: unknown; query?: Record<string, string | undefined> };
  const onEarly = input?.onEarly as ((early: unknown) => void) | undefined;

  let address: string = path;
  for (const [name, value] of Object.entries(params)) address = address.replace(`:${name}`, encodeURIComponent(value));
  const search = new URLSearchParams(Object.entries(query ?? {}).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString();
  if (search) address += `?${search}`;

  const init: RequestInit = { method, headers: { ...headers }, credentials: "same-origin", cache: "no-store" };
  if (body !== undefined) {
    init.body = JSON.stringify(checked(definition, body));
    init.headers = { ...headers, "content-type": "application/json" };
  } else if (file) {
    init.body = file;
    init.headers = { ...headers, "content-type": "application/octet-stream" };
  }
  if (onEarly) init.headers = { ...init.headers, accept: `${IN_PARTS}, application/json` };
  // Only reads give up by themselves: a change may still be running on the server.
  const timeout = method === "GET" && returns !== "file" ? AbortSignal.timeout(READ_TIMEOUT_MS) : undefined;
  const signals = [signal, timeout].filter((item) => item !== undefined);
  if (signals.length > 0) init.signal = AbortSignal.any(signals);

  let response: Response;
  let answer: unknown;
  let failed = false;
  try {
    response = await fetch(address, init);
    if (response.ok && returns === "file") return response as Returns<K>;
    if (response.headers.get("content-type")?.startsWith(IN_PARTS)) {
      for await (const part of linesOf(response)) {
        if ("early" in part && onEarly && "early" in definition) {
          const early = definition.early.safeParse(part.early);
          if (early.success) onEarly(early.data); // only a preview, so an odd one is left out
        } else {
          failed = "error" in part;
          answer = failed ? part : part.done;
        }
      }
      if (answer === undefined) throw offline(); // it broke off
    } else answer = await response.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout?.aborted) throw slow();
    if (error instanceof ApiFailure) throw error;
    if (error instanceof SyntaxError) throw unreadable(response!.status);
    throw offline();
  }

  if (!response.ok || failed) {
    const parsed = errorBody.safeParse(answer);
    if (!parsed.success) throw unreadable(response.status);
    const { code, what, next, ref, fields } = parsed.data.error;
    if (code === "signed_out" || code === "two_step_needed" || code === "no_access") forget();
    if (code === "signed_out" || code === "two_step_needed") onSignedOut();
    throw new ApiFailure(code, what, next, ref, fields);
  }
  if (returns === "file") return response as Returns<K>;
  const parsed = returns.safeParse(answer);
  if (!parsed.success) throw unreadable(response.status);
  return parsed.data as Returns<K>;
}

/** One JSON object per line, as they come in. */
async function* linesOf(response: Response): AsyncGenerator<Record<string, unknown>> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return; // Every line ends with a break, so what is left is half a line.
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) yield JSON.parse(line) as Record<string, unknown>;
  }
}

/** Runs the server's own rules first, so a typing mistake is marked at once. */
function checked(definition: Api[Key], body: unknown): unknown {
  if (!("body" in definition)) return body;
  const result = definition.body.safeParse(body);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
  throw checkFields(fields);
}

/** Gives the browser a text to keep as a file. */
export function saveText(name: string, text: string): void {
  save(new Blob([text], { type: "text/plain" }), name);
}
function save(file: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // The browser needs the address until it has started saving.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Fetches a file and hands it to the browser, so a refusal shows as an error and not as a broken download. */
export async function download(key: "exportAudit" | "downloadBackup" | "exportBrain" | "downloadExport" | "exportLinks" | "exportDraft" | "cleanList" | "takenOutList" | "outreachPeople" | "outreachEmails", fallbackName: string, params: Record<string, string> = {}): Promise<void> {
  const response = await call(key, { params });
  let file: Blob;
  try {
    file = await response.blob();
  } catch {
    throw offline();
  }
  save(file, response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? fallbackName);
}
