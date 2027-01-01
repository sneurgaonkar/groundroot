// Setting up the Brain from a website, help docs and files. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { SECTION_IDS } from "../../brain/sections.ts";

const EDITORS = ["owner", "editor"] as const;
const instant = z.iso.datetime();
const address = z.string().trim().max(500, "Use 500 characters or fewer.").transform((text) => text || null).nullable();
const fileId = z.string().regex(/^[0-9a-z-]{10,64}$/);
export const PARTS = ["website", "docs", "files", "web"] as const;

/** One place that was read, or is waiting for its turn. */
const part = z.object({
  part: z.enum(PARTS),
  /** The address, or the names of the files. */
  about: z.string(),
  state: z.enum(["waiting", "reading", "done", "skipped"]),
  read: z.number(), total: z.number(),
  /** What couldn't be read and why, in whole sentences. */
  notes: z.array(z.string()),
});
export const learnRun = z.object({
  id: z.string(), state: z.enum(["running", "done", "failed"]), startedAt: instant, finishedAt: instant.nullable(),
  parts: z.array(part),
  /** Drafts it has added so far, for each part of the Brain. */
  found: z.array(z.object({ section: z.enum(SECTION_IDS), drafts: z.number() })),
  /** Suggestions that didn't pass our checks, and aren't shown. */
  dropped: z.number(),
  problem: z.object({ what: z.string(), next: z.string() }).nullable(),
});

export const learnApi = {
  /** How it stands. `website` is the company's own, if Groundroot knows it. */
  learn: { method: "GET", path: "/api/brain/learn", access: EDITORS, returns: z.object({ ai: z.enum(["on", "off", "limit"]), website: z.string().nullable(), run: learnRun.nullable() }) },
  /** One file as it is, with its name in the address. Only its text is kept, locked, and only until it was read. */
  uploadToLearn: {
    method: "POST", path: "/api/brain/learn/files", access: EDITORS, query: z.object({ name: z.string().trim().min(1).max(200) }),
    returns: z.object({ id: fileId, name: z.string(), texts: z.number(), /** True when only the first part fits. */ cut: z.boolean() }),
  },
  startLearning: {
    method: "POST", path: "/api/brain/learn", access: EDITORS,
    body: z.object({
      website: address, docs: address, files: z.array(fileId).max(20, "Choose 20 files or fewer."),
      /** What is found in the files stays inside the team. */
      teamOnly: z.boolean(),
      /** Also look for the company and its competitors on other websites. */
      web: z.boolean(),
    }).refine((body) => body.website || body.docs || body.files.length > 0, { path: ["website"], message: "Enter your website, or add help docs or a file." }),
    returns: z.object({ ok: z.literal(true) }),
  },
  /** Approves what a person has in front of them, all of it or nothing. Each names the version it replaces. */
  approveFacts: {
    method: "POST", path: "/api/brain/approve", access: EDITORS,
    body: z.object({ facts: z.array(z.object({ id: z.string().min(1).max(64), replaces: z.string().min(1).max(64).nullable() })).min(1).max(100) }), returns: z.object({ approved: z.number() }),
  },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const learnActions: Record<string, [done: string, tried: string]> = {
  "brain.learn": ["Had the Brain set up from a website, help docs or files", "have the Brain set up from a website, help docs or files"],
  "brain.learn_file": ["Added a file for the Brain to read", "add a file for the Brain to read"],
};
