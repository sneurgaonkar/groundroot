// Takes people's names out of a quote, so that it can go into copy. Three ways
// to know a name: who was on the call and who works on either side, which also
// covers first names alone; everyone else in the database, by their full name;
// and names that the AI read in the line, which code only believes when they
// stand there with a capital. When in doubt it takes out too much.
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { bare, letters, mayHold, ORDINARY, wordsIn } from "../review/mask.ts";
import { isJob } from "./roles.ts";

export const NAME = "[name]";
export type Known = { /** On the call, or at one of the two companies. */ near: string[]; /** Anyone else we know. */ far: string[]; /** Your own name and your competitors'. */ kept: string[] };

/** What a recorder writes when it doesn't know a name. */
const NOBODY = new Set("speaker unknown customer caller agent host guest rep sales support team user someone removed".split(" "));
const TITLES = new Set("dr mr mrs ms ceo cfo coo cto cio cmo cro vp phd md".split(" "));
/** First names that are words too. At the start of a sentence they are left alone. */
const ALSO_WORDS = new Set("ally amber angel autumn bill brook carol cash chase christian crystal daisy dawn dean dot drew earnest eve faith frank gene grace grant guy hazel heather holly hope hunter iris ivy jack jade jay jewel joy lane lily mark mason max melody miles olive pat pearl penny pierce ray reed rich rob robin rose ruby sandy scarlet skip sky sterling stone sue summer victor violet wade ward will woody".split(" "));
const MONTHS = new Set("april may june august january march july september october november december".split(" "));
const TIME_BEFORE = /\b(?:in|by|until|till|since|from|before|after|of|for|next|last|this|early|mid|late|and|to|through)\s+$/i;
const STARTS = /(?:^|[.!?:]["'”’)]*\s+|["“(])$/;
const isAlsoWord = (word: string) => ORDINARY.has(word) || ALSO_WORDS.has(word);

/** The words of a name, without a job behind it: "Bram Tallowell, Office Manager" is Bram Tallowell. */
function nameWords(written: string): string[] {
  const [first = "", ...rest] = written.split(/\s*[,(|)]\s*/).filter(Boolean);
  // "Tallowell, Bram"
  const whole = rest.length === 1 && wordsIn(rest[0]!).length === 1 && !isJob(rest[0]!) ? `${rest[0]} ${first}` : first;
  const words = wordsIn(whole).filter((word) => !TITLES.has(bare(word)) && !/^\d+$/.test(word));
  return words.some((word) => NOBODY.has(bare(word))) ? [] : words;
}

export type TakeNames = (text: string, read?: readonly string[]) => string;

export function nameTaker({ near, far, kept }: Known): TakeNames {
  const keep = new Set(kept.flatMap(wordsIn).map(bare));
  const known = new Map<string, string[]>();
  const add = (words: string[], alone: boolean) => {
    if (words.length === 0) return;
    if (words.length > 1) {
      known.set(words.map(bare).join(" "), words);
      known.set(bare(`${words[0]} ${words.at(-1)}`), [words[0]!, words.at(-1)!]);
    }
    if (alone) for (const word of [words[0]!, words.at(-1)!]) if (bare(word).length > 1 && !keep.has(bare(word))) known.set(bare(word), [word]);
  };
  for (const name of near) add(nameWords(name), true);
  for (const name of far) add(nameWords(name), false);

  return (text, read = []) => {
    const here = new Set(wordsIn(text).map(bare));
    const names = new Map([...known].filter(([, words]) => words.every((word) => here.has(bare(word)))));
    // A whole sentence isn't a name, whatever the AI says, and neither is a competitor.
    for (const name of read) {
      const words = wordsIn(name);
      if (words.length > 0 && words.length <= 3 && words.every((word) => /^\p{Lu}/u.test(word) && !keep.has(bare(word)) && bare(word).length > 1)) names.set(words.map(bare).join(" "), words);
    }
    let left = text.normalize("NFD");
    let taken = false;
    for (const words of [...names.values()].sort((a, b) => b.length - a.length || b[0]!.length - a[0]!.length)) {
      const rule = new RegExp(`(?<![\\p{L}\\p{N}\\[])${words.map(letters).join("[\\s\\p{P}]+(?:\\p{Lu}\\p{M}*\\.?\\s+)?")}(?![\\p{L}\\p{M}\\p{N}\\]])`, "giu");
      left = left.replace(rule, (found, ...rest) => {
        const before = left.slice(0, rest.find((one) => typeof one === "number") as number);
        const word = bare(words[0]!);
        if (!/^\p{Lu}/u.test(found) && (words.length === 1 || words.some((one) => isAlsoWord(bare(one))))) return found;
        if (words.length === 1 && isAlsoWord(word) && STARTS.test(before)) return found;
        if (words.length === 1 && MONTHS.has(word) && TIME_BEFORE.test(before)) return found;
        taken = true;
        return NAME;
      });
    }
    return taken ? left.replace(/\[name\](?:\s+\[name\])+/g, NAME).normalize("NFC") : text;
  };
}

/** Everyone who could be named in these texts. `ids` are calls, lines or quotes. `everyone` also looks through the whole CRM, which takes longer. */
export async function namesFor(db: Db, texts: readonly string[], { ids, companies, everyone }: { ids: readonly string[]; companies: readonly string[]; everyone: boolean }): Promise<Known> {
  const list = JSON.stringify(ids);
  const calls = sql`(select value from json_each(${list}) union select call_id from utterances where id in (select value from json_each(${list})) union select call_id from quotes where call_id is not null and id in (select value from json_each(${list})))`;
  const holds = mayHold([...new Set(texts.flatMap(wordsIn))].filter((word) => /^\p{Lu}/u.test(word)));
  const [near, others] = await Promise.all([
    db.all<{ name: string | null }>(sql`with their_calls as materialized ${calls}
      select p.name from people p where p.name is not null and (p.is_internal = 1 or p.company_id in (select value from json_each(${JSON.stringify(companies)})) or p.id in (select speaker_ref from utterances where call_id in their_calls))
      union select u.speaker_ref from utterances u where u.call_id in their_calls and not exists (select 1 from people p where p.id = u.speaker_ref)
      union select name from user union select name from owners`),
    db.all<{ name: string; kept: number }>(sql`select name, 1 as kept from workspace
      union select json_extract(value_json, '$.name'), 1 from facts where type = 'competitor' and json_extract(value_json, '$.name') is not null
      ${everyone ? sql`union select name, 0 from people where name is not null and ${holds("name")}` : sql``}`),
  ]);
  const names = (kept: number) => others.filter((one) => one.kept === kept).map(({ name }) => String(name));
  return { near: near.flatMap(({ name }) => name ?? []), far: names(0), kept: names(1) };
}
