// Takes customers' names out of text that leaves Groundroot: behind a private
// link, and in Slack. A name can hide in a campaign, a logged change or a quote,
// so every name in the database that turns up in the text is looked for, not
// only those the review is about. When in doubt it hides too much.
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/index.ts";

export type Mask = (text: string) => string;
export const HIDDEN = "a customer";

/** Words that many company names share. Alone they name nobody, but the whole name is still hidden. */
export const ORDINARY = new Set(`a about above account accounting ads advisors agency all alliance america american an and animal are art arts associates at auto bakery bank bar beauty best big black blue book books bright build builders building business by campaign campaigns capital car care cat center centers central centre church city clean cleaning clear clinic clinics club co coast coffee college communications community company construction consulting contact control corp corporation cost council creative customer customers dance data day dental dentist dentistry dermatology design digital direct dog down east education electric email energy engineering event events express eye family farm farms fast finance financial fire first fitness food foods for foundation free fresh from fund garden general global gmbh gold good google great green group growth gym hair hall health healthcare heart help high hill hills holdings home homes hospital hotel house housing in inc industrial industries institute insurance interactive international investments is it kids kitchen lab laboratory labs lake land law legal liberty life light limited line link linkedin little living llc llp local logistics ltd main management manager managers manufacturing market marketing media medical medicine men mental metro modern more mountain music national natural network networks new news no north now of office on one online open or organic orthopedics other our out over paid park partner partners parts pediatric pediatrics people pet pets pharmacy photo physical place plan plus point power practice premier press price prime print pro product products professional project properties property public quality radio real recruiting red referral rehab rehabilitation repair research resort resources restaurant retail river road royal safe safety salon school science sea search security senior service services shop silver site sky smart social society software solar solutions south spa space sport sports spring stadium staffing star station store street studio studios style summit sun supply support surgery surgical system systems team tech technologies technology that the therapy time to together top total town toys trade trading training transport travel tree trust union united university up urban urgent us valley value veterinary view village vision war water wealth web webinar website wellness west white wine women women's wood work works world yoga you young your youth january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday`.split(" "));

const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu;
export const wordsIn = (text: string): string[] => (text.normalize("NFC").match(WORD) ?? []).map((word) => word.replace(/['’]s$/i, ""));
/** Without accents, capitals and marks, so "Café-Süd" and "cafe sud" are one name. */
export const bare = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** One letter with or without its accent, written as one sign or as two. */
export const letters = (word: string): string => [...bare(word)].map((sign) => `${escape(sign)}\\p{M}*`).join("");
const ADDRESS = /[^\s@<>()"“”]+@[^\s@<>()"“”]+|(?:https?:\/\/)?(?<![\p{L}\p{N}])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?:\/[^\s"“”]*)?/giu;

/** Which rows can hold one of these words. It lets too many through, never too few. */
export function mayHold(present: readonly string[]): (column: string) => SQL {
  // SQLite only knows the capitals of A to Z, so each word goes in every way it may be stored. Its first letters are enough: the exact work is done below.
  const starts = [...new Set(present.flatMap((word) => { const [first = ""] = word.match(/^.{1,4}/u) ?? []; const plain = bare(first); return [first, first.toLowerCase(), first.toUpperCase(), plain].flatMap((way) => [way.normalize("NFC").toLowerCase(), way.normalize("NFD").toLowerCase(), way]); }))].filter((word) => word.length >= 2);
  const like = JSON.stringify(starts);
  // Names with letters beyond A to Z are all read, because SQLite can't compare them without their accents.
  return (column) => sql`(exists (select 1 from json_each(${like}) w where instr(lower(${sql.raw(column)}), w.value) > 0) or ${sql.raw(column)} glob ${"*[^ -~]*"})`;
}

/** `kept` are names that may stay: the workspace's own, and its competitors'. */
export async function makeMask(db: Db, texts: readonly string[], kept: readonly string[]): Promise<Mask> {
  const present = [...new Set(texts.flatMap(wordsIn))];
  const matches = mayHold(present);
  const [firms, people] = await Promise.all([
    db.all<{ name: string; domain: string | null }>(sql`select distinct name, domain from companies where ${matches("name")} or (domain is not null and ${matches("domain")})`),
    db.all<{ name: string }>(sql`select name from people where name is not null and ${matches("name")}
      union select speaker_ref from utterances u where not exists (select 1 from people p where p.id = u.speaker_ref) and ${matches("speaker_ref")}`),
  ]);
  const keep = new Set(kept.map((name) => bare(name.trim())));
  const keepWords = new Set(kept.flatMap(wordsIn).map(bare));
  const inText = new Set(present.map(bare));

  const patterns = new Map<string, { pattern: string; instead: string }>();
  const add = (words: readonly string[], instead: string) => {
    if (words.length === 0) return;
    patterns.set(words.map(bare).join(" "), { pattern: words.map((word) => `${letters(word)}(?:['’]s)?`).join("[\\s\\p{P}\\p{S}]*"), instead });
  };
  for (const { name, domain } of firms) {
    if (keep.has(bare(name.trim()))) continue;
    const words = wordsIn(name);
    add(words, HIDDEN);
    // One telling word of a name is enough to know who it is.
    for (const word of [...words, ...(domain ? [domain.split(".")[0]!] : [])]) if (word.length >= 3 && inText.has(bare(word)) && !ORDINARY.has(bare(word)) && !keepWords.has(bare(word)) && !/^\d+$/.test(word)) add([word], HIDDEN);
  }
  for (const { name } of people) {
    const words = wordsIn(name);
    if (words.length > 1 || (words[0] && !ORDINARY.has(bare(words[0])))) add(words, "someone");
    const last = words.at(-1);
    if (words.length > 1 && last && last.length >= 4 && !ORDINARY.has(bare(last)) && !keepWords.has(bare(last))) add([last], "someone");
  }
  const list = [...patterns.values()].sort((a, b) => b.pattern.length - a.pattern.length);
  const rules = list.map(({ pattern, instead }) => ({ rule: new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:the|an?) )?${pattern}(?![\\p{L}\\p{M}\\p{N}])`, "giu"), instead }));
  return (text) => rules.reduce((left, { rule, instead }) => left.replace(rule, instead), text.normalize("NFKD").replace(ADDRESS, "[address]")).normalize("NFC");
}
