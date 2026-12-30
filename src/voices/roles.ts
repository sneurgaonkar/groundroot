// Which kind of job a speaker has, only from their own words ("I'm the office
// manager") or from the name the recorder gave them ("Bram Tallowell, CFO").
// Fixed patterns and no AI, because this is about a person: what they don't say
// stays empty, and so does anything that points two ways.
import type { RoleGroup } from "./topics.ts";

const RANK = "(?:manager|lead|leader|director|coordinator|administrator|admin|supervisor|head)";
const HEAD = "(?:head|director|manager|vp|vice president) of";
const JOBS: Record<RoleGroup, { title: string; area: string }> = {
  leadership: { title: "(?:co-?)?(?:owner|founder)(?! of (?:this|that|the|our|my) (?:problem|project|process|budget|decision|schedule|contract))|ceo|chief executive(?: officer)?|president|managing (?:director|partner)|general manager|executive director", area: "(?:company|business|practice|clinic)" },
  operations: { title: `(?:office|practice|operations|clinic|store|site|facility|facilities|plant|warehouse|logistics|supply chain) ${RANK}|${HEAD} operations|coo|chief operating officer`, area: "(?:operations|the front office)" },
  finance: { title: `(?:finance|accounting|billing) ${RANK}|${HEAD} (?:finance|accounting)|cfo|chief financial officer|controller|bookkeeper|accountant`, area: "(?:finance|finances|accounting|billing)" },
  technology: { title: `(?:it|engineering|technology|systems) ${RANK}|${HEAD} (?:it|engineering|technology)|cto|cio|chief (?:technology|information) officer|(?:software )?(?:engineer|developer)`, area: "(?:engineering|IT)" },
  "people and hiring": { title: `(?:hr|human resources|people|talent|recruiting) ${RANK}|${HEAD} (?:hr|human resources|people|talent)|recruiter`, area: "(?:hr|human resources|recruiting)" },
  "sales and marketing": { title: `(?:sales|marketing|growth|content|brand) ${RANK}|${HEAD} (?:sales|marketing|growth)|cmo|cro|chief (?:marketing|revenue) officer|copywriter|marketer`, area: "(?:sales|marketing)" },
};
const AFTER = "(?!['’]s|-|\\w| by (?:training|trade))";
const THE = "(?:(?:the|an?|our|your|their) )?(?:(?:new|current|senior|regional|interim) )?";
const RULES = (Object.entries(JOBS) as [RoleGroup, { title: string; area: string }][]).map(([group, { title, area }]) => ({
  group, label: new RegExp(`^(?:${title})$`, "i"),
  said: [
    new RegExp(`\\bI(?:['’]m| am) (?:also )?${THE}(?:${title})${AFTER}`, "gi"),
    new RegExp(`\\bmy (?:role|title|job)(?: here)? is ${THE}(?:${title})${AFTER}`, "gi"),
    new RegExp(`\\bas ${THE}(?:${title}), I\\b`, "gi"),
    new RegExp(`\\bI(?:['’]m in charge of| am in charge of| run| lead| manage| oversee| head up) (?:the |our |all of )?(?:${area})(?=\\s*(?:[.,;!?]|$)| (?:here|for|at|and|team|department|side)\\b)`, "gi"),
  ],
}));
/** "If I'm the office manager" and "she thinks I'm the owner" say nothing about who is speaking. */
const NOT_SURE = /\b(?:if|when|once|until|unless|like|before|after|pretend|says?|said|thinks?|thought|wish|maybe|not|was|used to)\b[^.!?]*$/i;

export function roleGroupOf(said: readonly string[], label: string | null = null): RoleGroup | null {
  const found = new Set<RoleGroup>();
  const written = label && /[,(|]\s*([^,()|]+)\)?\s*$/.exec(label)?.[1]?.trim();
  for (const { group, label: whole, said: rules } of RULES) {
    if (written && whole.test(written)) found.add(group);
    for (const text of said) for (const rule of rules) for (const match of text.matchAll(rule)) {
      // "I run it" isn't a job, and "I run IT" is.
      if (group === "technology" && /\bit\b/i.test(match[0]) && !/\bIT\b/.test(match[0])) continue;
      if (!NOT_SURE.test(text.slice(0, match.index))) found.add(group);
    }
  }
  return found.size === 1 ? [...found][0]! : null;
}
/** A job written behind a name. It isn't part of the name. */
export const isJob = (text: string): boolean => RULES.some(({ label }) => label.test(text.trim()));
