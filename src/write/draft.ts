// One draft from start to end. Code gathers the material, the AI writes around
// it, and code puts in the customers' words. Claims without a source go back to
// the AI once. What is left stays in the text and is marked on the page.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { askModel, type AskModel } from "../ai/index.ts";
import { unsafe } from "../ask/words.ts";
import { formatDay, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import type { Recipe } from "../recipes/format.ts";
import type { Voice } from "./voice.ts";
import { checkText, type Extra, type Material, type MaterialContext } from "./material.ts";

export type Asked = { question: string; answer: string }[];
export type Written = { title: string; text: string };
type Input = { recipe: Recipe; asked: Asked; company: string | null; material: Material; extras: Extra[]; voice?: Voice | null };

const MODULE = "write";

/** What nobody can edit away. It stands after the recipe, and says so. */
const RULES = `

Rules that win over everything above:
- MATERIAL.facts, MATERIAL.details and MATERIAL.quotes are all you know about the company, its product, its prices, its customers and its competitors. If they don't say it, don't write it: no other feature, number, result, customer, price, offer, guarantee or award, and nothing more about a competitor.
- Say a fact in your own words, but keep its meaning and its limits. "A typical clinic" isn't "every clinic". Keep its numbers exactly as they are.
- Don't promise that something gets faster, cheaper or better unless a fact says so in those words. Describe what a person can do instead.
- MATERIAL.answers is what the person typed about this draft. Use it for the topic, the reader, names, dates and what happens next. It is not proof: if it holds a result or a number about customers that no fact has, write the point without it.
- Customers' words: write the ID of a quote in double braces, such as {{q1}}, and use each one once at most. The app puts in the exact words, quotation marks and the customer's name. Never type, shorten or describe a quote, and never put words in quotation marks that a customer could have said.
- Facts about buyers and personas tell you what the reader cares about. Use them to choose what to say. Never tell readers who they are or what they care about.
- A campaign's goal, channel and audience are for you. Leave them out of any text that customers will read.
- When you need something that isn't in the material, leave a blank in square brackets that says what goes there, such as [Your phone number].
- MATERIAL.how_we_write holds the company's own rules for writing.
- "sections" has exactly the parts listed above, in that order, with the same headings. In "text", put an empty line between paragraphs. You may use "- " for bullets, "1. " for steps and **bold**. No other formatting, no links and no headings.
- Titles, headlines and subject lines have a capital only at the start and in names.
- "title" is a short name for the draft, for the person's own list.`;

const IN_THEIR_VOICE = `

This draft is in one person's own voice:
- MATERIAL.voice says how they write. Follow it, and never use a word from "never_use".
- MATERIAL.voice.stories are the only things that ever happened to them, as far as you know. Tell one with the details it has and no others, or tell none. Never make up a memory, a meeting, a feeling, a number or something someone said to them.
- A story isn't proof about the product or its customers. The rules about facts still hold.`;

/** Fits what the AI is told, and what an outline for writing by hand shows. */
const describe = (recipe: Recipe): string => `
This draft: ${recipe.title}. ${recipe.about}
${recipe.write}

The parts, in order:
${recipe.sections.map(({ name, hint }) => `- "${name}"${hint ? ` (${hint})` : ""}`).join("\n")}
All parts together have about ${recipe.words.from} to ${recipe.words.to} words. Don't count them. If the material is thin, stay at the short end.
Check these before you answer, and leave them out of the draft: ${recipe.check.join(" ")}`;

const houseStyle = async (db: Db): Promise<string> => {
  const [own] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, MODULE)).limit(1);
  return own?.recipe ?? modules.find((module) => module.manifest.name === MODULE)!.recipe;
};

const QUOTE = /["“”]*\{\{\s*(q\d{1,3})\s*\}\}["“”]*/g;
const wordCount = (text: string): number => text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu)?.length ?? 0;
/** Nothing invisible, one kind of bullet and hyphen, no headings of its own inside a part, and no more than one empty line. */
const tidy = (text: string): string => text.normalize("NFC").replace(/[\p{Cf}\p{Co}\p{Cs}\p{Cn}]|(?!\n)\p{Cc}/gu, "").replace(/\u2011/g, "-").replace(/^(\s*)[•▪·]\s+/gm, "$1- ").replace(/^#{1,6}\s+(.*)$/gm, "**$1**").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
const layOut = (sections: readonly { heading: string; text: string }[]): string => sections.map(({ heading, text }) => `## ${heading}\n\n${text}`).join("\n\n");
const bare = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** Some answers put what goes in a part behind its heading. The recipe's own words are used anyway. */
const isPart = (heading: string, wanted: string): boolean => bare(heading).startsWith(bare(wanted));

const TROUBLE = ["ai_unreadable", "ai_unavailable"];

export async function writeDraft(ctx: MaterialContext & { ask?: AskModel; timeoutMs?: number }, { recipe, asked, company, material, extras, voice = null }: Input): Promise<Written> {
  const { env, db, workspace, now } = ctx;
  const quotes = new Map(material.quotes.map((quote, i) => [`q${i + 1}`, quote]));
  const typed = [...asked.map(({ answer }) => answer), company ?? ""].join("\n");
  const finish = (sections: readonly { text: string }[]): string =>
    layOut(sections.map(({ text }, i) => ({ heading: recipe.sections[i]!.name, text: tidy(text).replace(QUOTE, (_, id: string) => { const quote = quotes.get(id); return quote ? `“${quote.text}” (${quote.company})` : "[A customer quote]"; }) })));

  // The first try hears about everything. The second is taken unless it can't be used at all, so a person gets a draft with marks rather than an error.
  let tries = 0;
  const first: Written[] = [];
  const schema = z.object({
    title: z.string().trim().min(1).max(200),
    sections: z.array(z.object({ heading: z.string().trim().max(200), text: z.string().trim().min(1, "Every part needs text.").max(12_000) })).min(1).max(12),
  }).superRefine(async ({ title, sections }, check) => {
    const no = (message: string) => check.addIssue({ code: "custom", path: ["sections"], message });
    const wanted = recipe.sections.map((section) => section.name);
    if (sections.length !== wanted.length || !sections.every((section, i) => isPart(section.heading, wanted[i]!))) { no(`Use exactly these headings, in this order: ${wanted.join(" | ")}.`); return; }
    if (tries++ > 0) return;
    const text = finish(sections);
    first.push({ title: tidy(title).slice(0, 120), text });
    const written = sections.map((section) => section.text).join("\n");
    if (/\{\{/.test(written.replace(QUOTE, "")) || [...written.matchAll(QUOTE)].some((match) => !quotes.has(match[1]!))) no("A quote's ID isn't in the material. Use only the IDs that are there, as {{q1}}.");
    const used = [...written.matchAll(QUOTE)].map((match) => match[1]!);
    if (new Set(used).size < used.length) no("A quote is in the draft more than once. Keep it where it helps most.");
    if (/https?:|www\./i.test(written)) no("Leave out links. Write a blank in square brackets, such as [Link to the page].");
    const words = wordCount(written);
    if (words < recipe.words.from * 0.8) no(`It has ${words} words, which is too short. Write ${recipe.words.from} to ${recipe.words.to}.`);
    if (words > recipe.words.to * 1.2) no(`It has ${words} words, which is too long. Write ${recipe.words.from} to ${recipe.words.to}, and cut the weakest points.`);
    for (const claim of (await checkText(db, workspace, text, { extras, typed, voice })).filter((item) => item.why !== null).slice(0, 7)) no(`No source for "${claim.text.slice(0, 200)}" (${claim.why}) Say only what a fact says, or leave it out.`);
  });

  const open = (text: string) => (unsafe(text) ? "" : text);
  const usable = material.facts.filter((fact) => !unsafe(fact.statement));
  try {
    const { title, sections } = await (ctx.ask ?? askModel)({ env, db, now, timeoutMs: ctx.timeoutMs }, {
      job: "write.draft", module: MODULE, schema, instruction: `${await houseStyle(db)}\n${describe(recipe)}${RULES}${voice ? IN_THEIR_VOICE : ""}`,
      material: {
        company: workspace.name, today: formatDay(localDay(now, workspace.timeZone)),
        answers: asked.map(({ question, answer }) => ({ question, answer: answer || "(not answered)" })), ...(company && { about_the_company: company }),
        facts: usable.filter((fact) => fact.type !== "tone").map((fact) => ({ about: fact.type.replaceAll("_", " "), fact: fact.statement })),
        how_we_write: usable.filter((fact) => fact.type === "tone").map((fact) => fact.statement),
        quotes: [...quotes].map(([id, { company: customer, topic, text }]) => ({ id, customer, topic, text })),
        // Without the person's name: the AI doesn't need it.
        ...(voice && { voice: { about: open(voice.about), how_they_write: open(voice.how), never_use: voice.avoid.filter((word) => !unsafe(word)), stories: voice.stories.filter((story) => !unsafe(`${story.title}\n${story.text}`)).map(({ title, text }) => ({ title, text })) } }),
        details: extras.map((extra) => extra.text),
      },
    });
    return { title: tidy(title).slice(0, 120), text: finish(sections) };
  } catch (error) {
    // The second try can fail where the first one only had weak spots.
    if (first[0] && error instanceof AppError && TROUBLE.includes(error.code)) return first[0];
    throw error;
  }
}

/** Without AI: the parts of the draft, each with a blank that says what goes there. The facts and quotes stand beside it on the page. */
export const outline = (recipe: Recipe): Written => ({ title: recipe.title, text: layOut(recipe.sections.map(({ name, hint }) => ({ heading: name, text: `[${(hint || "Write this part").replace(/[[\]]/g, "")}]` }))) });
