// Write: what to write about next, and how a person writes. Part of ./write.ts.
import { z } from "zod";

const ok = z.object({ ok: z.literal(true) });
/** Which version someone saw, so that nobody overwrites what they haven't read. */
const mark = z.string().min(1).max(100);
export const TOPIC_STATES = ["idea", "planned", "writing", "done", "dropped"] as const;
export const topicFields = z.object({
  title: z.string().trim().min(1, "Say what it is about.").max(200, "Use 200 characters or fewer."),
  brief: z.string().trim().max(2_000, "Use 2,000 characters or fewer.").nullable(),
  status: z.enum(TOPIC_STATES), ownerId: z.string().max(64).nullable(),
  dueOn: z.iso.date("Choose a date.").nullable(),
});

export const MOST_STORIES = 20;
export const voiceFields = z.object({
  /** Who they are, in a line. */
  about: z.string().trim().max(300, "Use 300 characters or fewer."),
  how: z.string().trim().max(2_000, "Use 2,000 characters or fewer."),
  avoid: z.array(z.string().trim().min(1).max(60, "Use 60 characters or fewer for each.")).max(40, "Name 40 at most."),
  stories: z.array(z.object({
    title: z.string().trim().min(1, "Give the story a name.").max(100, "Use 100 characters or fewer."),
    text: z.string().trim().min(1, "Tell the story, or take it out.").max(1_500, "Use 1,500 characters or fewer."),
  })).max(MOST_STORIES, `Keep ${MOST_STORIES} stories at most.`),
});

export const studioApi = {
  /** `id` is made on the page and `mark` is null for a new one. */
  saveTopic: { method: "POST", path: "/api/write/topics/:id", access: ["owner", "editor"], body: topicFields.extend({ mark: mark.nullable() }), returns: ok },
  /** Takes an idea from the data into the list, or drops it for good. The words come from the data, not from the page. */
  decideIdea: { method: "POST", path: "/api/write/topics/:id/idea", access: ["owner", "editor"], body: z.object({ origin: z.enum(["search", "question"]), ref: z.string().min(1).max(500), to: z.enum(["idea", "dropped"]) }), returns: ok },
  deleteTopic: { method: "DELETE", path: "/api/write/topics/:id", access: ["owner", "editor"], returns: ok },
  /** Always the profile of whoever asks: no route takes someone else's. */
  saveVoice: { method: "POST", path: "/api/write/voice", access: ["owner", "editor", "reader"], body: voiceFields.extend({ approve: z.boolean(), mark: mark.nullable() }), returns: ok },
  deleteVoice: { method: "DELETE", path: "/api/write/voice", access: ["owner", "editor", "reader"], returns: ok },
} as const;

export const studioActions: Record<string, [done: string, tried: string]> = {
  "topic.add": ["Added a topic to write about", "add a topic to write about"],
  "topic.edit": ["Changed a topic", "change a topic"],
  "topic.drop": ["Dropped an idea for a topic", "drop an idea for a topic"],
  "topic.delete": ["Deleted a topic", "delete a topic"],
  "voice.save": ["Saved their voice profile", "save their voice profile"],
  "voice.approve": ["Approved their voice profile", "approve their voice profile"],
  "voice.delete": ["Deleted their voice profile", "delete their voice profile"],
};
