// An automation as a skill file (SKILL.md): plain text that a person can read,
// share and load into another Groundroot. The builder and the file are two
// views of the same rule. Which channel, which person, and the names of
// stages, pipelines, owners, sources and industries stay out of it, and are
// picked again after loading.
//
// A file can only say what the builder can. A line that isn't known is refused
// with its number, so it can't bring code, a new step or a new place. Every
// kind of file has the same outside: `openSkill` reads the front matter and
// the sections. Routines and plays (#147 part 3, #126) get a kind of their own
// beside "automation-1", with their own sections.
import { ABOUTS, EVENTS, MOVES, ONE_OF, rule as ruleShape, WHENS, type Condition, type Place, type Rule, type Step } from "../core/api/automations.ts";
import { PICK, ruleSentence, WEEKDAYS, type Names } from "./words.ts";

export const SKILL_FILE = "SKILL.md";
const KIND = "automation-1";
const MOST_LETTERS = 20_000;
const PICK_ONE = "(pick one)";
/** One of our own sentences about a file, for a person. */
export class SkillProblem extends Error {
  constructor(readonly line: number | null, readonly what: string) { super(line === null ? what : `Line ${line}: ${what}`); }
}

const ABOUT_LINE: Record<Condition["about"], string> = { stage: "Stage", pipeline: "Pipeline", owner: "Owner", source: "Source", industry: "Industry", amount_from: "Amount at least", amount_to: "Amount at most", quiet: "Days without contact" };
const PLACE_LINE: Record<Exclude<Place["to"], "role">, string> = { chat: "the team's chat", slack: "Slack", teams: "Teams", channel: `a channel ${PICK_ONE}`, owner: "its owner", person: `a person ${PICK_ONE}` };
const placeLine = (to: Place) => (to.to === "role" ? `everyone with the role ${to.role}` : PLACE_LINE[to.to]);
const STEP_LINE = { question: "Ask the team what to do", draft: "Start a draft", change: "Add a line to the list of changes" } as const;
const READS: Record<"contact" | "deal" | "lead" | "said" | "none", string> = {
  contact: "Deals, companies, leads, and who emailed, called or met whom and when. Never what was written.", deal: "Deals, their stages and their companies.", said: "Open deals and their companies, what customers said on calls, and the texts that are copied from your CRM, to look for the names of the competitors in your Brain.", lead: "New leads and their companies.", none: "What Groundroot's own pages show.",
};
/** Company data has no place in the file, so it isn't named here either. */
const NOBODY: Names = { currency: "USD", stage: () => "", pipeline: () => "", owner: () => "", person: () => "one person", chat: "the team's chat" };
const withoutNames = (rule: Rule): Omit<Rule, "title"> => ({
  ...rule, only: rule.only.map((one) => ((ONE_OF as readonly string[]).includes(one.about) ? { ...one, is: "" } as Condition : one)),
  steps: rule.steps.map((step): Step => (step.do === "note" && step.to.to === "channel" ? { ...step, to: { to: "channel", id: "x", label: "a channel" } } : step)),
});

export function toSkill(rule: Rule, currency: string): string {
  const { title, when, days, move, at, only, steps, anytime } = rule;
  const says = ruleSentence(withoutNames(rule), { ...NOBODY, currency });
  const slug = title.normalize("NFKD").toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-|-$/g, "").slice(0, 64) || "automation";
  const reads = ["deal_quiet", "deal_no_meeting", "quiet_list", "email_waiting", "guest_missed", "lead_waiting"].includes(when) || only.some(({ about }) => about === "quiet") ? "contact" : when === "competitor_named" ? "said" : EVENTS[when].about ?? "none";
  return [
    "---", `name: ${slug}`, `description: ${JSON.stringify(says)}`, "metadata:", `  groundroot: ${KIND}`, "---", "", `# ${title}`, "",
    "## When to use it", "", says, "",
    "## When it runs", "",
    `- Starts with: ${when} (${PICK[when]})`,
    ...(days === null ? [] : [`- Days: ${days}`]), ...(move === null ? [] : [`- Moves: ${move}`]), ...(at === null ? [] : [`- Day and time: ${WEEKDAYS[at.weekday]} ${at.clock}`]),
    `- Outside working hours: ${anytime ? "yes" : "no"}`, "",
    ...(only.length === 0 ? [] : ["## Only if", "", ...only.map((one) => `- ${ABOUT_LINE[one.about]}: ${"value" in one ? one.value : "days" in one ? one.days : PICK_ONE}`), ""]),
    "## What it may read", "", READS[reads], "",
    "## Steps", "",
    ...steps.flatMap((step, i) => [
      `${i + 1}. ${step.after === null ? "" : `After ${step.after} days, if it is still true: `}${step.do === "note" ? `Note to ${placeLine(step.to)}${step.names ? ", with names" : ""}` : STEP_LINE[step.do]}`,
      ...(step.do === "note" ? step.text.split("\n").map((line) => `   > ${line}`) : []),
    ]), "",
    "## What it can't do", "", "It writes only to the team. It changes nothing in a CRM, and sets off no other automation.", "",
  ].join("\n");
}

type Line = { n: number; text: string };
export type Skill = { kind: string; title: string; sections: Map<string, Line[]> };
/** The outside of any skill file of ours. */
export function openSkill(text: string): Skill {
  if (text.length > MOST_LETTERS) throw new SkillProblem(null, "This file is too long for an automation.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line, i): Line => ({ n: i + 1, text: line.trimEnd() }));
  const end = lines.findIndex(({ text: line }, i) => i > 0 && line === "---");
  if (lines[0]?.text !== "---" || end < 0) throw new SkillProblem(1, "A skill file starts with a few lines between two lines of three dashes.");
  const kind = lines.slice(1, end).map(({ text: line }) => /^\s+groundroot:\s*([a-z]+-\d+)$/.exec(line)?.[1]).find(Boolean);
  if (!kind) throw new SkillProblem(null, "This skill wasn't made for Groundroot, so it can't run here.");
  const sections = new Map<string, Line[]>();
  let title = "", open: Line[] | null = null;
  for (const line of lines.slice(end + 1)) {
    const head = /^(#{1,2}) (.+)$/.exec(line.text);
    if (head?.[1] === "#" && !title) title = head[2]!.trim();
    else if (head?.[1] === "##") { if (sections.has(head[2]!)) throw new SkillProblem(line.n, `The part "${head[2]}" is there twice.`); sections.set(head[2]!, open = []); }
    else if (line.text.trim() !== "") { if (!open) throw new SkillProblem(line.n, "This line belongs to no part."); open.push(line); }
  }
  return { kind, title, sections };
}

const PARTS = ["When to use it", "When it runs", "Only if", "What it may read", "Steps", "What it can't do"];
const reverse = <T extends string>(table: Record<T, string>, said: string): T | undefined => (Object.keys(table) as T[]).find((key) => table[key] === said);
const unknown = (line: Line, what: string) => new SkillProblem(line.n, `Groundroot doesn't know this ${what}, so the file isn't loaded.`);

/** The rule in a file. What has to be picked is empty: a channel or person without an ID, and a condition without a value. It is never complete by itself, so the builder always opens first. */
export function fromSkill(text: string): Rule {
  const { kind, title, sections } = openSkill(text);
  if (kind !== KIND) throw new SkillProblem(null, "This is another kind of skill, or it is from a newer version of Groundroot. This version can't load it.");
  for (const name of sections.keys()) if (!PARTS.includes(name)) throw new SkillProblem(null, `Groundroot doesn't know the part "${name.slice(0, 60)}", so the file isn't loaded.`);
  const rule: Rule = { title: title.slice(0, 80), when: "deal_quiet", days: null, move: null, at: null, only: [], steps: [], anytime: false };
  const number = (line: Line, said: string) => { if (!/^\d{1,10}$/.test(said)) throw new SkillProblem(line.n, "There should be a whole number here."); return Number(said); };
  let started = false;
  for (const line of sections.get("When it runs") ?? []) {
    const [, name, said = ""] = /^- ([^:]+): (.+)$/.exec(line.text) ?? [];
    if (name === "Starts with") {
      const when = WHENS.find((one) => one === said.split(" ")[0]);
      if (!when) throw unknown(line, "start");
      rule.when = when; started = true;
    } else if (name === "Days") rule.days = number(line, said);
    else if (name === "Moves") { const move = MOVES.find((one) => one === said); if (!move) throw unknown(line, "move"); rule.move = move; }
    else if (name === "Day and time") { const [day, clock = ""] = said.split(" "); const weekday = (WEEKDAYS as readonly string[]).indexOf(day!); if (weekday < 0) throw unknown(line, "day"); rule.at = { weekday, clock }; }
    else if (name === "Outside working hours" && (said === "yes" || said === "no")) rule.anytime = said === "yes";
    else throw unknown(line, "line");
  }
  if (!started) throw new SkillProblem(null, `The file doesn't say when it runs. That stands under "When it runs", after "Starts with".`);
  for (const line of sections.get("Only if") ?? []) {
    const [, name, said = ""] = /^- ([^:]+): (.+)$/.exec(line.text) ?? [];
    const about = name && reverse(ABOUT_LINE, name);
    if (!about || !ABOUTS.includes(about)) throw unknown(line, "condition");
    if (about === "quiet") rule.only.push({ about, days: number(line, said) });
    else if (about === "amount_from" || about === "amount_to") rule.only.push({ about, value: number(line, said) });
    else if (said === PICK_ONE) rule.only.push({ about, is: "" });
    else throw new SkillProblem(line.n, `Here only "${PICK_ONE}" can stand. You pick it after loading.`);
  }
  for (const line of sections.get("Steps") ?? []) {
    const quote = /^ {3}> ?(.*)$/.exec(line.text), last = rule.steps.at(-1);
    if (quote && last?.do === "note") { last.text = last.text ? `${last.text}\n${quote[1]}` : quote[1]!; continue; }
    const [, days, said] = /^\d\. (?:After (\d{1,3}) days, if it is still true: )?(.+)$/.exec(line.text) ?? [];
    if (!said) throw unknown(line, "line");
    const after = days ? Number(days) : null, other = reverse(STEP_LINE, said);
    if (other) { rule.steps.push({ do: other, after }); continue; }
    const names = said.endsWith(", with names"), to = /^Note to (.+?)(?:, with names)?$/.exec(said)?.[1];
    const place = to === undefined ? undefined : placeOf(to);
    if (!place) throw unknown(line, "step");
    rule.steps.push({ do: "note", after, to: place, text: "", names });
  }
  // The same rules as for the builder, with the gaps filled for the moment.
  const whole = ruleShape.safeParse({ ...rule, only: rule.only.map((one) => ("is" in one ? { ...one, is: "x" } : one)), steps: rule.steps.map((step) => (step.do !== "note" ? step : { ...step, to: step.to.to === "channel" ? { to: "channel", id: "C0PICKONE" } : step.to.to === "person" ? { to: "person", id: "x" } : step.to })) });
  if (!whole.success) throw new SkillProblem(null, `This can't be an automation. ${whole.error.issues[0]!.message}`);
  return rule;
}
function placeOf(said: string): Place | undefined {
  const role = /^everyone with the role (owner|editor|reader)$/.exec(said)?.[1];
  if (role) return { to: "role", role: role as "owner" };
  const to = reverse(PLACE_LINE, said);
  return to === undefined ? undefined : to === "channel" ? { to, id: "", label: "" } : to === "person" ? { to, id: "" } : { to };
}
