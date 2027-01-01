// What two AI models answer when buyers ask, for three months. The companies
// and the pages are made up. One sentence is false: see AI_KEY in answer-key.ts.
import type { aiAnswers, aiQuestions } from "../src/db/schema.ts";
import { COMPETITORS } from "./text.ts";

const US = "Quillmere Shifts";
const [CREW, SHIFT, ROTA] = COMPETITORS;
export const QUESTIONS = [
  "What is the best tool for planning staff shifts in a clinic?",
  "Which scheduling software do dental practices use?",
  "How long does it take to set up staff scheduling software for a small clinic?",
  "What scheduling software works for a hospital with many departments?",
  "What is the cheapest way to plan shifts for 40 nurses?",
  "Which tool fills an open shift without calling an agency?",
] as const;

const SAID: Record<string, readonly [text: string, page: string, title: string]> = {
  [CREW]: [`${CREW} is known for its large calendar view, and asks for a three-year contract.`, "https://www.brindlecrew.example/pricing", "Brindlecrew pricing"],
  [SHIFT]: [`${SHIFT} is built for hospitals with many departments.`, "https://ovelshift.example/", "Ovelshift"],
  [ROTA]: [`${ROTA} costs less than most, and has fewer checks.`, "https://pellorota.example/plans", "Pellorota plans"],
};
const OURS = `${US} suits clinics with more than one site. It sends open shifts to the staff by text message.`;
export const PLANTED_CLAIM = `${US} takes about three months to set up.`;

/** Who is named, in this order: the oldest month first, and the questions in their order. */
const Q = US, B = CREW, O = SHIFT, P = ROTA;
const NAMED: Record<"openai" | "perplexity", readonly (readonly (readonly string[])[])[]> = {
  openai: [[[B, O], [B], [B, P], [O], [P, B], [B]], [[B, Q], [B], [B, P], [O], [P, B], [B, O]], [[B, Q, O], [B], [Q, B], [O], [P, B], [B, Q]]],
  perplexity: [[[Q, B], [B, O], [B], [O], [P], [B]], [[Q, B], [B, O], [B, Q], [O], [P], [B]], [[Q, B], [B, O], [B, Q], [O], [P, Q], [B]]],
};
export const PLANTED_AT = { provider: "openai", question: 2, factKey: "proof.setup_time" } as const;

type Rows = { aiQuestions: (typeof aiQuestions.$inferInsert)[]; aiAnswers: (typeof aiAnswers.$inferInsert)[] };
/** `today` is a day such as "2027-03-02". The newest answers are those of its month. */
export function answersFor(today: string, noon: (day: string) => Date, factId: (key: string) => string): Rows {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const months = [2, 1, 0].map((back) => new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7));
  const id = (i: number) => `smp_ai_question_${i + 1}`;
  return {
    aiQuestions: QUESTIONS.map((question, i) => ({ id: id(i), question, isActive: true, createdBy: null, createdAt: noon(`${months[0]}-01`) })),
    aiAnswers: Object.entries(NAMED).flatMap(([provider, all]) => all.flatMap((list, m) => list.map((names, q) => {
      const planted = provider === PLANTED_AT.provider && q === PLANTED_AT.question && m === months.length - 1;
      const cited = names.map((name) => (name !== US ? { url: SAID[name]![1], title: SAID[name]![2], own: false }
        : provider === "perplexity" ? { url: "https://www.quillmere.example/pricing", title: "Quillmere Shifts pricing", own: true } : { url: "https://clinictools.example/scheduling", title: "Scheduling tools for clinics", own: false }));
      const lines = names.map((name, i) => `${name !== US ? SAID[name]![0] : planted ? PLANTED_CLAIM : OURS} [${i + 1}]`);
      return {
        id: `smp_ai_answer_${provider}_${q + 1}_${m + 1}`, questionId: id(q), provider, model: "made-up model", month: months[m]!, askedAt: noon(`${months[m]}-01`),
        answer: `It depends on the size of the team. These come up most often:\n\n${lines.join("\n\n")}`, namedJson: names.map((name) => ({ name, own: name === US })), citedJson: cited,
        claimsJson: { checked: true, skipped: 0, found: planted ? [{ id: "planted", sentence: PLANTED_CLAIM, factId: factId(PLANTED_AT.factKey), state: "open", by: null, at: null }] : [] },
      };
    }))),
  };
}
