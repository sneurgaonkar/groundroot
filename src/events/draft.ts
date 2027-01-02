// An email for one group after an event, made with the recipes for follow-ups
// as they are. Code makes sure that it never thanks someone for coming who
// didn't come.
import type { z } from "zod";
import type { eventsApi, EVENT_GROUPS } from "../core/api/events.ts";
import { formatDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { eventDay, readEventPeople } from "../metrics/index.ts";
import { createDraft, type DraftContext } from "../write/drafts.ts";
import type { Written } from "../write/draft.ts";
import { eventOnly, groupOf } from "./store.ts";

defineErrors({
  event_group_empty: { status: 409, what: "No list says that anyone is in this group, so there is nobody to write to.", next: "Load the list of who came first. Then we know who did, and who didn't." },
  event_draft_wrong: { status: 409, what: "The AI wrote as if these people had been there, and your lists don't say so. We threw the draft away.", next: "Try again, or start without AI." },
});

type Group = (typeof EVENT_GROUPS)[number];
const RECIPES: Record<Group, { recipe: string; part: RegExp; subjects: RegExp; to: string }> = {
  talked: { recipe: "trade-show-follow-up", part: /real talk/i, subjects: /talk/i, to: "People who came and talked to us" },
  came: { recipe: "webinar-follow-up", part: /who came/i, subjects: /\bcame\b|attend/i, to: "People who came" },
  missed: { recipe: "webinar-follow-up", part: /missed/i, subjects: /miss|didn.t|not come/i, to: "People who signed up and didn't come" },
};
const CAME = /\b(?:thanks?|thank you|thankful|grateful|appreciate)\b[^.!?\n]{0,60}\b(?:com(?:e|ing)|came|join(?:ed|ing)|attend(?:ed|ing|ance)?|visit(?:ed|ing)?|stopp?(?:ed|ing) by|dropp?(?:ed|ing) by|being there|being (?:here|with us)|watch(?:ed|ing)|tak(?:ing|en) part|participat\w+|showing up|your time)\b|\b(?:great|good|nice|lovely|glad|pleasure|happy|fun|wonderful) (?:to|that we) (?:see|saw|meet|met|have|had|host|hosted|talk|talked|chat|chatted|speak|spoke|welcome|welcomed)\b|\b(?:great|good|nice|lovely) (?:seeing|meeting|having|talking|chatting|speaking)\b|\bsince you (?:came|joined|attended|were)\b|\b(?:you|you've|you have) (?:came|come to|joined us|attended|visited|stopped by|were there|were with us|saw us|heard us|asked us|told us)\b|\b(?:when|as|what) we (?:met|talked|spoke|discussed|chatted)\b|\bour (?:talk|chat|conversation|discussion)\b/i;
const TALKED = /\b(?:great|good|nice|lovely|glad|pleasure) (?:to (?:meet|talk|chat|speak)|(?:meeting|talking|chatting|speaking))\b|\b(?:when|as|what) we (?:met|talked|spoke|discussed|chatted)\b|\bour (?:talk|chat|conversation|discussion)\b|\byou (?:told|asked) (?:us|me)\b/i;
/** Does it say more about these people than the lists do? */
export const saysTooMuch = (group: Group, text: string): boolean => (group === "missed" ? CAME.test(text) : group === "came" && TALKED.test(text));

/** Only the email for this group, with its own subject lines. */
export function partFor(group: Group, { title, text }: Written): Written {
  const { part, subjects } = RECIPES[group];
  const sections = text.split(/^(?=## )/m).map((section) => section.trim()).filter(Boolean);
  const email = sections.find((section) => part.test(section.split("\n")[0]!)), heads = sections.find((section) => /^## subject/i.test(section));
  if (!email) throw new AppError("ai_unreadable");
  const lines = heads?.split("\n").filter((line) => /^\s*(?:-|\d+\.) /.test(line)) ?? [];
  // A subject that says it is for another group goes. What it says about its own group is a note for the writer and no part of it.
  const other = group === "missed" ? RECIPES.came.subjects : RECIPES.missed.subjects;
  const mine = lines.filter((line) => subjects.test(line) || !other.test(line)).filter((line) => !saysTooMuch(group, line));
  return { title, text: [...(mine.length > 0 ? [`## Subject lines\n\n${mine.join("\n")}`] : []), email].join("\n\n") };
}

type Ask = z.output<typeof eventsApi.draftForGroup.body>;
export async function draftForGroup(ctx: DraftContext, campaignId: string, { id, group, how, about, next }: Ask): Promise<{ id: string }> {
  const campaign = await eventOnly(ctx.db, campaignId);
  const { rows } = await readEventPeople(ctx, campaignId);
  // Until a list says who came, nobody is known to have missed it.
  if (!rows.some((one) => one.came) || !rows.some((one) => groupOf(one) === group)) throw new AppError("event_group_empty");
  const { recipe, to } = RECIPES[group], day = eventDay(campaign), when = `${campaign.name}${day ? `, ${formatDay(day)}` : ""}`;
  const answers = group === "talked" ? [`${when}. ${to}.`, about, next] : [about, next, ""];
  const draft = await createDraft(ctx, { id, recipe, how, answers, campaign: campaignId, company: null, answer: null, voice: null, topic: null }, (written) => {
    const { text } = partFor(group, written);
    if (saysTooMuch(group, text)) throw new AppError("event_draft_wrong");
    return { title: `${to}: ${campaign.name}`.slice(0, 120), text };
  });
  return { id: draft.id };
}
