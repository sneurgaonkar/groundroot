// The emails of a cold email campaign, and everything that has to hold before
// there is a file for the sending tool. Nothing here or beside it sends one.
import { and, eq, exists, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { aiState } from "../ai/index.ts";
import type { AskModel } from "../ai/index.ts";
import { mayEdit } from "../brain/person.ts";
import { COLD_EMAIL } from "../core/api/campaigns.ts";
import { emailSeries, PLACES_IN_EMAIL, type EmailSeries, type outreachApi } from "../core/api/outreach.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { campaigns, outputs, SAMPLE_PREFIX, user, type Json } from "../db/schema.ts";
import { checkRows, countRows, verdictOf, type Checked } from "../lists/check.ts";
import { campaignOf, readList } from "../lists/store.ts";
import { abInWords, abTest } from "../metrics/ab.ts";
import { readOutreach } from "../metrics/index.ts";
import { choicesIn } from "../modules/write/mail.ts";
import { writeDraft } from "../write/draft.ts";
import { checkText, readExtras, readMaterial, withoutTeamNotes, type MaterialContext } from "../write/material.ts";
import { blanksIn } from "../write/passes.ts";
import { findRecipe } from "../write/recipes.ts";
import { findSensitive } from "../write/sensitive.ts";

defineErrors({
  outreach_wrong_channel: { status: 409, what: "This campaign isn't a cold email.", next: "Edit the campaign, set its channel to Cold email, then try again." },
  outreach_changed: { status: 409, what: "Someone else changed these emails since you opened them, so yours weren't saved.", next: "Copy your text, reload the page, and put in what is still missing." },
  outreach_nothing_to_sign: { status: 409, what: "Nothing in these emails needs a sign-off now.", next: "Reload the page to see where they stand." },
  outreach_list_stop: { status: 409, what: "The check of this list says Stop, so there is no file with its people.", next: "Look at who was taken out. Then upload a better list, or the clean list you can download there." },
  outreach_words: { status: 409, what: "Something in the emails is missing, so there is no file yet.", next: "Look under \"Before you get the files\". It names each place. Fill it in, save, then try again." },
  outreach_claims: { status: 409, what: "An email says something that has no source, so there is no file yet.", next: "Change or take out each sentence under \"Before you get the files\". Or add what is true to the Brain, and it counts once it's approved." },
  outreach_topics: { status: 409, what: "An email touches a legal, tax, medical or money topic, and nobody has signed off these words.", next: "Read the sentences under \"Before you get the files\". If you take responsibility for them, sign off, then try again." },
});

export type OutreachContext = MaterialContext & { ipHash: string; ask?: AskModel; timeoutMs?: number };
type View = z.output<typeof outreachApi.outreach.returns>;
type Check = View["checks"][number];

const MODULE = "campaigns", KIND = "email_series", RECIPE = "cold-email";
/** A list grows old: people change jobs and say no elsewhere. Its file is gone long before, so this holds even if that time is ever made longer. */
const LIST_DAYS = 7, DAY = 86_400_000;
const PLACE = /\{\{([^}\n]*)\}\}/g;
const FOOTER = "{{postalAddress}}\n{{optOut}}";

const stored = z.object({ series: emailSeries, signed: z.string().nullable(), savedAt: z.iso.datetime(), savedBy: z.string() });
type Stored = z.output<typeof stored>;
/** One campaign has one series, so the row's ID says whose it is. */
const idOf = (campaignId: string) => `${campaignId}_series`;
const oneOf = (campaignId: string) => and(eq(outputs.id, idOf(campaignId)), eq(outputs.module, MODULE), eq(outputs.kind, KIND))!;

/** What the page starts with. The places at the end have to be in each email, so they are there from the start. */
const fresh = (who: string): EmailSeries => ({
  who, whyNow: "", nextStep: "", sender: "", address: "", other: null,
  emails: [0, 4, 7].map((wait) => ({ subject: "", text: `Hi {{firstName}},\n\n\n\n{{senderName}}\n\n${FOOTER}`, wait })),
});

type Found = { body: Stored; raw: string; signedOffBy: string | null; signedOffAt: Date | null };
export async function findSeries({ db }: Pick<OutreachContext, "db">, campaignId: string): Promise<Found | null> {
  const [row] = await db.select({ body: outputs.bodyJson, raw: sql<string>`${outputs.bodyJson}`, signedOffBy: outputs.signedOffBy, signedOffAt: outputs.signedOffAt }).from(outputs).where(oneOf(campaignId)).limit(1);
  return row ? { ...row, body: stored.parse(row.body) } : null;
}
const markOf = (env: Env, raw: string) => fingerprint(env.ENCRYPTION_SECRET, "outreach.series", raw);

type Mail = { where: string; subject: string; text: string };
export const mailsOf = ({ emails, other }: EmailSeries): Mail[] => emails.flatMap(({ subject, text }, i) => [
  { where: other && i === 0 ? "Email 1, version A" : `Email ${i + 1}`, subject, text }, ...(other && i === 0 ? [{ where: "Email 1, version B", ...other }] : []),
]);
const wordsOf = ({ subject, text }: Mail) => `${subject}\n\n${text}`;
const hashOf = (env: Env, series: EmailSeries) => fingerprint(env.ENCRYPTION_SECRET, "outreach.words", JSON.stringify([mailsOf(series), series.sender, series.address]));

const TITLES: Record<Check["id"], string> = { list: "A list that was just checked", words: "Every email is complete", claims: "Every claim has a source", topics: "Nobody is given legal, tax, medical or money advice by accident" };
const CODES: Record<Check["id"], string> = { list: "list_none", words: "outreach_words", claims: "outreach_claims", topics: "outreach_topics" };
const check = (id: Check["id"], ok: boolean, say: string, items: Check["items"] = []): Check => ({ id, title: TITLES[id], ok, say, items });

function missingIn(series: EmailSeries): Check["items"] {
  const items: Check["items"] = [];
  const miss = (where: string, text: string, why: string) => void items.push({ where, text, why });
  if (!series.sender) miss("Sent by", "No name", "Enter who the emails are from.");
  if (!series.address) miss("Postal address", "No address", "Enter your company's postal address. The law in the US and in many other places asks for it.");
  for (const mail of mailsOf(series)) {
    const { where, subject, text } = mail;
    if (!subject && where.startsWith("Email 1")) miss(where, "No subject", "Enter a subject. Only a later email may go without, and then it is sent as a reply to the first.");
    if (text.replace(PLACE, "").replace(/^hi\b/i, "").replace(/[\s,.!]/g, "") === "") { miss(where, "No text", "Write this email, or take it out of the series."); continue; }
    if (!text.includes("{{postalAddress}}")) miss(where, "No place for your address", "Put {{postalAddress}} at the end.");
    if (!text.includes("{{optOut}}")) miss(where, "No way to opt out", "Put {{optOut}} at the end. It becomes a sentence that says how.");
    for (const blank of new Set(blanksIn(wordsOf(mail)))) {
      const name = /^\{\{(.*)\}\}$/.exec(blank)?.[1];
      if (name === undefined) miss(where, blank, "Fill in this blank or take it out.");
      else if (!(PLACES_IN_EMAIL as readonly string[]).includes(name)) miss(where, blank, `The file has no such column. You can use ${PLACES_IN_EMAIL.map((one) => `{{${one}}}`).join(", ")}.`);
    }
    if (wordsOf(mail).replace(PLACE, "").match(/\{\{|\}\}/)) miss(where, "{{ or }}", "A place is written in two braces on each side, such as {{firstName}}.");
  }
  return items;
}

/** What is typed about the campaign can back a name or a date, and never a claim. */
const typedIn = ({ who, whyNow, nextStep, sender, address }: EmailSeries) => [who, whyNow, nextStep, sender, address].filter(Boolean).join("\n");
/** The way drafts write a place, so that both are checked the same. */
const AS_DRAFTED = { firstName: "[First name]", companyName: "[Company]", senderName: "[Your name]", postalAddress: "[Address]", optOut: "[Opt out]" } as const;
const drafted = (text: string) => text.replace(PLACE, (whole, name: string) => (AS_DRAFTED as Record<string, string>)[name] ?? whole);

async function wordChecks({ db, workspace, env }: OutreachContext, { body: { series, signed } }: Pick<Found, "body">): Promise<Check[]> {
  const mails = mailsOf(series), missing = missingIn(series);
  const parts = mails.map((mail) => drafted(wordsOf(mail)));
  const starts = parts.map((_, i) => parts.slice(0, i).reduce((sum, part) => sum + part.length + 2, 0));
  const at = (start: number) => mails[starts.findLastIndex((one) => one <= start)]!.where;
  const open = (await checkText(db, workspace, parts.join("\n\n"), { extras: [], typed: typedIn(series) })).flatMap(({ start, text, why }) => (why === null ? [] : [{ where: at(start), text, why }]));
  const topics = mails.flatMap((mail, i) => findSensitive(parts[i]!).map(({ area, text }) => ({ where: mail.where, text, why: `This may be about a ${area === "money" ? "money" : area} topic.` })));
  const isSigned = signed !== null && signed === await hashOf(env, series);
  return [
    check("words", missing.length === 0, missing.length === 0 ? "Each has its text, your postal address and a way to opt out." : "These places are still open.", missing),
    check("claims", open.length === 0, open.length === 0 ? "Nothing is claimed that the Brain can't back." : "These sentences have no source. Change them, or add what is true to the Brain.", open),
    check("topics", topics.length === 0 || isSigned, topics.length === 0 ? "No such topic is touched." : isSigned ? "Someone signed off these words. A change needs a new sign-off." : "Read these sentences. If they are right, sign them off.", topics),
  ];
}

export type Ready = { series: EmailSeries; rows: Checked[]; at: Record<string, number> };
/** Looks at the people again, so nobody is in the file who opted out, became a customer or was forgotten since. */
async function listCheck({ env, db, now }: OutreachContext, campaignId: string): Promise<{ check: Check; code: string | null; list: View["list"]; rows: Checked[]; at: Record<string, number> }> {
  const found = await readList(env, db, campaignId, now);
  const no = (code: string, say: string, list: View["list"] = null) => ({ check: check("list", false, say), code, list, rows: [], at: {} });
  if (!found) return no("list_none", "No list is checked for this campaign yet.");
  const { row, file } = found, checkedAt = row.createdAt.toISOString();
  if (!file || now.getTime() - row.createdAt.getTime() > LIST_DAYS * DAY) return no("list_gone", "The file of your list is deleted after one day. Upload it again, and it's checked again at the same time.");
  const { rows } = await checkRows({ env, db, sample: campaignId.startsWith(SAMPLE_PREFIX), now }, { columns: file.columns, at: file.at, rows: file.rows.filter((one) => one.cells.length > 0) });
  const counts = countRows({ rows, at: file.at }, []), list = { usable: counts.usable, checkedAt };
  // Whoever is gone for good counted for the verdict of the first check, so that one holds too.
  if (row.verdict === "stop" || verdictOf(counts).verdict === "stop") return no("outreach_list_stop", "The check of your list says Stop. Upload a better one.", list);
  return { check: check("list", true, `${counts.usable.toLocaleString("en-US")} ${counts.usable === 1 ? "person" : "people"} with a usable email. They're looked up again at each download.`), code: null, list, rows, at: file.at };
}

const coldOnly = async ({ db }: Pick<OutreachContext, "db">, campaignId: string) => {
  const campaign = await campaignOf(db, campaignId);
  if (campaign.channel !== COLD_EMAIL) throw new AppError("outreach_wrong_channel");
  return campaign;
};

/** Everything for the two files, or the first reason why there are none. */
export async function readyFiles(ctx: OutreachContext, campaignId: string): Promise<Ready & { name: string }> {
  const [campaign, found, people] = await Promise.all([coldOnly(ctx, campaignId), findSeries(ctx, campaignId), listCheck(ctx, campaignId)]);
  if (!found) throw new AppError("outreach_words");
  if (people.code) throw new AppError(people.code);
  const wrong = (await wordChecks(ctx, found)).find((one) => !one.ok);
  if (wrong) throw new AppError(CODES[wrong.id]);
  return { series: found.body.series, rows: people.rows, at: people.at, name: campaign.name };
}

const DIFFERENCE = 0.5;
async function resultsOf(ctx: OutreachContext, campaignId: string): Promise<View["results"]> {
  const found = await readOutreach(ctx, campaignId);
  if (!found) return null;
  const { versions, ...rest } = found;
  const [a, b] = versions ?? [];
  const words = a && b && a.delivered > 0 && b.delivered > 0 ? abInWords("reply", abTest({ did: a.replied, base: a.delivered }, { did: b.replied, base: b.delivered }, DIFFERENCE), DIFFERENCE) : null;
  return { ...rest, test: words && { ...words, versions: [{ name: "A", ...a! }, { name: "B", ...b! }] } };
}

export async function readSeries(ctx: OutreachContext, campaignId: string): Promise<View> {
  const { env, db, now } = ctx;
  const [campaign, found, people, ai, results] = await Promise.all([coldOnly(ctx, campaignId), findSeries(ctx, campaignId), listCheck(ctx, campaignId), aiState(env, db, now), resultsOf(ctx, campaignId)]);
  const [checks, names] = await Promise.all([
    found ? wordChecks(ctx, found) : [check("words", false, "Write the emails and save them.")],
    found ? db.select({ id: user.id, name: user.name }).from(user) : [],
  ]);
  const nameOf = (id: string | null) => names.find((one) => one.id === id)?.name ?? null;
  const topics = checks.find((one) => one.id === "topics");
  return {
    series: found?.body.series ?? fresh(campaign.audience ?? ""), saved: found && { mark: await markOf(env, found.raw), at: found.body.savedAt, by: nameOf(found.body.savedBy) },
    ai, list: people.list, checks: [people.check, ...checks],
    signedOff: topics?.ok && topics.items.length > 0 && found?.signedOffAt ? { by: nameOf(found.signedOffBy), at: found.signedOffAt.toISOString() } : null, results,
  };
}

export async function saveSeries(ctx: OutreachContext, campaignId: string, seen: string | null, series: EmailSeries): Promise<View> {
  const { env, db, actor, ipHash, now } = ctx;
  await coldOnly(ctx, campaignId);
  const old = await findSeries(ctx, campaignId);
  // The same request again.
  if (old && JSON.stringify(old.body.series) === JSON.stringify(series)) return readSeries(ctx, campaignId);
  if ((old && await markOf(env, old.raw)) !== seen) throw new AppError("outreach_changed");
  const body: Stored = { series, signed: old?.body.signed ?? null, savedAt: now.toISOString(), savedBy: actor.id };
  const there = db.select({ id: outputs.id }).from(outputs).where(and(oneOf(campaignId), old ? sql`${outputs.bodyJson} = ${old.raw}` : undefined));
  await changeIf(db, {
    no_access: mayEdit(db, { id: actor.id, ipHash }), not_found: exists(db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, campaignId))), outreach_changed: old ? exists(there) : notExists(there),
  }, [
    db.insert(outputs).values({ id: idOf(campaignId), module: MODULE, kind: KIND, subjectRef: campaignId, bodyJson: body as unknown as Json, sourcesJson: {}, status: "draft", createdBy: actor.id, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: outputs.id, set: { bodyJson: body as unknown as Json, updatedAt: now } }),
    auditInsert(db, { actorId: actor.id, action: "outreach.save", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash }),
  ]);
  return readSeries(ctx, campaignId);
}

export async function signOffSeries(ctx: OutreachContext, campaignId: string, mark: string): Promise<View> {
  const { env, db, actor, ipHash, now } = ctx;
  const found = await findSeries(ctx, campaignId);
  if (!found) throw new AppError("not_found");
  const topics = (await wordChecks(ctx, found)).find((one) => one.id === "topics")!;
  if (topics.items.length === 0) throw new AppError("outreach_nothing_to_sign");
  // The same request again, or a second person who was a moment later.
  if (topics.ok) return readSeries(ctx, campaignId);
  if (mark !== await markOf(env, found.raw)) throw new AppError("outreach_changed");
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), outreach_changed: exists(db.select({ id: outputs.id }).from(outputs).where(and(oneOf(campaignId), sql`${outputs.bodyJson} = ${found.raw}`))) }, [
    db.update(outputs).set({ bodyJson: { ...found.body, signed: await hashOf(env, found.body.series) } as unknown as Json, signedOffBy: actor.id, signedOffAt: now, updatedAt: now }).where(oneOf(campaignId)),
    auditInsert(db, { actorId: actor.id, action: "outreach.sign_off", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash }),
  ]);
  return readSeries(ctx, campaignId);
}

const LONGEST_BEFORE = 1_500;
/**
 * One email from the AI, with the recipe for cold emails as it is. What is
 * special about its place in the series goes along as part of the answers.
 */
export async function writeEmail(ctx: OutreachContext, campaignId: string, series: EmailSeries, step: number, version: "A" | "B"): Promise<{ subject: string; text: string }> {
  const { db } = ctx;
  await coldOnly(ctx, campaignId);
  if (step > series.emails.length || (version === "B" && step > 1)) throw new AppError("bad_input");
  const { recipe } = await findRecipe(db, RECIPE);
  const clean = async (text: string) => (await withoutTeamNotes(db, text)).text.trim();
  const before = series.emails.slice(0, version === "B" ? 1 : step - 1).map(({ subject, text }) => `${subject}\n${text.replace(PLACE, "").trim()}`.slice(0, LONGEST_BEFORE));
  const last = step === series.emails.length && step > 1;
  const why = [series.whyNow,
    version === "B" && `This is a second version of the same first email, to test which one works better. Start from another point than this one does: ${before[0]}`,
    step > 1 && `This is email ${step} of ${series.emails.length} to the same person, who hasn't answered. Write it as the Email part. Say one useful thing that the ones before don't say, don't repeat them, and don't ask whether they were seen. The ones before: ${before.join("\n---\n")}`,
    last && "It is the last one. Say so, say goodbye politely and leave the door open, without any pressure.",
  ].filter((one) => one !== false && one !== "").join("\n");
  const answers = [series.who, why, series.nextStep];
  const asked = await Promise.all(recipe.ask.map(async (question, i) => ({ question: question.name, answer: await clean(answers[i] ?? "") })));
  const { extras, quoted } = await readExtras(ctx, recipe, { campaign: campaignId, company: null, answer: null });
  const material = await readMaterial(db, recipe, asked.map(({ answer }) => answer).join("\n"), quoted);
  const { subjects, parts } = choicesIn((await writeDraft(ctx, { recipe, asked, company: null, material, extras })).text);
  const words = parts[0]?.text;
  if (!words) throw new AppError("ai_unreadable");
  const places = (text: string) => Object.entries(AS_DRAFTED).reduce((left, [name, blank]) => left.replaceAll(blank, `{{${name}}}`), text);
  const text = places(words);
  return { subject: places(subjects[0] ?? "").slice(0, 150), text: `${text.includes("{{senderName}}") ? text : `${text}\n\n{{senderName}}`}\n\n${FOOTER}` };
}
