// The weekly review, its reasons and its private links. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { targetView } from "./targets.ts";

const instant = z.iso.datetime();
const day = z.iso.date();
const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });
const EDITORS = ["owner", "editor"] as const;
/** The number of changes the person had seen, so that nobody overwrites what they haven't read. */
const rev = z.number().int().min(0);

export const reviewText = z.array(z.object({ kind: z.enum(["text", "number", "change"]), text: z.string() }));
const splitRow = z.object({ label: z.string(), value: z.string(), usual: z.string().nullable(), difference: z.string().nullable() });
export const reviewFinding = z.object({
  id: z.string(), kind: z.enum(["move", "problem", "heard"]), title: z.string(), direction: z.enum(["up", "down", "flat"]),
  number: z.string().nullable(), usual: z.string().nullable(), before: z.string().nullable(), change: z.string().nullable(),
  text: reviewText, next: reviewText,
  /** Where it sits: a table for each way to split the number. The rows add up to the last one. */
  where: z.string().nullable(), splits: z.array(z.object({ by: z.enum(["channel", "campaign", "segment", "deal"]), rows: z.array(splitRow), total: splitRow })),
  reasons: z.array(z.object({
    id: z.string(), grade: z.enum(["shown", "said", "same_time"]), text: z.string(), verdict: z.enum(["right", "wrong"]).nullable(),
    quotes: z.array(z.object({ company: z.string(), text: z.string(), on: day.nullable() })),
    /** Quotes that this person may not see, or that were deleted since. */
    hidden: z.number(),
  })),
  /** Said when no logged change and no customer fits: "We don't know why yet." */
  unknown: z.string().nullable(),
});
/** A sentence as a person edits it. Each token, such as "{21}", stands for one number and can't be changed. */
const editable = z.object({ text: z.string(), tokens: z.array(z.object({ token: z.string(), id: z.string(), label: z.string() })) });
export const reviewView = z.object({
  id: z.string(), status: z.enum(["draft", "approved"]), version: z.number(), week: z.object({ from: day, to: day, label: z.string() }), sample: z.boolean(),
  madeAt: instant, approvedAt: instant.nullable(),
  notes: z.array(z.string()), summary: reviewText, targets: z.array(targetView), findings: z.array(reviewFinding),
  /** Only for owners and editors. */
  work: z.object({
    rev, written: z.enum(["ai", "template"]), writtenNote: z.string().nullable(), approvedBy: z.string().nullable(),
    summary: editable, findings: z.record(z.string(), z.object({ text: editable, next: editable })),
    slack: z.object({ state: z.enum(["waiting", "sending", "sent", "failed", "unsure"]), what: z.string(), canSend: z.boolean() }).nullable(),
    links: z.array(z.object({ id: z.string(), createdAt: instant, expiresAt: instant, showNames: z.boolean() })),
    /** A correction of this week is waiting, or for a draft: an approved version is still what others see. */
    other: z.object({ id: z.string(), status: z.enum(["draft", "approved"]) }).nullable(),
  }).nullable(),
});

/** What someone without an account sees behind a private link: one approved review and nothing else. */
export const sharedReview = z.object({
  workspaceName: z.string(), week: z.string(), approvedOn: day, expiresAt: instant, namesHidden: z.boolean(),
  notes: z.array(z.string()), summary: reviewText, targets: z.array(targetView), findings: z.array(reviewFinding.omit({ id: true })),
});

const edited = z.string().trim().min(1, "Write something here.").max(1_500, "Use 1,500 characters or fewer.");
const review = "/api/review/:id" as const;
export const reviewApi = {
  /** Starts it in the background. The page looks again until it is there. `replace` says that the draft that is there may go. */
  makeReview: { method: "POST", path: "/api/review/make", access: EDITORS, body: z.object({ week: day, replace: z.boolean() }), returns: ok },
  editReview: { method: "PATCH", path: review, access: EDITORS, body: z.object({ rev, /** null for the summary. */ finding: id.nullable(), text: edited, next: edited.nullable() }), returns: ok },
  removeFinding: { method: "POST", path: `${review}/findings/:finding/remove`, access: EDITORS, body: z.object({ rev }), returns: ok },
  judgeReason: { method: "POST", path: `${review}/reasons/:reason/judge`, access: EDITORS, body: z.object({ rev, verdict: z.enum(["right", "wrong"]).nullable() }), returns: ok },
  approveReview: { method: "POST", path: `${review}/approve`, access: EDITORS, body: z.object({ rev }), returns: z.object({ ok: z.literal(true), slack: z.enum(["off", "morning", "sent", "failed", "unsure"]) }) },
  /** An approved text stays as it is. A correction is a new version, which replaces it once it is approved. */
  correctReview: { method: "POST", path: `${review}/correct`, access: EDITORS, returns: z.object({ id: z.string() }) },
  sendReview: { method: "POST", path: `${review}/slack`, access: EDITORS, returns: z.object({ ok: z.literal(true), slack: z.enum(["off", "morning", "sent", "failed", "unsure"]) }) },
  reviewToSlack: { method: "POST", path: "/api/review/slack-switch", access: ["owner"], body: z.object({ on: z.boolean() }), returns: ok },
  shareReview: { method: "POST", path: `${review}/links`, access: EDITORS, body: z.object({ showNames: z.boolean() }), returns: z.object({ url: z.string(), expiresAt: instant }) },
  endReviewLink: { method: "DELETE", path: "/api/review/links/:id", access: EDITORS, returns: ok },
  // The token comes in the body, so it never stands in an address or a log.
  sharedReview: { method: "POST", path: "/api/shared-review", access: "public", body: z.object({ token: z.string().min(20).max(100) }), returns: sharedReview },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const reviewActions: Record<string, [done: string, tried: string]> = {
  "review.make": ["Made a weekly review", "make a weekly review"],
  "review.edit": ["Edited a weekly review", "edit a weekly review"],
  "review.remove_finding": ["Took a finding out of a weekly review", "take a finding out of a weekly review"],
  "review.judge": ["Marked a reason in a weekly review", "mark a reason in a weekly review"],
  "review.approve": ["Approved a weekly review", "approve a weekly review"],
  "review.correct": ["Started a correction of a weekly review", "start a correction of a weekly review"],
  "review.send": ["Sent a weekly review to the team's chat", "send a weekly review to the team's chat"],
  "review.slack_switch": ["Changed whether weekly reviews go to the team's chat", "change whether weekly reviews go to the team's chat"],
  "review.share": ["Made a private link to a weekly review", "make a private link to a weekly review"],
  "review.unshare": ["Ended a private link to a weekly review", "end a private link to a weekly review"],
};
