// What to do with an article. Written rules, tried from top to bottom, so that
// anyone can follow them by hand: docs/reports.md has the same list in words.
// The first rule that fits decides. Every number in a reason is a fact with an
// ID, so the AI can word the same reason and can't touch the numbers.
import { addDays, formatDay } from "../../core/dates.ts";
import { formatValue } from "../format.ts";
import { moved } from "../usual.ts";
import { NEXT_PAGE } from "../reports/search.ts";
import type { Pair } from "../search/read.ts";

export const CONTENT_WEEKS = 12;
/** What needs work comes first. */
export const ACTIONS = ["refresh", "merge", "promote", "redirect", "remove", "keep"] as const;
export type Action = (typeof ACTIONS)[number];

export const RULES = {
  /** Google takes weeks to find a place for a new article. */
  newDays: 90,
  /** The same for one that was just changed. */
  changedDays: 56,
  /** A smaller fall comes and goes with the seasons. */
  loss: 0.3,
  /** Fewer clicks than this in the 12 weeks before can't show a fall. */
  clicksBefore: 20,
  /** Seen fewer times than this in 12 weeks, with no click in 24, an article isn't found. */
  viewsNobody: 50,
  visitsNobody: 30,
  viewsToPromote: 100,
  /** For merging, at least half of what an article is seen for has to be the search it shares. */
  sharedPart: 0.5,
};

export type Article = {
  url: string; path: string; title: string | null; publishedOn: string | null;
  /** The last change that its own website tells of. */
  changedOn: string | null;
  /** The earliest day we know it was there. */
  knownSince: string;
  linksIn: number | null;
  clicks: Pair; views: Pair; /** See SearchSum. */ least: Pair; unseen: Pair;
  place: number | null;
  /** From web analytics. null when it isn't among the pages that are counted one by one. */
  visits: number | null;
  /** The search without the company's name that it is seen for most. `part` is its share of the views. */
  main: { query: string; views: number; place: number; part: number } | null;
  /** A page of ours that does better for that same search. */
  rival: { path: string; clicks: number } | null;
};
export type Setting = {
  /** The last day that counts. */
  to: string;
  /** Are both periods there from start to end? */
  whole: boolean;
  hasViews: boolean;
  /** Does the source know every page, or only the searches someone follows? */
  knowsAll: boolean;
  /** What all articles together did, so that one isn't blamed for what happened to every one. At most 1. */
  trend: number;
};
export type Fact = { label: string; shown: string; direction?: "up" | "down" };
export type Verdict = { action: Action; /** With an ID in double braces for each fact. */ text: string; facts: Record<string, Fact> };

const count = (value: number) => formatValue(value, "count", null);
const clicks = (value: number) => `${count(value)} ${value === 1 ? "click" : "clicks"}`;
const place = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

/** The reason as code words it. */
export const wordsOf = ({ text, facts }: Pick<Verdict, "text" | "facts">): string => text.replace(/\{\{(f\d+)\}\}/g, (_all, id: string) => facts[id]!.shown);

export function decide(one: Article, { to, whole, hasViews, knowsAll, trend }: Setting): Verdict {
  const facts: Record<string, Fact> = {};
  const say = (label: string, shown: string, direction?: Fact["direction"]) => { const id = `f${Object.keys(facts).length + 1}`; facts[id] = { label, shown, ...(direction && { direction }) }; return `{{${id}}}`; };
  const verdict = (action: Action, text: string): Verdict => ({ action, text, facts });
  const [now, before] = one.clicks;
  const isAfter = (day: string | null, days: number): day is string => day !== null && day > addDays(to, -days);

  if (isAfter(one.publishedOn, RULES.newDays)) return verdict("keep", `It is new, from ${say("The day it was published", formatDay(one.publishedOn))}. Google needs about three months to find its place.`);
  if (!whole) return verdict("keep", "There aren't enough weeks of search numbers yet to judge it.");

  const nobody = knowsAll && hasViews && now + before + one.unseen[0] + one.unseen[1] === 0 && one.views[0] < RULES.viewsNobody && (one.visits ?? 0) < RULES.visitsNobody;
  if (nobody && isAfter(one.knownSince, RULES.newDays)) return verdict("keep", "Nobody finds it on Google, and we don't know yet how old it is. Judge it once it has been there for three months.");
  if (nobody) {
    const quiet = "Nobody came from Google in 24 weeks.";
    if (one.linksIn === 0) return verdict("remove", `${quiet} No other website links to it either, so nothing is lost.`);
    return verdict("redirect", one.linksIn === null ? `${quiet} Send its address on to a page about the same thing, in case others link to it.`
      : `${quiet} But ${say("Other websites that link to it", `${count(one.linksIn)} other ${one.linksIn === 1 ? "website links" : "websites link"}`)} to it, so send its address on to a page about the same thing.`);
  }

  if (one.rival && one.main && one.main.part >= RULES.sharedPart && now < one.rival.clicks) {
    return verdict("merge", `${say("A stronger page of the same website, seen for the same search", one.rival.path)} does better for the same search, "${say("The search they share", one.main.query)}": ${say("Clicks on that page in 12 weeks", clicks(one.rival.clicks))}, next to ${say("Clicks on this article in 12 weeks", clicks(now))} here. Move what is good over there, then send this address on to it.`);
  }

  const fell = before >= RULES.clicksBefore && one.least[0] <= before * trend * (1 - RULES.loss) && moved(...one.least) === "down";
  if (fell && isAfter(one.changedOn, RULES.changedDays)) return verdict("keep", `It lost clicks, and was changed on ${say("The day it was last changed", formatDay(one.changedOn))}. Give Google about two months to look again.`);
  if (fell) {
    const old = one.changedOn ?? one.publishedOn;
    const fall = `Clicks from Google fell from ${say("Clicks in the 12 weeks before", count(before))} to ${say("Clicks in the last 12 weeks", count(now), "down")} in 12 weeks.`;
    const since = old === null ? "" : ` It was last changed on ${say("The day it was last changed", formatDay(old))}.`;
    return verdict("refresh", `${fall}${since} Bring it up to date.`);
  }

  const { main } = one;
  if (main && main.place >= NEXT_PAGE.from && main.place < NEXT_PAGE.to && (!hasViews || main.views >= RULES.viewsToPromote)) {
    return verdict("promote", `It is at place ${say("Its average place for that search", place(main.place))} for "${say("The search it is seen for most", main.query)}"${hasViews ? `, seen ${say("Views for that search in 12 weeks", `${count(main.views)} times`)} in 12 weeks` : ""}. That is just below the first page, so link to it from your other pages.`);
  }

  if (now + before === 0 && !nobody) return verdict("keep", one.unseen[0] + one.unseen[1] > 0 || !knowsAll ? "It isn't among the pages we have search numbers for, so there is nothing to judge it by." : "It has views on Google and no clicks yet. That is too little to judge it by.");
  if (now + before < RULES.clicksBefore) return verdict("keep", `It had ${say("Clicks in 24 weeks", clicks(now + before))} in 24 weeks. That is too few to judge it by.`);
  return verdict("keep", `It does its work: ${say("Clicks in the last 12 weeks", clicks(now))} in 12 weeks, next to ${say("Clicks in the 12 weeks before", count(before))} before.`);
}
