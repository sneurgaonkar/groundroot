// The file route: the same five functions as any other connector, over the
// pages that an import left in R2.
import { AppError } from "../../core/errors.ts";
import type { OpenConnector } from "../index.ts";
import { openSettings } from "../settings.ts";
import { ACTIONS, TryAgain, type Action, type Connector, type Page, type Reads } from "../types.ts";
import { clear, find, load } from "./store.ts";

const POSITION = /^([0-9a-f]{32}):(\d{1,6})$/;
const NOTHING: Page<never> = { records: [], skipped: [], next: null };

export const openCsv: OpenConnector = async ({ env }, source) => {
  const { file } = await openSettings(env, source);

  /** A stored file that is gone is final. A store that doesn't answer is worth another try. */
  const stored = async <T>(read: Promise<T>): Promise<T> => {
    try {
      return await read;
    } catch (error) {
      throw error instanceof AppError ? error : new TryAgain("tool_unavailable");
    }
  };

  async function readPage(object: string, position: string | null, range?: { from: string; to: string }): Promise<Page<unknown>> {
    const at = position === null ? null : POSITION.exec(position);
    if (!file || (position !== null && !at)) throw new AppError("upload_gone");
    const fileId = at?.[1] ?? file.id;
    const page = Number(at?.[2] ?? 0);
    const ready = await stored(load(env, source.id, fileId, "ready"));
    // One file holds one kind of record, so there is nothing to read of the others.
    if (ready.object !== object) return NOTHING;
    const { records, skipped } = await stored(load(env, source.id, fileId, `page-${page}`));
    const inRange = range ? (records as { day: string }[]).filter(({ day }) => day >= range.from && day <= range.to) : records;
    return { records: inRange, skipped, next: page + 1 < ready.pages ? `${fileId}:${page + 1}` : null };
  }

  return {
    connect: async () => ({ next: "ready" }),
    async status() {
      if (!file) return { state: "waiting" };
      return (await stored(find(env, source.id, file.id, "ready"))) ? { state: "connected" } : { state: "broken", code: "upload_gone" };
    },
    async read<A extends Action>(action: A, params: Reads[A]["params"]): Promise<Reads[A]["gives"]> {
      if (!ACTIONS.includes(action)) throw new AppError("upload_action_refused");
      if (action === "choices") return [] as Reads[A]["gives"];
      if (action === "count") return null as Reads[A]["gives"]; // a file can't say how many records the tool has
      const { position } = params as Reads["companies.page"]["params"];
      return await readPage(action.replace(".page", ""), position, action === "days.page" ? (params as Reads["days.page"]["params"]) : undefined) as Reads[A]["gives"];
    },
    describeAccess: () => ({ reads: ["The columns you match in the files you upload. The other columns are deleted after the import."], wider: null, passesThrough: [] }),
    disconnect: () => clear(env, source.id),
  } satisfies Connector;
};
