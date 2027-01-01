// The Runs page and the morning message. Part of the agreement in ../contract.ts.
import { z } from "zod";

const when = z.iso.datetime();
const run = z.object({
  id: z.string(), kind: z.enum(["sync", "page", "morning", "automation"]),
  title: z.string(), /** What this kind of work does. */ does: z.string(),
  /** What this one read or left out, as counts. */ counts: z.string().nullable(),
  state: z.enum(["running", "ok", "partial", "failed", "waits"]), startedAt: when, finishedAt: when.nullable(),
  /** In our own words, never the tool's. */ problem: z.string().nullable(),
});
const nightly = z.object({ id: z.string(), title: z.string(), does: z.string(), lastOkAt: when.nullable(), failures: z.number(), problem: z.object({ what: z.string(), next: z.string() }).nullable() });

export const opsApi = {
  /** Newest first. `nightly` comes with the first page only. */
  runs: { method: "GET", path: "/api/runs", access: ["owner"], query: z.object({ before: z.string().max(200).optional(), only: z.enum(["problems"]).optional() }), returns: z.object({ runs: z.array(run), before: z.string().nullable(), nightly: z.array(nightly), /** When scheduled work last ran, if that is too long ago. */ late: z.object({ since: when.nullable() }).nullable() }) },
  morningNote: { method: "POST", path: "/api/morning-note", access: ["owner"], body: z.object({ on: z.boolean() }), returns: z.object({ ok: z.literal(true) }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const opsActions: Record<string, [done: string, tried: string]> = {
  "morning.switch": ["Changed whether the team's chat gets a morning message", "change whether the team's chat gets a morning message"],
};
