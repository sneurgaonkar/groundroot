// AI answers: the questions that buyers ask, who may be asked them, and what a
// person says about a wrong sentence. Part of the agreement in ../contract.ts.
import { z } from "zod";

const EDIT = ["owner", "editor"] as const;
const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });

export const ASSISTANTS = ["openai", "anthropic", "perplexity"] as const;
export const MOST_QUESTIONS = 30;
/** For each company and month, however often something fails. It never changes by itself. */
export const MOST_CALLS = 40;
export const MOST_LETTERS = 300;
export const claimState = z.enum(["open", "wrong", "fine"]);

export const answersApi = {
  addQuestions: {
    method: "POST", path: "/api/answers/questions", access: EDIT,
    body: z.object({ questions: z.array(z.string().trim().min(8, "Write a whole question.").max(MOST_LETTERS, `Use ${MOST_LETTERS} characters or fewer for each question.`)).min(1, "Write at least one question.").max(MOST_QUESTIONS, `${MOST_QUESTIONS} questions fit at most.`) }),
    returns: z.object({ added: z.number() }),
  },
  /** Taken off the list, a question isn't asked any more, and its answers stay. */
  switchQuestion: { method: "POST", path: "/api/answers/questions/:id", access: EDIT, body: z.object({ on: z.boolean() }), returns: ok },
  /** With all its answers. */
  removeQuestion: { method: "DELETE", path: "/api/answers/questions/:id", access: EDIT, returns: ok },
  /** Only an owner spends money. `kind` is one of ASSISTANTS. */
  switchAsking: { method: "POST", path: "/api/answers/asking/:kind", access: ["owner"], body: z.object({ on: z.boolean() }), returns: ok },
  decideClaim: { method: "POST", path: "/api/answers/:id/claims", access: EDIT, body: z.object({ claim: id, to: claimState }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const answersActions: Record<string, [done: string, tried: string]> = {
  "answers.question_add": ["Added questions for AI models", "add questions for AI models"],
  "answers.question_switch": ["Paused or resumed a question for AI models", "pause or resume a question for AI models"],
  "answers.question_remove": ["Deleted a question for AI models and its answers", "delete a question for AI models"],
  "answers.asking": ["Switched the monthly questions to an AI company on or off", "switch the monthly questions to an AI company on or off"],
  "answers.claim": ["Decided about a sentence in an AI answer", "decide about a sentence in an AI answer"],
};
