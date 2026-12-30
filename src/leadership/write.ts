// The AI may put the first three parts into better words. It gets our own
// lines and the numbers in them, no company, no person and no deal. What comes
// next was agreed on by people, and what's needed is theirs to say, so it
// writes neither. It never sees or makes a forecast.
import { z } from "zod";
import type { AiContext, AskModel } from "../ai/index.ts";
import { idsIn, verify } from "../ai/verify.ts";
import { MODULE, packetOf, SECTIONS, type SummaryBody } from "./body.ts";

const WRITES = ["stands", "moved", "working"] as const;
type Writes = (typeof WRITES)[number];
export type Written = Partial<Record<Writes, string>>;
/** The summary says what is, and nobody here can know what will be. */
export const FORECAST = /\b(?:will|won't|we'll|going to|expect(?:s|ed|ing)?|forecasts?|predict(?:s|ed)?|projected|likely|unlikely|on track|on course|outlook|should (?:reach|grow|rise|fall|hit|land|close))\b/i;

const RULES = `
How to write, always:
- The material has "parts". Each has our own "lines" and the "facts" in them, with an ID and a value. Say the same as the lines, in better words and a better order.
- Write an ID in double braces where its value belongs: "Won revenue came in at {{f1}}, against {{f2}} before." Never write a number, date, amount or share yourself, in digits or in words.
- A placeholder is replaced by its exact value, with its unit. Put a space on each side and add nothing to it.
- Use a fact only for what its label says, and only in its own part. "moved" says which way a number went from its usual level: never say the opposite. For "same", don't say that it went up or down.
- Name no time but "before", for a fact whose label ends in "before".
- Never say or hint why something happened. Never say what will happen, what is expected or what is likely.
- Name only what is in the material. No lists, links, symbols, formatting or quotation marks.

What to write: for each part, one to four short sentences. Each has at least one placeholder of that part. The first one is the most important.
Answer as {"parts": [{"id": "stands", "sentences": ["..."]}]}, with the same parts in the same order.`;

/** A part without a number says that there is nothing to say, and that has one right wording. */
const partsOf = (body: SummaryBody) => WRITES.filter((id) => idsIn(body.sections[id]).length > 0);
export const needsWriting = (body: SummaryBody): boolean => partsOf(body).length > 0;

export async function writeSummary(ctx: AiContext, ask: AskModel, body: SummaryBody): Promise<Written> {
  // Loaded when it is needed: the module's own job leads here, and the list of modules in there leads back to that job.
  const { namesIn, recipeOf } = await import("../ask/answer.ts");
  const packet = packetOf(body), parts = partsOf(body);
  const material = {
    parts: parts.map((id) => ({
      id, about: SECTIONS.find(([one]) => one === id)![1], lines: body.sections[id].split("\n"),
      facts: Object.fromEntries(idsIn(body.sections[id]).map((fact) => { const { label, shown, direction } = body.packet.facts[fact]!; return [fact, { label, value: shown, ...(direction && { moved: direction }) }]; })),
    })),
  };
  const schema = z.object({ parts: z.array(z.object({ id: z.string().max(10), sentences: z.array(z.string().max(400)).min(1).max(4) })).max(parts.length) }).superRefine(async (written, check) => {
    const no = (path: (string | number)[], message: string) => check.addIssue({ code: "custom", path, message });
    if (written.parts.map((one) => one.id).join() !== parts.join()) return no(["parts"], `Write exactly these, in this order: ${parts.join(", ")}.`);
    const knownNames = await namesIn(ctx.db, written.parts.flatMap((one) => one.sentences).join("\n"));
    written.parts.forEach(({ sentences }, i) => sentences.forEach((sentence, n) => {
      const own = idsIn(body.sections[parts[i]!]), strange = idsIn(sentence).filter((id) => !own.includes(id)), path = ["parts", i, "sentences", n];
      if (strange.length > 0) no(path, `${strange.map((id) => `{{${id}}}`).join(" and ")} belongs to another part.`);
      if (FORECAST.test(sentence)) no(path, "Say what is, and nothing about what will be or is expected.");
      for (const { why } of verify(sentence, packet, { grades: ["shown"], knownNames, everySentenceCites: true })) no(path, why);
    }));
  });
  const written = await ask(ctx, { job: "review.write", module: MODULE, instruction: `${await recipeOf(ctx.db, MODULE)}\n${RULES}`, material, schema });
  return Object.fromEntries(written.parts.map(({ id, sentences }) => [id, sentences.join("\n")]));
}
