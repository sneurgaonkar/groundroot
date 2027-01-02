// A routine as a skill file, like a rule in ./skill.ts and with the same
// outside. The instruction stands in it as quoted lines, so nothing in it can
// pass for a part of the file. Loading one fills the form and nothing else: it
// shows what it may read, and is off until someone turns it on.
import { MOVES, ONE_OF, type Condition, type Rule } from "../core/api/automations.ts";
import { LIMIT, READS, routine as routineShape, ROUTINE_WHENS, type Read, type Routine, type Target } from "../core/api/routines.ts";
import { READ_WORDS, routineSentence, startWords } from "./routine-words.ts";
import { ABOUT_LINE, fromSkill, NOBODY, openSkill, PICK_ONE, placeLine, placeOf, reverse, SkillProblem, slugOf, unknown } from "./skill.ts";
import { WEEKDAYS } from "./words.ts";

const KIND = "routine-1";
const PARTS = ["When to use it", "When it runs", "Only if", "What it may read", "Steps", "Where the result goes", "What it can't do"];
const DRAFT = "a draft in Groundroot";
const targetLine = (to: Target) => (to.to === "draft" ? DRAFT : placeLine(to));
const withoutNames = (one: Routine): Routine => ({ ...one, only: one.only.map((asked) => ((ONE_OF as readonly string[]).includes(asked.about) ? { ...asked, is: "" } as Condition : asked)) });

export function routineToSkill(one: Routine, currency: string): string {
  const { title, instruction, when, days, move, at, tool, only, reads, to, names, limit, anytime } = one;
  const plain = withoutNames(one), called = { ...NOBODY, currency, tool: (kind: string) => kind.replaceAll("_", " ") };
  return [
    "---", `name: ${slugOf(title)}`, `description: ${JSON.stringify(routineSentence(plain, called))}`, "metadata:", `  groundroot: ${KIND}`, "---", "", `# ${title}`, "",
    "## When to use it", "", routineSentence(plain, called), "",
    "## When it runs", "",
    `- Starts with: ${when} (${startWords({ ...plain, only: [] }, called)})`,
    ...(days === null ? [] : [`- Days: ${days}`]), ...(move === null ? [] : [`- Moves: ${move}`]), ...(at === null ? [] : [`- On: ${at.weekdays.map((day) => WEEKDAYS[day]).join(", ")}`, `- At: ${at.clock}`]), ...(tool === null ? [] : [`- Tool: ${tool}`]),
    `- Outside working hours: ${anytime ? "yes" : "no"}`, `- Most it may cost in a day, in US dollars: ${limit}`, "",
    ...(only.length === 0 ? [] : ["## Only if", "", ...only.map((asked) => `- ${ABOUT_LINE[asked.about]}: ${"value" in asked ? asked.value : "days" in asked ? asked.days : PICK_ONE}`), ""]),
    "## What it may read", "", ...reads.map((read) => `- ${READ_WORDS[read][0]}: ${READ_WORDS[read][1]}`), "",
    "## Steps", "", "1. Look up what the instruction needs, and nothing that isn't on the list above.", "2. Follow this instruction:", ...instruction.split("\n").map((line) => `   > ${line}`), "",
    "## Where the result goes", "", `- To: ${targetLine(to)}${names ? ", with names" : ""}`, "",
    "## What it can't do", "", "It only reads. It changes nothing in a CRM, sets off no automation, and can't pick who gets the result.", "",
  ].join("\n");
}

export type Loaded = { kind: "rule"; rule: Rule } | { kind: "routine"; routine: Routine };
/** Any automation from a file, whichever of the two it is. */
export const loadSkill = (text: string): Loaded => (openSkill(text).kind === KIND ? { kind: "routine", routine: routineFromSkill(text) } : { kind: "rule", rule: fromSkill(text) });

/** What has to be picked is empty, as in `fromSkill`. */
export function routineFromSkill(text: string): Routine {
  const { title, sections } = openSkill(text);
  for (const name of sections.keys()) if (!PARTS.includes(name)) throw new SkillProblem(null, `Groundroot doesn't know the part "${name.slice(0, 60)}", so the file isn't loaded.`);
  const one: Routine = { title: title.slice(0, 80), instruction: "", when: "set_time", days: null, move: null, at: null, tool: null, only: [], reads: [], to: { to: "draft" }, names: false, limit: LIMIT.usual, anytime: false };
  const split = (line: string) => { const [, name = "", said = ""] = /^- ([^:]+): (.+)$/.exec(line) ?? []; return { name, said }; };
  let started = false, clock = "", weekdays: number[] = [];
  for (const line of sections.get("When it runs") ?? []) {
    const { name, said } = split(line.text);
    const number = (pattern: RegExp) => { if (!pattern.test(said)) throw new SkillProblem(line.n, "There should be a number here."); return Number(said); };
    if (name === "Starts with") {
      const when = ROUTINE_WHENS.find((each) => each === said.split(" ")[0]);
      if (!when) throw unknown(line, "start");
      one.when = when; started = true;
    } else if (name === "Days") one.days = number(/^\d{1,3}$/);
    else if (name === "Moves") { const move = MOVES.find((each) => each === said); if (!move) throw unknown(line, "move"); one.move = move; }
    else if (name === "On") weekdays = said.split(", ").map((day) => { const n = (WEEKDAYS as readonly string[]).indexOf(day); if (n < 0) throw unknown(line, "day"); return n; });
    else if (name === "At") clock = said;
    else if (name === "Tool") one.tool = said;
    else if (name === "Outside working hours" && (said === "yes" || said === "no")) one.anytime = said === "yes";
    else if (name === "Most it may cost in a day, in US dollars") one.limit = number(/^\d{1,3}(\.\d{1,2})?$/);
    else throw unknown(line, "line");
  }
  if (!started) throw new SkillProblem(null, `The file doesn't say when it runs. That stands under "When it runs", after "Starts with".`);
  if (weekdays.length > 0 || clock) one.at = { weekdays, clock };
  for (const line of sections.get("Only if") ?? []) {
    const { name, said } = split(line.text), about = reverse(ABOUT_LINE, name);
    if (!about) throw unknown(line, "condition");
    if (said === PICK_ONE && (ONE_OF as readonly string[]).includes(about)) one.only.push({ about, is: "" } as Condition);
    else if (/^\d{1,10}$/.test(said) && !(ONE_OF as readonly string[]).includes(about)) one.only.push((about === "quiet" ? { about, days: Number(said) } : { about, value: Number(said) }) as Condition);
    else throw new SkillProblem(line.n, `Groundroot can't read this condition. A name can't stand here, only "${PICK_ONE}".`);
  }
  for (const line of sections.get("What it may read") ?? []) {
    const read = READS.find((each): each is Read => READ_WORDS[each][0] === split(line.text).name);
    if (!read) throw unknown(line, "thing to read");
    if (!one.reads.includes(read)) one.reads.push(read);
  }
  const said: string[] = [];
  for (const line of sections.get("Steps") ?? []) {
    const quoted = /^ {3}> ?(.*)$/.exec(line.text);
    if (quoted) said.push(quoted[1]!);
    else if (!/^1\. Look up what the instruction needs, and nothing that isn't on the list above\.$|^2\. Follow this instruction:$/.test(line.text)) throw unknown(line, "step");
  }
  one.instruction = said.join("\n");
  const goes = sections.get("Where the result goes") ?? [];
  if (goes.length !== 1) throw new SkillProblem(goes[1]?.n ?? null, `There should be one place under "Where the result goes".`);
  const { name, said: to } = split(goes[0]!.text), bare = to.replace(/, with names$/, ""), place: Target | undefined = bare === DRAFT ? { to: "draft" } : placeOf(bare);
  if (name !== "To" || !place) throw unknown(goes[0]!, "place");
  one.to = place; one.names = bare !== to;
  // The same rules as for the form, with the gaps filled for the moment.
  const whole = routineShape.safeParse({ ...one, only: one.only.map((asked) => ("is" in asked ? { ...asked, is: "x" } : asked)), to: place.to === "person" ? { to: "person", id: "x" } : place });
  if (!whole.success) throw new SkillProblem(null, `This can't be a routine. ${whole.error.issues[0]!.message}`);
  return one;
}
