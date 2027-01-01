// Made-up answers for the Write page. The recipes are the real files.
import { readdirSync, readFileSync } from "node:fs";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/write/output.ts";
import { mailFrom } from "../../src/modules/write/mail.ts";
import { readRecipe } from "../../src/recipes/format.ts";
import { type Answers, askModule, OWNER, READER } from "./mock.ts";

const FOLDER = new URL("../../src/recipes/", import.meta.url);
export const RECIPES: Body["recipes"] = readdirSync(FOLDER).filter((file) => file.endsWith(".md")).sort().map((file) => {
  const read = readRecipe(readFileSync(new URL(file, FOLDER), "utf8"));
  if ("problems" in read) throw new Error(`${file}: ${read.problems.join(" ")}`);
  return { name: file.slice(0, -3), origin: "ours" as const, recipe: read.recipe };
});

type Draft = Returns<"draft">;
export const QUOTE = "My Sunday nights are mine again.";
export const TEXT = `## Subject line

Three sites, one schedule

## Email

You build the schedule for three sites, so you hear about a gap first. Clinics cut overtime by 31% with us. The Standard plan is $9 per person per month.

- It is the easiest tool on the market.
- “${QUOTE}” (Marlow Clinics)

Reply if you want to see it with your own sites.

[Your name]`;
const ALL: Draft["claims"] = [
  { text: "Clinics cut overtime by 31% with us.", kind: "number", why: "A draft in the Brain says this, but nobody has approved it yet.", sources: [] },
  { text: "The Standard plan is $9 per person per month.", kind: "number", why: null, sources: [{ label: "Approved fact: price standard", link: "/m/brain?fact=price.standard" }] },
  { text: "It is the easiest tool on the market.", kind: "comparison", why: "It says you are better or the only one, and no approved fact backs that.", sources: [] },
  { text: `“${QUOTE}” (Marlow Clinics)`, kind: "quote", why: null, sources: [{ label: "Quote marked safe to use: Marlow Clinics", link: null }] },
];
/** What waits for a sign-off, wherever a text holds it. */
export const LEGAL = "Ask your lawyer before you change a contract.";
export const stopsIn = (text: string): Draft["stops"] => (text.includes(LEGAL) ? [{ area: "legal", text: LEGAL }] : []);
/** What the check says about a text: the claims that are still in it. */
export const claimsIn = (text: string) => ALL.filter((claim) => text.includes(claim.text));
export const DRAFT: Draft = {
  id: "draft-000001", title: "Cold email for three sites", recipe: "Cold email", status: "draft", by: "Dev Kowalczyk", savedAt: "2027-03-01T14:30:00.000Z",
  text: TEXT, mark: "mark-1", email: true, check: ["Read it on a phone.", "One ask, and it is easy to answer."], claims: claimsIn(TEXT), notes: ["A fact it could use is being questioned in the Brain."],
  material: {
    facts: [{ label: "Approved fact: price standard", link: "/m/brain?fact=price.standard", text: "The Standard plan costs $9 per person each month." }, { label: "Campaign: Spring open house", link: null, text: "Spring open house, dates: April 12 to 13, 2027" }],
    quotes: [{ company: "Marlow Clinics", text: QUOTE }],
  },
  versions: [{ title: "First try", text: "An older text.", savedAt: "2027-02-28T10:00:00.000Z", by: "Maya Ortiz" }],
  stops: [], signedOff: null, review: null, voice: null, topic: null,
};
export const READY: Draft = { ...DRAFT, status: "approved", mark: "mark-2" };
const row = ({ id, title, recipe, status, by, savedAt }: Draft) => ({ id, title, recipe, status, by, savedAt });
export const DRAFTS = [row(DRAFT), { ...row(READY), id: "draft-000002", title: "Battlecard for Brindlecrew", recipe: "Battlecard" }, { ...row(DRAFT), id: "draft-000003", title: "March newsletter", recipe: "Newsletter", by: null }, { ...row(DRAFT), id: "draft-000004", title: "Open house brief", recipe: "Campaign brief" }];

export const writeModule = { ...askModule, name: "write", title: "Write", description: "First drafts from your approved facts and cleared quotes. It never publishes or sends.", release: 3, menu: { group: "work" as "main" | "work" | "setup", note: "Drafts from your facts" as string | null } };
const brainModule = { ...askModule, name: "brain", title: "Brain" };
export const withWrite = (session = OWNER) => ({ ...session, modules: [askModule, brainModule, writeModule] });
export const asEditor = () => withWrite({ ...OWNER, person: { ...OWNER.person!, role: "editor" } });
export const asReader = () => withWrite(READER);
export const writePage = (body: Partial<Body> = {}, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({
  module: writeModule, state: "ready", asOf: null, sample: true,
  body: { canEdit: true, ai: "on", recipes: RECIPES, drafts: DRAFTS, campaigns: [{ id: "c1", name: "Spring open house", ended: false }, { id: "c2", name: "Sick days webinar", ended: true }], voices: [], ...body } satisfies Body, ...more,
});
export const readerPage = (drafts = [DRAFTS[1]!]) => writePage({ canEdit: false, recipes: [], campaigns: [], drafts });
/** A server that answers as the real one does when all goes well. */
export const writing = (more: Answers = {}): Answers => ({
  session: withWrite(), module: writePage(), draft: DRAFT, createDraft: DRAFT,
  checkDraft: ({ body }) => ({ claims: claimsIn((body as { text: string }).text), stops: stopsIn((body as { text: string }).text) }),
  saveDraft: ({ body }) => { const { title, text } = body as { title: string; text: string }; return { ...DRAFT, title, text, mark: "mark-3", claims: claimsIn(text), stops: stopsIn(text) }; },
  signOffDraft: ({ body }) => ({ ...DRAFT, text: LEGAL, claims: [], stops: stopsIn(LEGAL), mark: `${(body as { mark: string }).mark}-signed`, signedOff: { by: "Maya Ortiz", at: "2027-03-02T10:00:00.000Z" } }),
  saveTopic: { ok: true }, decideIdea: { ok: true }, deleteTopic: { ok: true }, saveVoice: { ok: true }, deleteVoice: { ok: true },
  readyDraft: ({ body }) => ((body as { ready: boolean }).ready ? READY : DRAFT),
  handOverDraft: ({ body }) => mailFrom(READY.text, body as { subject: number | null; part: number | null })!,
  deleteDraft: { ok: true }, resetRecipe: { ok: true },
  saveRecipe: ({ params, body }) => ({ name: params.name!, origin: params.name!.startsWith("own-") ? "own" : "changed", recipe: (body as { recipe: Body["recipes"][number]["recipe"] }).recipe }),
  saveFact: { id: "f99-made-up" },
  ...more,
});
