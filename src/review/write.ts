// The AI writes around the numbers, and never decides what is in the review.
// It gets no customer's words, no company and no deal: only our own labels,
// the numbers, logged changes and what kind of reason there is.
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AiContext, AskModel } from "../ai/index.ts";
import { fill, idsIn, sentencesOf, verify, type Grade, type Problem } from "../ai/verify.ts";
import { namesIn } from "../ask/answer.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { MODULE, packetOf, UNKNOWN, weekLabel } from "./body.ts";
import type { Loaded } from "./store.ts";

export type Written = { summary: string; findings: { id: string; text: string; next: string }[] };

/** What a next step may start with. The verifier takes any other capitalized word for a name. */
const VERBS = "Agree Ask Call Check Choose Clear Compare Confirm Decide Find Fix Follow Get Go Keep Log Look Make Move Note Open Pick Plan Prepare Put Read Restart Review Send Set Share Talk Test Try Turn Update Use Wait Watch Write".split(" ");

const RULES = `
How to write, always:
- The material has "findings". Each has "facts" with an ID and a value, and maybe "changes" with an ID. Write an ID in double braces where its value belongs: "New leads came in at {{f1}}, {{f2}} below the usual {{f3}}."
- Never write a number, date, amount, share or multiple yourself, in digits or in words. Not even "two", "half", "single" or "one". Only placeholders.
- A placeholder is replaced by its exact value, with its unit. Put a space on each side and add nothing to it: no "$", "%", "about", "minus" or "times".
- Use a fact only for what its label says. A sentence that names a channel, a campaign or a segment needs a fact whose label has that very name: "LinkedIn was {{f6}} below its usual level." "moved" says which way a number went: never say the opposite.
- For the week itself say "this week". For a fact whose label says "the week before", say "the week before". Use no other word for a time, and never "last week".
- Never say or hint why something happened: no "because", "caused", "led to", "driven by", "due to", "thanks to" or "impact". Don't link a number to an event.
- Write "came from" only if a finding's "reasons" say where it came from, and "customers mentioned" only if they say what customers mentioned.
- Name only what is in the material. Don't put capitals on ordinary words. No lists, links, symbols, formatting or quotation marks.

What to write:
- "summary": one or two short sentences with the most important of all findings, for someone who reads nothing else. Every sentence has at least one placeholder and three at most. Leave out channels, campaigns and segments here.
- "findings": one entry for each finding, with the same "id" and in the same order.
  - "text": one to three short sentences: how far the number is from usual, and where that sits if "reasons" say so. Every sentence has at least one placeholder of that same finding and three at most, and none repeats another. Give the distance from usual once, as an amount or in percent, not both. If several "reasons" say where it sits, choose the most useful. Leave out logged changes and "we don't know why": the page shows those by itself, right below.
  - "next": one sentence that says what to decide or check next. "suggested_next" is a good one: copy it, or keep its meaning in better words. No new facts. Start with one of these words: ${VERBS.join(", ")}.
Answer as {"summary": "...", "findings": [{"id": "n1", "text": "...", "next": "..."}]}.`;

/** The owner's edited copy wins. The rules that keep a review honest aren't part of it. */
async function recipe(db: Db): Promise<string> {
  const [row] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, MODULE)).limit(1);
  return row?.recipe ?? modules.find((module) => module.manifest.name === MODULE)!.recipe;
}

/** A data problem, and a name that only one customer brings up, have one right wording each. Those stay as they are. */
const hasOneWording = ({ body, reasons }: Loaded["findings"][number]) => body.kind === "problem" || (body.kind === "heard" && reasons.length === 0);
const forAi = (draft: Loaded) => draft.findings.filter((finding) => !hasOneWording(finding));
export const needsWriting = (draft: Loaded): boolean => forAi(draft).length > 0;

const startsRight = (next: string): string => sentencesOf(next).map((sentence) => (VERBS.includes(/^\w+/.exec(sentence)?.[0] ?? "") ? sentence[0]!.toLowerCase() + sentence.slice(1) : sentence)).join(" ");

export async function writeReview(ctx: AiContext, ask: AskModel, draft: Loaded): Promise<Written> {
  const { body } = draft;
  const packet = packetOf(body);
  const items = forAi(draft).map((finding, i) => ({ ...finding, key: `n${i + 1}`, grades: finding.reasons.map((reason): Grade => reason.grade) }));
  const ours = draft.findings.filter(hasOneWording);
  const factsOf = (ids: readonly string[]) => Object.fromEntries(ids.filter((id) => id.startsWith("f")).map((id) => { const fact = packet.facts[id]!; return [id, { label: fact.label, value: fact.shown, ...(fact.direction && { moved: fact.direction }) }]; }));
  const material = {
    week: weekLabel(body.week),
    findings: items.map(({ key, body: finding, reasons }) => ({
      id: key, about: finding.title, facts: factsOf(finding.ids),
      changes: Object.fromEntries(finding.ids.filter((id) => id.startsWith("c")).map((id) => [id, { logged: packet.changes[id]!.title, on: packet.changes[id]!.on }])),
      reasons: [...reasons.map(({ grade, text }) => (grade === "same_time" ? "A change was logged at the same time. It may be related." : text)), ...(finding.where ? [finding.where] : []), ...(finding.kind === "move" && !reasons.some((reason) => reason.grade !== "shown") ? [UNKNOWN] : [])],
      suggested_next: fill(finding.next, packet).map((piece) => (piece.kind === "text" ? piece.text : `{{${piece.id}}}`)).join(""),
    })),
    /** So that the summary can name them. Their own text is already written. */
    already_written: ours.map(({ body: finding }) => ({ text: finding.text, facts: factsOf(finding.ids) })),
  };
  const schema = z.object({
    summary: z.string().max(500),
    findings: z.array(z.object({ id: z.string().max(8), text: z.string().max(700), next: z.string().max(300) })).max(items.length),
  }).superRefine(async (written, check) => {
    const no = (path: (string | number)[], message: string) => check.addIssue({ code: "custom", path, message });
    const knownNames = await namesIn(ctx.db, [written.summary, ...written.findings.flatMap((one) => [one.text, one.next])].join("\n"));
    const hint = ({ code, why }: Problem) => (code === "wrong_fact" ? `${why} A sentence that names a channel, a campaign or a segment needs the fact with that name in its label. Leave the name out if you don't use that fact.` : why);
    const all = [...new Set(items.flatMap((item) => item.grades))];
    for (const problem of verify(written.summary, packet, { grades: all, knownNames, everySentenceCites: true })) no(["summary"], hint(problem));
    if (written.findings.map((one) => one.id).join() !== items.map((item) => item.key).join()) return no(["findings"], `Write exactly these, in this order: ${items.map((item) => item.key).join(", ")}.`);
    written.findings.forEach(({ text, next }, i) => {
      const { grades, body: finding } = items[i]!;
      const strange = [text, next].flatMap(idsIn).filter((one) => !finding.ids.includes(one));
      if (strange.length > 0) no(["findings", i], `${strange.map((one) => `{{${one}}}`).join(" and ")} belongs to another finding.`);
      for (const problem of verify(text, packet, { grades, knownNames, everySentenceCites: true })) no(["findings", i, "text"], hint(problem));
      for (const problem of verify(startsRight(next), packet, { grades, knownNames })) no(["findings", i, "next"], hint(problem));
    });
  });
  const written = await ask(ctx, { job: "review.write", module: MODULE, instruction: `${await recipe(ctx.db)}\n${RULES}`, material, schema });
  return { summary: written.summary, findings: written.findings.map(({ text, next }, i) => ({ id: items[i]!.id, text, next })) };
}
