// "What I looked at": the pages behind an answer, also when nothing was found
// on them. Made from the lookups each time it is shown, so a page that is closed
// to someone by now isn't named.
import { isOpen, type Page } from "../core/page-list.ts";
import type { Workspace } from "../core/module.ts";
import { CATALOG } from "../metrics/definitions.ts";
import { numberLink, spanOf, type Lookup } from "./lookups.ts";

export type Looked = { what: string; link: string | null };
type Clock = { now: Date; workspace: Workspace };

/** The page a lookup reads from, and what it looked for there. A new kind of lookup, such as a report, gets its line here. */
function placeOf(clock: Clock, lookup: Lookup): { link: string; what: string } | null {
  switch (lookup.kind) {
    case "metric": return { link: numberLink(lookup.metric, spanOf(clock, lookup.when)), what: titleOf(lookup.metric) };
    case "trend": return { link: `/m/numbers?${new URLSearchParams({ metric: lookup.metric })}`, what: `${titleOf(lookup.metric)}, week by week` };
    case "bridge": { const { from, to } = spanOf(clock, lookup.when); return { link: `/m/numbers?${new URLSearchParams({ from, to })}#bridge`, what: "how the pipeline changed" }; }
    case "words": return { link: "/m/voices", what: `what customers said about ${lookup.topic ?? named(lookup.phrases)}` };
    case "fact": return { link: "/m/brain", what: `approved facts${lookup.text ? ` about ${named([lookup.text])}` : lookup.type ? ` of the kind ${lookup.type.replaceAll("_", " ")}` : ""}` };
    case "company": return { link: "/m/accounts", what: lookup.text };
    case "campaign": return { link: "/m/campaigns", what: lookup.text ?? "all campaigns" };
    case "changes": case "page": return null;
  }
}
const titleOf = (metric: keyof typeof CATALOG) => CATALOG[metric]?.title ?? "a number";
const named = (words: readonly string[]) => new Intl.ListFormat("en-US", { type: "disjunction" }).format(words.map((word) => `"${word}"`));

export function lookedAt(clock: Clock, pages: readonly Page[], lookups: readonly Lookup[]): Looked[] {
  const all = lookups.flatMap((lookup): Looked[] => {
    if (lookup.kind === "page") return [{ what: "The list of pages", link: null }];
    const place = placeOf(clock, lookup);
    if (!place || !isOpen(pages, place.link)) return [];
    const { title } = pages.find((page) => isOpen([page], place.link))!;
    return [{ what: `${title}: ${place.what}`, link: place.link }];
  });
  return all.filter((one, i) => all.findIndex((other) => other.what === one.what && other.link === one.link) === i);
}
