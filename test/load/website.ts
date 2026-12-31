// The made-up company's website: its pages, what Google said about them for 26
// weeks at the most the app keeps, and the links that were suggested between them.
import { SEARCH_CAPS, SEARCH_WEEKS } from "../../src/connectors/searches.ts";
import { INDEX_STATES } from "../../src/core/api/groups.ts";
import { PER_PAGE, PER_ROUND, PER_TARGET } from "../../src/core/api/links.ts";
import { idFrom } from "../../src/core/ids.ts";
import { pathOf, searchFor, SITE } from "./days.ts";
import { DAY, dayOf, idOf, pick, say, spread, THINGS, word, type Insert } from "./made-up.ts";

export const pageTitle = (n: number): string => `${pick(["How to plan", "A guide to", "What to know about", "Ten questions about"], Math.floor(n / 10))} ${pick(THINGS, n)}: ${word(n)} ${n}`;

export async function fillWebsite(insert: Insert, pages: number, now: number): Promise<void> {
  const addPage = insert("site_pages", "id updated_at url title kind published_on changed_on words first_seen_at last_seen_at links_in links_on index_state index_checked_at");
  for (let n = 0; n < pages; n++) {
    const published = now - (20 + spread(n, 900)) * DAY;
    addPage(idOf("page", n), now - (n % 28) * DAY, SITE + pathOf(n), pageTitle(n), pathOf(n).startsWith("/features") || n === 0 ? "page" : "article", dayOf(published), n % 3 === 0 ? dayOf(published + spread(n, 20) * DAY) : null, 400 + spread(n, 2_000), Math.round(Math.max(published, now - 730 * DAY)), now - DAY / 2, spread(n, 30), dayOf(now - 20 * DAY), n % 4 === 0 ? pick(INDEX_STATES, n) : null, n % 4 === 0 ? now - (n % 14) * DAY : null);
  }

  const addSearch = insert("search_rows", "id source_id week_start page query is_brand clicks impressions position is_final");
  const monday = now - ((new Date(now).getUTCDay() + 6) % 7) * DAY;
  let n = 0;
  for (let back = 0; back < SEARCH_WEEKS; back++) {
    const week = dayOf(monday - back * 7 * DAY);
    // Google counts by address. A tenth of what counts most is another page or search each week.
    const add = (page: string, query: string, i: number) => {
      const place = 1 + spread(i, 300, back % 3) / 10, views = 20 + Math.floor(40_000 / (i + 5)) + spread(i, 60, back);
      addSearch(idOf("search", n++), "search_console", week, page, query, /^harbor lane/.test(query) ? 1 : 0, Math.floor(views / (place * 3 + 2)), views, place, back === 0 ? 0 : 1);
    };
    const of = (i: number, cap: number) => (i < cap * 0.9 ? i : i + back * Math.floor(cap / 10));
    for (let i = 0; i < SEARCH_CAPS.pages; i++) { const at = of(i, SEARCH_CAPS.pages); add(SITE + pathOf(at < 900 ? at : 900 + ((at - 900) % (pages - 900))), "", i); }
    for (let i = 0; i < SEARCH_CAPS.searches; i++) add("", searchFor(of(i, SEARCH_CAPS.searches)), i);
    // Every fourth search leads to two of the company's pages.
    for (let i = 0; i < SEARCH_CAPS.pairs; i++) { const at = of(i, SEARCH_CAPS.pairs); add(SITE + pathOf((at * 3 + (at % 4 === 3 ? 1 : 0)) % pages), searchFor(at % 4 === 3 ? at - 1 : at), i); }
  }

  const addGroup = insert("page_groups", "id name pattern urls_json launched_on rule_json decision");
  for (let i = 0; i < 20; i++) addGroup(idOf("group", i), `Launch ${word(i)}`, i % 2 === 0 ? pick(["/guides/", "/blog/", "/features/", "/guides/the-"], i / 2) : null, i % 2 === 0 ? null : JSON.stringify(Array.from({ length: 200 }, (_, at) => SITE + pathOf(i * 50 + at))), dayOf(now - (20 + i * 9) * DAY), JSON.stringify({ weeks: 8, indexed: 70, clicks: 100 }), i > 12 ? "continue" : null);

  // As many as the rules let stand: three on a page, five to one page.
  const addLink = insert("link_suggestions", "id from_url to_url phrase sentence status decided_at");
  const most = pages * Math.min(PER_PAGE, PER_TARGET);
  const ways = [1, 7, 19].slice(0, PER_PAGE);
  for (let i = 0; i < most; i++) {
    const from = i % pages, to = (from + ways[Math.floor(i / pages)]!) % pages, status = i % 6 === 0 ? "open" : i % 6 === 1 ? "rejected" : "approved";
    addLink(idOf("link", i), SITE + pathOf(from), SITE + pathOf(to), pick(THINGS, to), say(i), status, status === "open" ? null : now - spread(i, 700) * DAY);
  }
  const addNote = insert("outputs", "id updated_at module kind subject_ref body_json sources_json status");
  addNote("links_round", now - 20 * DAY, "links", "links_round", null, JSON.stringify({ startedAt: new Date(now - 20 * DAY).toISOString() }), "[]", "approved");
  // The last round of 200 pages is half done, so tonight has pages to look at.
  for (let i = 0; i < pages; i++) addNote(await idFrom("links_", SITE + pathOf(i)), i < PER_ROUND / 2 ? now - 10 * DAY : now - (60 + (i % 200)) * DAY, "links", "links_page", SITE + pathOf(i), JSON.stringify({ state: "ok", cut: false, live: [], gone: [] }), "[]", "approved");
  addNote("site_read", now - DAY / 2, "site", "site_read", SITE, JSON.stringify({ website: SITE, state: "ok", at: new Date(now - DAY / 2).toISOString(), listed: pages, complete: true, leftOut: [] }), "[]", "approved");
}
