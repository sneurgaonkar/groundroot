// The sample company's website as its own page list and Google Search know it:
// 40 articles and a few other pages. Week by week, the clicks on all pages add
// up to the clicks by day that generate.ts made.
import { addDays } from "./dates.ts";

export const HOME = "https://quillmere.example";
type Story = {
  slug: string; title: string; query: string;
  /** Place in the results, and how often it is seen in a week. */
  place: number; seen: number;
  /** Clicks a week: at first, in the last 12 weeks, and in the last four if those differ. "daily" takes the search's own numbers by day. */
  clicks: [number, number, number?] | "daily" | "rare";
  /** Days before the last whole week ends. */
  published: number; changed?: number; words: number; links: number;
};
const one = (slug: string, title: string, query: string, place: number, seen: number, clicks: Story["clicks"], published: number, words: number, links: number, changed?: number): Story => ({ slug, title, query, place, seen, clicks, published, words, links, changed });

/** What each of them needs is in report-key.ts, and nowhere else. */
export const ARTICLES: Story[] = [
  one("shift-planner-template", "A shift planner template for clinics", "medical office schedule template", 3.8, 0, "daily", 610, 900, 41, 130),
  one("nurse-shift-planner", "How to plan nurse shifts", "nurse shift planner", 4.4, 0, "daily", 540, 1_400, 26, 160),
  one("covering-sick-days", "Covering sick days without calling everyone", "how to cover sick days", 3.6, 1_400, [60, 60], 480, 1_250, 33, 110),
  one("overtime-rules-for-nurses", "Overtime rules for nurses", "nurse overtime rules", 4.6, 1_500, [22, 22], 455, 1_800, 19),
  one("on-call-schedules", "On-call schedules that people accept", "on call schedule clinic", 4.9, 520, [22, 22, 45], 400, 1_100, 12),
  one("self-scheduling", "Self-scheduling for nurses", "self scheduling nurses", 4.2, 520, [23, 23], 430, 1_300, 17, 190),
  one("split-shifts", "Split shifts in a small clinic", "split shift schedule", 5.1, 520, [21, 21], 390, 950, 8),
  one("float-pool", "Running a float pool", "float pool nursing", 4.7, 520, [22, 22], 365, 1_050, 9),

  one("holiday-coverage", "Holiday coverage in a clinic", "holiday staffing clinic", 6.4, 480, [16, 10, 3], 720, 800, 6),
  one("shift-handover", "A better shift handover", "nurse shift handover", 7.2, 420, [16, 6], 690, 760, 11, 600),
  one("part-time-nurses", "Scheduling part-time nurses", "part time nurse schedule", 6.8, 430, [17, 6], 655, 700, 4),
  one("weekend-rotation", "A fair weekend rotation", "weekend rotation schedule", 8.1, 440, [15, 6], 640, 820, 7),
  one("clinic-opening-hours", "Choosing clinic opening hours", "clinic opening hours planning", 9.2, 410, [16, 5], 830, 600, 3, 700),
  one("staffing-ratios", "Staffing ratios explained", "nurse staffing ratios clinic", 7.7, 450, [18, 7], 600, 1_500, 22),

  one("time-off-requests", "Handling time-off requests", "time off request nurses", 6.1, 400, [14, 6], 560, 900, 5, 20),
  one("lunch-breaks", "Planning lunch breaks", "lunch break coverage clinic", 6.6, 390, [14, 6], 520, 650, 2, 40),

  one("sick-day-checklist", "A checklist for sick days", "how to cover sick days", 8.4, 420, [4, 4], 700, 400, 2),
  one("on-call-basics", "On-call basics", "on call schedule clinic", 9.1, 190, [3, 3], 760, 350, 1),
  one("let-nurses-pick-shifts", "Let nurses pick their shifts", "self scheduling nurses", 9.6, 200, [3, 3], 740, 420, 0),
  one("what-is-a-split-shift", "What is a split shift?", "split shift schedule", 8.8, 190, [3, 3], 805, 300, 3),
  one("float-nurses", "Working with float nurses", "float pool nursing", 9.9, 195, [3, 3], 770, 450, 1),

  one("rota-software-checklist", "What to look for in scheduling software", "clinic scheduling software checklist", 11.2, 310, [3, 3], 300, 1_200, 4),
  one("staff-shortage", "Getting through a staff shortage", "clinic staff shortage", 12.6, 280, [3, 3], 330, 1_100, 6),
  one("new-hire-schedule", "A schedule for new hires", "new nurse orientation schedule", 13.4, 240, [3, 3], 280, 980, 3),
  one("reduce-no-shows", "Fewer missed shifts", "staff no show policy", 14.8, 230, [3, 3], 260, 870, 2),
  one("two-location-scheduling", "Scheduling for more than one location", "multi location staff scheduling", 16.3, 260, [3, 3], 245, 1_350, 5),
  one("text-message-shift-swaps", "Shift swaps by text message", "shift swap by text", 18.9, 210, [3, 3], 230, 720, 1),

  one("flu-season-staffing", "Staffing for flu season", "flu season staffing plan", 9.4, 230, [0, 5], 80, 1_000, 2),
  one("ten-hour-shifts", "Are ten-hour shifts worth it?", "10 hour nursing shifts", 9.8, 240, [0, 5], 50, 1_150, 1),
  one("front-desk-coverage", "Front desk coverage", "front desk coverage medical office", 10.1, 240, [0, 5], 25, 800, 0),
  one("scheduling-for-pediatrics", "Scheduling a pediatric clinic", "pediatric clinic staffing", 9.9, 220, [0, 4], 10, 900, 0),

  one("schedule-color-codes", "Color codes for a schedule", "schedule color coding", 6.2, 7, "rare", 420, 500, 1),
  one("printing-the-schedule", "Printing the schedule", "print staff schedule", 7.4, 7, "rare", 470, 380, 0),

  one("our-booth-in-denver", "Visit our booth in Denver", "clinic staffing event denver", 47, 1, [0, 0], 640, 250, 3),
  one("shift-app-roundup", "A roundup of shift apps", "shift app roundup", 62, 2, [0, 0], 900, 600, 12),
  one("webinar-recording-spring", "The recording of our spring webinar", "clinic scheduling webinar recording", 55, 1, [0, 0], 600, 200, 1),
  one("scheduling-survey", "Our scheduling survey", "clinic scheduling survey results", 39, 2, [0, 0], 780, 700, 5),
  one("welcome-to-our-blog", "Welcome to our blog", "quill blog welcome", 71, 1, [0, 0], 950, 150, 0),
  one("office-move", "We moved offices", "quill office move", 80, 1, [0, 0], 880, 120, 0),
  one("old-release-notes", "Release notes from two years ago", "shift release notes archive", 66, 1, [0, 0], 860, 300, 0),
];
const PAGES: [path: string, title: string, words: number][] = [["/", "Staff scheduling for clinics", 600], ["/pricing", "Pricing", 450], ["/scheduling", "Clinic staff scheduling", 700], ["/clinics", "For clinic managers", 500], ["/customers", "Customers", 800], ["/whats-new", "What's new", 1_200]];

/**
 * Pages for each specialty, launched in three waves of six, a week apart. Each has what Google says of it.
 * The later a wave, the more alike its pages are, and the fewer Google keeps: what the group's report should show.
 */
export const LAUNCHED_WEEKS_AGO = 6;
const LAUNCHES: [specialty: string, state: string][][] = [
  [["Dental clinics", "indexed"], ["Eye clinics", "indexed"], ["Skin clinics", "indexed"], ["Physical therapy", "indexed"], ["Urgent care", "indexed"], ["Family medicine", "seen"]],
  [["Heart clinics", "indexed"], ["Sleep clinics", "indexed"], ["Allergy clinics", "indexed"], ["Pain clinics", "indexed"], ["Foot clinics", "seen"], ["Hearing clinics", "waiting"]],
  [["Travel clinics", "indexed"], ["Vein clinics", "indexed"], ["Fertility clinics", "seen"], ["Infusion centers", "waiting"], ["Dialysis centers", "unknown"], ["Weight clinics", "blocked"]],
];
type Special = { path: string; title: string; words: number; kind: "page"; published: number; changed: undefined; links: number; state: string; wave: number };
const SPECIALS: Special[] = LAUNCHES.flatMap((list, wave) => list.map(([name, state]) => ({
  path: `/for/${name.toLowerCase().replaceAll(" ", "-")}`, title: `Scheduling for ${name.toLowerCase()}`, words: 420, kind: "page", published: (LAUNCHED_WEEKS_AGO - wave) * 7 - 1, changed: undefined, links: 0, state, wave,
})));
/** Clicks and views in one week, `age` whole weeks after the first. Google starts slowly. */
const specialWeek = ({ state, wave }: Special, age: number): [clicks: number, seen: number, place: number] =>
  state !== "indexed" ? [0, 0, 0] : age === 0 ? [wave === 0 ? 1 : 0, 12 - wave * 4, 14] : [wave === 0 ? 2 : wave === 1 ? 1 + (age % 2) : age % 2, 48 - wave * 14, 11 + wave];

type Daily = { day: string; metric: string; dimensionsJson: Record<string, string>; value: number };
type Time = (day: number, minutes: number) => Date;
type Row = { id: string; sourceId: string; weekStart: string; page: string; query: string; isBrand: boolean; clicks: number; impressions: number; position: number; isFinal: boolean };

export function addArticles({ weeks, sourceId, today, dayText, time, daily, steady }: { weeks: number; sourceId: string; today: string; dayText: (day: number) => string; time: Time; daily: readonly Daily[]; steady: (value: number, week: number, shift: number) => number }) {
  const lastDay = weeks * 7 - 1;
  const ago = (days: number) => addDays(dayText(lastDay), -days);
  const sitePages = [...ARTICLES.map((story) => ({ path: `/guides/${story.slug}`, kind: "article", state: null, ...story })), ...PAGES.map(([path, title, words]) => ({ path, title, words, kind: "page", published: null, changed: undefined, links: null, state: null })), { path: "/calculator", title: "Staffing cost calculator", words: 260, kind: "page", published: 69, changed: undefined, links: 2, state: null }, ...SPECIALS].map((page, i) => ({
    id: `smp_site_${String(i + 1).padStart(3, "0")}`, url: HOME + page.path, title: page.title, kind: page.kind, words: page.words,
    publishedOn: page.published === null ? null : ago(page.published), changedOn: page.changed === undefined ? null : ago(page.changed),
    firstSeenAt: time(0, 6 * 60), lastSeenAt: time(lastDay, 6 * 60), linksIn: page.links, linksOn: page.links === null ? null : ago(10), indexState: page.state, indexCheckedAt: page.state === null ? null : time(lastDay, 6 * 60),
  }));

  const byDay = new Map<string, number>();
  for (const { day, metric, dimensionsJson: { query }, value } of daily) if (metric === "search_clicks" || metric === "search_impressions") byDay.set(`${day} ${metric} ${query}`, value);
  const heads = [...new Set(daily.filter((row) => row.metric === "search_clicks").map((row) => row.dimensionsJson.query!))];
  const searchRows: Row[] = [];
  for (let week = 1; week <= weeks; week++) {
    const start = (week - 1) * 7;
    const sum = (metric: string, query: string) => Array.from({ length: 7 }, (_, n) => byDay.get(`${dayText(start + n)} ${metric} ${query}`) ?? 0).reduce((a, b) => a + b, 0);
    const isFinal = addDays(dayText(start + 6), 3) <= today;
    const pages = new Map<string, [clicks: number, seen: number, place: number]>(), queries = new Map<string, [number, number, number]>();
    const put = (page: string, query: string, [clicks, impressions, position]: [number, number, number]) => {
      if (impressions > 0) searchRows.push({ id: `smp_search_${String(searchRows.length + 1).padStart(5, "0")}`, sourceId, weekStart: dayText(start), page: page && HOME + page, query, isBrand: query.includes("quillmere"), clicks, impressions, position: Math.round(position * 100) / 100, isFinal });
    };
    const add = (to: typeof pages, key: string, [clicks, seen, place]: [number, number, number]) => { const [c, s, p] = to.get(key) ?? [0, 0, 0]; to.set(key, [c + clicks, s + seen, s + seen === 0 ? 0 : (p * s + place * seen) / (s + seen)]); };

    ARTICLES.forEach((story, n) => {
      const { slug, query, place, seen, clicks, published } = story;
      if (published > lastDay - (start + 6)) {
        const page = `/guides/${slug}`;
        const level = clicks === "daily" || clicks === "rare" ? 0 : week > weeks - 4 ? clicks[2] ?? clicks[1] : week > weeks - 12 ? clicks[1] : clicks[0];
        const all = clicks === "daily" ? sum("search_clicks", query) : clicks === "rare" ? Number(week % 3 === 0) : Math.round(steady(level, week, n));
        const views = clicks === "daily" ? sum("search_impressions", query) : Math.round(steady(seen, week, n + 3));
        // Google names the search for most clicks, and not for the rare ones.
        const named: [number, number, number] = clicks === "daily" ? [all, views, place] : [all - Math.floor(all / 5), views, place + (week % 3) / 10];
        add(pages, page, clicks === "daily" ? named : [all, Math.round(views * 1.2), place + (week % 3) / 10]);
        add(queries, query, named);
        put(page, query, named);
      }
    });
    for (const special of SPECIALS) { const age = week - (weeks - Math.floor(special.published / 7)); if (age >= 0) add(pages, special.path, specialWeek(special, age)); }
    if (weeks - week < 10) add(pages, "/calculator", [2, 60, 9.4]);
    // The searches that the numbers by day name. What isn't an article's goes to the pages that sell.
    for (const query of heads.filter((name) => !name.startsWith("All other"))) {
      const found: [number, number, number] = [sum("search_clicks", query), sum("search_impressions", query), query.includes("quillmere") ? 1.1 : 5.3];
      const page = ARTICLES.some((story) => story.query === query) ? null : query.includes("quillmere") ? "/" : "/scheduling";
      if (page) { add(pages, page, found); add(queries, query, found); put(page, query, found); }
    }
    const total = heads.reduce((all, query) => all + sum("search_clicks", query), 0);
    const rest = total - [...pages.values()].reduce((all, [clicks]) => all + clicks, 0);
    add(pages, "/pricing", [Math.floor(rest / 4), rest * 3, 6.5]);
    add(pages, "/scheduling", [rest - Math.floor(rest / 4), rest * 9, 7.5]);
    for (const [page, numbers] of pages) put(page, "", numbers);
    for (const [query, numbers] of queries) put("", query, numbers);
  }
  // The rule asked for more pages in the index than there are. The clicks are enough.
  const pageGroups = [{ id: "smp_group_1", name: "Pages for each specialty", pattern: "/for/", urlsJson: null, launchedOn: ago(LAUNCHED_WEEKS_AGO * 7 - 1), ruleJson: { weeks: 4, indexed: 70, clicks: 40 }, decision: null, decidedBy: null, decidedAt: null, createdBy: null }];
  return { sitePages, searchRows, pageGroups };
}
