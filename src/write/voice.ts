// How a person writes, and the stories they said may be told. Only they can
// change or approve it: every function that writes takes the signed-in person
// and no one else's ID. The row goes with their account.
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { allWords, amountsIn, sentencesIn, stemsOf, WHY, type Claim } from "../ai/claims.ts";
import { plain } from "../ai/verify.ts";
import { type studioApi, voiceFields } from "../core/api/studio.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, personExists } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { user, voiceProfiles } from "../db/schema.ts";

defineErrors({
  voice_changed: { status: 409, what: "You changed your profile in another window since you opened this one, so nothing was saved.", next: "Copy what you typed, reload the page and put in what is missing." },
  voice_empty: { status: 400, what: "There is nothing to approve yet.", next: "Say how you write, or add a story, then approve it." },
  voice_closed: { status: 409, what: "This person's voice profile isn't approved right now, so no draft can use it.", next: "Ask them to approve it under Write, Your voice. Or start the draft without a voice." },
});

const { about, how, avoid, stories } = voiceFields.shape;
const howShape = z.object({ about, how, avoid });
type Fields = z.output<typeof voiceFields>;
export type Voice = Fields & { id: string; name: string };
type By = { db: Db; actor: Pick<Actor, "id">; ipHash: string };

const read = (row: typeof voiceProfiles.$inferSelect): Fields | null => {
  const [head, told] = [howShape.safeParse(row.howJson), stories.safeParse(row.storiesJson)];
  return head.success && told.success ? { ...head.data, stories: told.data } : null;
};
const markOf = (row: { updatedAt: Date }) => String(row.updatedAt.getTime());

export async function ownVoice(db: Db, userId: string): Promise<(Fields & { approvedAt: string | null; mark: string }) | null> {
  const [row] = await db.select().from(voiceProfiles).where(eq(voiceProfiles.userId, userId)).limit(1);
  const fields = row && read(row);
  return row ? { about: "", how: "", avoid: [], stories: [], ...fields, approvedAt: row.approvedAt?.toISOString() ?? null, mark: markOf(row) } : null;
}

/** Who may be written for. Names only: what is in a profile shows nowhere but to its person. */
export const approvedVoices = (db: Db): Promise<{ id: string; name: string }[]> =>
  db.select({ id: user.id, name: user.name }).from(voiceProfiles).innerJoin(user, eq(user.id, voiceProfiles.userId)).where(isNotNull(voiceProfiles.approvedAt)).orderBy(user.name, user.id).limit(200);
export const otherVoices = async (db: Db, userId: string): Promise<string[]> =>
  (await db.select({ name: user.name }).from(voiceProfiles).innerJoin(user, eq(user.id, voiceProfiles.userId)).where(and(isNotNull(voiceProfiles.approvedAt), ne(user.id, userId))).orderBy(user.name).limit(200)).map((row) => row.name);

/** As it is approved today. Null once it isn't, or once the person is gone. */
export async function readVoice(db: Db, userId: string): Promise<Voice | null> {
  const [found] = await db.select({ row: voiceProfiles, name: user.name }).from(voiceProfiles).innerJoin(user, eq(user.id, voiceProfiles.userId)).where(and(eq(voiceProfiles.userId, userId), isNotNull(voiceProfiles.approvedAt))).limit(1);
  const fields = found && read(found.row);
  return fields ? { ...fields, id: userId, name: found.name } : null;
}
export const isOpenVoice = (userId: string) => sql`exists (select 1 from voice_profiles v where v.user_id = ${userId} and v.approved_at is not null)`;

type Saved = z.output<(typeof studioApi)["saveVoice"]["body"]>;
/** Saving without a yes takes the old yes back, because it was for other words. */
export async function saveVoice({ db, actor, ipHash }: By, { approve, mark, ...fields }: Saved): Promise<void> {
  if (approve && !fields.about && !fields.how && fields.stories.length === 0) throw new AppError("voice_empty");
  const [now] = await db.select().from(voiceProfiles).where(eq(voiceProfiles.userId, actor.id)).limit(1);
  const known = now && read(now);
  // The same request again.
  if (known && JSON.stringify(voiceFields.parse(known)) === JSON.stringify(voiceFields.parse(fields)) && (now.approvedAt !== null) === approve) return;
  if (mark !== (now ? markOf(now) : null)) throw new AppError("voice_changed");
  const at = new Date(Math.max(Date.now(), (now?.updatedAt.getTime() ?? 0) + 1));
  const values = { howJson: { about: fields.about, how: fields.how, avoid: fields.avoid }, storiesJson: fields.stories, approvedAt: approve ? at : null, updatedAt: at };
  const same = now ? sql`exists (select 1 from voice_profiles v where v.user_id = ${actor.id} and v.updated_at = ${now.updatedAt.getTime()})` : sql`not exists (select 1 from voice_profiles v where v.user_id = ${actor.id})`;
  await changeIf(db, { no_access: personExists(db, actor.id), voice_changed: same }, [
    now ? db.update(voiceProfiles).set(values).where(eq(voiceProfiles.userId, actor.id)) : db.insert(voiceProfiles).values({ id: newId(), userId: actor.id, ...values }),
    auditInsert(db, { actorId: actor.id, action: approve ? "voice.approve" : "voice.save", targetKind: "voice", targetId: actor.id, result: "ok", ipHash }),
  ]);
}

/** Deleting twice changes nothing more and leaves one line in the activity log. */
export async function deleteVoice({ db, actor, ipHash }: By): Promise<void> {
  const [there] = await db.select({ id: voiceProfiles.id }).from(voiceProfiles).where(eq(voiceProfiles.userId, actor.id)).limit(1);
  if (!there) return;
  await db.batch([
    db.delete(voiceProfiles).where(eq(voiceProfiles.userId, actor.id)),
    auditInsert(db, { actorId: actor.id, action: "voice.delete", targetKind: "voice", targetId: actor.id, result: "ok", ipHash }),
  ]);
}

// --- Is a story theirs? ---

const DID = "(?!wanted|hoped|wished|needed)[a-z]+ed|was|were|had|did|saw|met|went|told|said|heard|spent|got|made|took|ran|built|wrote|left|lost|found|knew|began|started|came|felt|sat|stood|bought|sold|paid|kept|gave|learned|taught|quit|grew|led|fell|broke|chose|drove|slept|woke|called|asked";
const TELLS = new RegExp(`\\b(?:i|we)\\s+(?:(?:[a-z]+ly|just|once|never|still|also|both|even)\\s+)?(?:${DID})\\b|\\b(?:i|we)(?:'ve| have) (?:(?:[a-z]+ly|never|been|always|just)\\s+)?(?:[a-z]+(?:ed|en|ing)|spent|met|run|built|led|been|had|made|heard|sat|lost|found|taught)\\b|\\b(?:told|asked|called|emailed|wrote|showed|gave|taught|thanked) (?:me|us)\\b`);
const WHEN = /\b(?:years? ago|months? ago|weeks? ago|when i was|i remember|i'll never forget|i will never forget|last (?:week|month|year|spring|summer|fall|winter|monday|tuesday|wednesday|thursday|friday|night)|yesterday|the other day|one (?:day|morning|night|evening)|back in|my first|my last|early in my career|in my career)\b/;
const ME = /\b(?:i|i'm|i've|i'd|me|my|mine|myself|we|us|our)\b/;

/** Does the sentence say that something happened to whoever writes? */
export function tellsStory(sentence: string): boolean {
  const low = plain(sentence).replace(/[*_`]/g, " ").replace(/\s+/g, " ");
  return TELLS.test(low) || (WHEN.test(low) && ME.test(low));
}
type Story = { title: string; text: string };
/** The approved story that says it: at least half of what the sentence says, and every number in it. */
export function storyBehind(sentence: string, stories: readonly Story[]): Story | null {
  const words = [...stemsOf(sentence)], numbers = amountsIn(sentence);
  let best: { story: Story; shared: number } | null = null;
  for (const story of stories) {
    const whole = `${story.title} ${story.text}`, theirs = stemsOf(whole), counted = amountsIn(whole);
    const shared = words.filter((word) => theirs.has(word)).length;
    if (shared === 0 || shared * 2 < words.length || !numbers.every((one) => counted.some((other) => other.value === one.value && (other.unit === one.unit || one.unit === "")))) continue;
    if (!best || shared > best.shared) best = { story, shared };
  }
  return best?.story ?? null;
}

type Shown = Omit<Claim, "from"> & { sources: { label: string; link: string | null }[] };
/** What a person approved as their story also answers for a number or a name in it, and never for a claim about the product or customers. */
const SETTLES: readonly Claim["kind"][] = ["number", "name"];
export function withStories(text: string, claims: readonly Shown[], stories: readonly Story[], quotes: readonly string[]): Shown[] {
  const found = new Map(claims.map((claim) => [claim.start, claim]));
  for (const sentence of sentencesIn(text)) {
    if (sentence.heading) continue;
    // A customer may say "I".
    const own = quotes.reduce((left, words) => (words ? left.replaceAll(words, " ") : left), sentence.text).replace(/\[[^\]\n]*\]/g, " ");
    // With one word or none to compare, there is nothing to go by.
    if (!tellsStory(own) || (allWords(own).length < 4 && stemsOf(own).size < 2)) continue;
    const known = found.get(sentence.start), story = storyBehind(own, stories);
    const at = { start: sentence.start, end: sentence.start + sentence.text.length, text: sentence.text };
    if (!story) found.set(sentence.start, { ...at, kind: "story", why: WHY.story, sources: [] });
    else if (!known || known.why === null || SETTLES.includes(known.kind)) found.set(sentence.start, { ...at, kind: known?.kind ?? "story", why: null, sources: [...(known?.sources ?? []), { label: `Approved story: ${story.title}`, link: null }] });
  }
  return [...found.values()].sort((a, b) => a.start - b.start);
}
