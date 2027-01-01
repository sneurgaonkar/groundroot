// Asks Zoom, with a token for an app that the company made in its own account.
//
// The app and its token: https://developers.zoom.us/docs/internal-apps/s2s-oauth/
// Every address and its rights: https://developers.zoom.us/docs/api/meetings/
// Limits: https://developers.zoom.us/docs/api/rate-limits/
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { isZoomTranscript } from "../allowed.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy, type Answer } from "../send.ts";
import type { ConnectionSettings } from "../types.ts";
import { readZoomKey, type ZoomKey } from "./key.ts";

const API = "https://api.zoom.us/v2";
/** The only three rights we ask for. Each one reads. None of them shows a recording, or what Zoom's AI wrote about a meeting. */
export const ZOOM_RIGHTS = ["meeting:read:list_summaries:admin", "cloud_recording:read:meeting_transcript:admin", "meeting:read:list_past_participants:admin"] as const;
/** Zoom's own number for "this app lacks a right". */
const LACKS_RIGHT = 4711;
const MOST_LISTS = 20;
/** With more people than this it is a webinar. */
export const MOST_PEOPLE = 1_500;
const PER_LIST = 300;

const token = z.object({ access_token: z.string().min(1).max(8_000), scope: z.string().nullish() });
const refusal = z.object({ code: z.number() });
const more = { next_page_token: z.string().max(2_000).nullish() };
const summaries = z.object({ summaries: z.array(z.unknown()), ...more });
const participants = z.object({ participants: z.array(z.object({ name: z.string().nullish(), user_email: z.string().nullish(), internal_user: z.boolean().nullish() })), ...more });
const transcript = z.object({ can_download: z.boolean().nullish(), download_url: z.string().nullish(), download_restriction_reason: z.string().nullish() });
export type Participant = z.output<typeof participants>["participants"][number];

/** Why there are no words. `gone`: someone deleted them. `wait`: they may still come. */
export type NoWords = "gone" | "wait" | "none" | "refused" | "elsewhere";

export type ZoomApi = {
  /** How many requests have left so far, apart from the one for the token. */
  asked(): number;
  check(): Promise<void>;
  /** Every meeting that has a summary from this time. What the summary says isn't asked for. */
  meetings(from: string, to: string): Promise<unknown[]>;
  /** null when there were too many. */
  people(uuid: string): Promise<Participant[] | null>;
  words(uuid: string): Promise<{ text: string } | { none: NoWords }>;
};

async function getToken({ account, id, secret }: ZoomKey): Promise<string> {
  const { status, body, waitSeconds } = await send("zoom", "https://zoom.us/oauth/token", { method: "POST", login: { id, secret }, form: { grant_type: "account_credentials", account_id: account } });
  throwIfBusy(status, waitSeconds);
  // Zoom answers 400 for a wrong part of the key, and for an app that isn't activated.
  if (status === 400 || status === 401) throw new AppError("zoom_key_wrong");
  if (status !== 200) throw new AppError("tool_refused");
  const { access_token, scope } = expectShape(token, body);
  if (scope) {
    const has = scope.split(/[\s,]+/);
    if (!ZOOM_RIGHTS.every((right) => has.includes(right))) throw new AppError("zoom_rights");
  }
  return access_token;
}

/** Zoom can't answer for this one meeting: it is unknown there, too long ago, or has no transcript. That never stops the others. */
const notForThis = (answer: Answer): boolean => (answer.status === 400 || answer.status === 404) && codeIn(answer) !== LACKS_RIGHT;
const codeIn = ({ body }: Answer): number | null => refusal.safeParse(body).data?.code ?? null;
function refuse(answer: Answer): never {
  throwIfBusy(answer.status, answer.waitSeconds);
  if (codeIn(answer) === LACKS_RIGHT) throw new AppError("zoom_rights");
  if (answer.status === 401) throw new AppError("zoom_key_wrong");
  if (answer.status === 403) throw new AppError("tool_no_permission");
  throw new AppError("tool_refused");
}

/** An ID can hold a slash, and then Zoom wants it written in code twice. */
const inPath = (uuid: string) => (uuid.includes("/") ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid));
/** Zoom takes whole seconds. */
const toSeconds = (time: string) => `${new Date(time).toISOString().slice(0, 19)}Z`;

export function zoomApi({ key }: ConnectionSettings): ZoomApi {
  let current: Promise<string> | null = null;
  let asked = 0;
  const get = async (address: string, wholeText = false): Promise<Answer> => {
    for (let again = false; ; again = true) {
      const mine = (current ??= getToken(readZoomKey(key)));
      let value: string;
      try {
        value = await mine;
      } catch (error) {
        if (current === mine) current = null; // One that failed isn't kept.
        throw error;
      }
      asked++;
      const answer = await send("zoom", address, { method: "GET", key: value, ...(wholeText && { wholeText: true }) });
      if (answer.status !== 401 || again || codeIn(answer) === LACKS_RIGHT) return answer;
      // A token lasts an hour.
      if (current === mine) current = null;
    }
  };
  const list = async (query: Record<string, string>) => {
    const answer = await get(`${API}/meetings/meeting_summaries?${new URLSearchParams(query)}`);
    return answer.status === 200 ? expectShape(summaries, answer.body) : refuse(answer);
  };
  return {
    asked: () => asked,
    check: async () => void await list({ page_size: "1" }),
    meetings: async (from, to) => {
      const found: unknown[] = [];
      let next: string | null | undefined;
      for (let n = 0; n < MOST_LISTS; n++) {
        const page = await list({ from: toSeconds(from), to: toSeconds(to), page_size: String(PER_LIST), ...(next && { next_page_token: next }) });
        found.push(...page.summaries);
        next = page.next_page_token;
        if (!next) return found;
      }
      throw new AppError("zoom_too_many");
    },
    people: async (uuid) => {
      const found: Participant[] = [];
      let next: string | null | undefined;
      do {
        const answer = await get(`${API}/past_meetings/${inPath(uuid)}/participants?${new URLSearchParams({ page_size: String(PER_LIST), ...(next && { next_page_token: next }) })}`);
        if (notForThis(answer)) return found;
        if (answer.status !== 200) return refuse(answer);
        const page = expectShape(participants, answer.body);
        found.push(...page.participants);
        if (found.length > MOST_PEOPLE) return null;
        next = page.next_page_token;
      } while (next);
      return found;
    },
    words: async (uuid) => {
      const answer = await get(`${API}/meetings/${inPath(uuid)}/transcript`);
      if (notForThis(answer)) return { none: answer.status === 404 ? "wait" : "none" };
      if (answer.status === 403 && codeIn(answer) !== LACKS_RIGHT) return { none: "refused" };
      if (answer.status !== 200) return refuse(answer);
      const { can_download, download_url, download_restriction_reason: why } = expectShape(transcript, answer.body);
      if (why === "DELETED_OR_TRASHED") return { none: "gone" };
      if (why === "NOT_READY") return { none: "wait" };
      if (can_download === false || !download_url) return { none: "none" };
      if (!isZoomTranscript(download_url)) return { none: "elsewhere" };
      const file = await get(download_url, true);
      // Zoom may point to another place. Groundroot follows no tool anywhere, so this one is left out and listed.
      if (file.status >= 300 && file.status < 400) return { none: "elsewhere" };
      if (notForThis(file)) return { none: "wait" };
      if (file.status === 403) return { none: "refused" };
      if (file.status !== 200) return refuse(file);
      return { text: file.text };
    },
  };
}
