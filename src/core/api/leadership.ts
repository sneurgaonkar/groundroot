// The monthly summary for leaders and the board. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { targetView } from "./targets.ts";

const instant = z.iso.datetime();
const day = z.iso.date();
const ok = z.object({ ok: z.literal(true) });
const OWNER = ["owner"] as const;
const rev = z.number().int().min(0);

/** The outline. It is the same every month, so that two months can be read side by side. */
export const summarySection = z.enum(["stands", "moved", "working", "next", "needed"]);
/** `to` is the page that a number came from. null behind a private link. */
const piece = z.object({ kind: z.enum(["text", "number"]), text: z.string(), to: z.string().nullable() });
const sections = z.array(z.object({ id: summarySection, title: z.string(), /** One entry for each line. Empty while nobody has written it. */ lines: z.array(z.array(piece)) }));
const numbers = z.array(z.object({ report: z.string(), title: z.string(), value: z.string(), before: z.string().nullable(), say: z.string(), to: z.string().nullable() }));
const frozen = { month: z.string(), period: z.object({ from: day, to: day }), notes: z.array(z.string()), sections, numbers, targets: z.array(targetView) };

export const summaryView = z.object({
  id: z.string(), status: z.enum(["draft", "approved"]), version: z.number(), rev, sample: z.boolean(), ...frozen,
  /** When the numbers were taken. They never change after that. */
  frozenAt: instant, approvedAt: instant.nullable(), approvedBy: z.string().nullable(), writtenNote: z.string().nullable(),
  /** The sections as a person edits them. Each token stands for one number and can't be changed. */
  edit: z.object({ texts: z.record(summarySection, z.string()), tokens: z.array(z.object({ token: z.string(), id: z.string(), label: z.string() })) }),
  links: z.array(z.object({ id: z.string(), createdAt: instant, expiresAt: instant, showNames: z.boolean() })),
  other: z.object({ id: z.string(), status: z.enum(["draft", "approved"]) }).nullable(),
});
/** What someone without an account sees behind a private link: one approved summary and nothing else. */
export const sharedSummary = z.object({ workspaceName: z.string(), ...frozen, frozenOn: day, approvedOn: day, expiresAt: instant, namesHidden: z.boolean(), sample: z.boolean() });

const summary = "/api/leadership/:id" as const;
export const leadershipApi = {
  /** This month's, in the background. `replace` says that the draft that is there may go. */
  makeSummary: { method: "POST", path: "/api/leadership/make", access: OWNER, body: z.object({ replace: z.boolean() }), returns: ok },
  editSummary: { method: "PATCH", path: summary, access: OWNER, body: z.object({ rev, section: summarySection, text: z.string().trim().min(1, "Write something here.").max(2_000, "Use 2,000 characters or fewer.") }), returns: ok },
  approveSummary: { method: "POST", path: `${summary}/approve`, access: OWNER, body: z.object({ rev }), returns: ok },
  correctSummary: { method: "POST", path: `${summary}/correct`, access: OWNER, returns: z.object({ id: z.string() }) },
  shareSummary: { method: "POST", path: `${summary}/links`, access: OWNER, body: z.object({ showNames: z.boolean() }), returns: z.object({ url: z.string(), expiresAt: instant }) },
  endSummaryLink: { method: "DELETE", path: "/api/leadership/links/:id", access: OWNER, returns: ok },
  // The token comes in the body, so it never stands in an address or a log.
  sharedSummary: { method: "POST", path: "/api/shared-summary", access: "public", body: z.object({ token: z.string().min(20).max(100) }), returns: sharedSummary },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const leadershipActions: Record<string, [done: string, tried: string]> = {
  "summary.make": ["Made a leadership summary", "make a leadership summary"],
  "summary.edit": ["Edited a leadership summary", "edit a leadership summary"],
  "summary.approve": ["Approved a leadership summary", "approve a leadership summary"],
  "summary.correct": ["Started a correction of a leadership summary", "start a correction of a leadership summary"],
  "summary.share": ["Made a private link to a leadership summary", "make a private link to a leadership summary"],
  "summary.unshare": ["Ended a private link to a leadership summary", "end a private link to a leadership summary"],
};
