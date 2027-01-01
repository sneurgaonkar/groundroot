// "Write me an email about that." Ask never writes one itself. It opens Write,
// which works only from approved facts and quotes that someone cleared, and has
// its own checks and its own person who says that a draft is ready.
import type { Page } from "../core/page-list.ts";
import type { Role } from "../core/http.ts";
import type { Answer } from "./answer.ts";
import type { Earlier } from "./follow-up.ts";

const START = /^(?:(?:please|now|ok|okay|and|hey|can you|could you|would you|will you|help me(?: to)?|i(?:'d| would) like you to|i (?:need|want) you to|let's)[, ]+)*(?:write|draft|compose|prepare|create|make|turn (?:this|that|it|these|those) into)\b(?!\s+(?:up\s+)?(?:a|the)\s+(?:change|fact)\b)/i;
/** The recipe in src/recipes that fits, first match first. */
const KINDS: [RegExp, recipe: string, title: string][] = [
  [/\bfollow[- ]?up\b.{0,30}\be-?mail\b|\be-?mail\b.{0,40}\bafter\b.{0,20}\bcall\b/i, "call-follow-up", "Follow-up after a call"],
  [/\bnewsletter\b/i, "newsletter", "Newsletter"],
  [/\be-?mails?\b/i, "cold-email", "Cold email"],
  [/\bblog\b/i, "blog-outline", "Blog post outline"],
  [/\b(?:linkedin|social)\b|\bposts?\b/i, "linkedin-post", "LinkedIn post"],
  [/\btalking[- ]points?\b|\bobjections?\b|\bwhat to say\b/i, "objection-answers", "Objection answers"],
  [/\bbattle ?cards?\b/i, "battlecard", "Battlecard"],
];
/** What someone asks to have written, or null for a question. */
export function asksForDraft(question: string): { recipe: string; title: string } | null {
  if (!START.test(question.trim().replace(/[’`]/g, "'"))) return null;
  const kind = KINDS.find(([pattern]) => pattern.test(question));
  return kind ? { recipe: kind[1], title: kind[2] } : null;
}

const WRITE = "/m/write";
/** An answer with something in it that a draft may use. */
const usable = ({ lines }: Answer) => lines.flat().some((part) => part.kind === "fact" || part.kind === "quote");

export function answerDraft(blank: Answer, { recipe, title }: { recipe: string; title: string }, role: Role, pages: readonly Page[], earlier: readonly Earlier[]): Answer {
  const says = (text: string) => [[{ kind: "text" as const, text, source: null }]];
  if (!pages.some((page) => page.to === WRITE)) return { ...blank, kind: "refused", lines: says("I can't write drafts. The Write page does that, and it's switched off here."), next: "An owner can turn it on in Settings, under Modules." };
  if (role === "reader") return { ...blank, kind: "refused", lines: says("I can't start a draft for you, because your role only reads."), next: "Ask an owner or editor to write it. You can read it in Write once they mark it ready." };
  // "About that" means the answer before. Without it, an old answer would only be in the way.
  const last = /\b(?:this|that|it|these|those|above)\b/i.test(blank.question) ? earlier.findLast(({ answer }) => usable(answer)) : undefined;
  return {
    ...blank, kind: "plain",
    lines: says(`Write can start that for you. It asks a few questions first, and uses only approved facts and quotes marked safe to use${last ? `, with what fits from “${last.answer.question.slice(0, 80)}”` : ""}. Nothing is sent anywhere.`),
    page: { title, description: "", link: `${WRITE}?${new URLSearchParams({ recipe, ...(last && { answer: last.id }) })}`, draft: true },
  };
}
