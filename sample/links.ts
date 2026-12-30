// Places for internal links on the sample company's website, which is made up.
// Each phrase stands word for word in its sentence. See LINKS_KEY in answer-key.ts.
import type { linkSuggestions } from "../src/db/schema.ts";

const SITE = "https://quillmere.example";
type Place = readonly [from: string, to: string, phrase: string, sentence: string, status: "open" | "approved" | "rejected"];
export const PLACES: readonly Place[] = [
  ["/guides/covering-sick-days", "/guides/on-call-schedules", "on-call schedule", "A fair on-call schedule means that nobody has to be talked into coming in on a free day.", "open"],
  ["/guides/covering-sick-days", "/guides/float-pool", "small float pool", "Clinics with more than one location often keep a small float pool for weeks like this.", "open"],
  ["/guides/nurse-shift-planner", "/guides/overtime-rules-for-nurses", "overtime rules", "Before you publish the plan, check it against the overtime rules in your state.", "open"],
  ["/guides/nurse-shift-planner", "/guides/self-scheduling", "let nurses pick their own shifts", "Some managers let nurses pick their own shifts and only step in when a day stays open.", "approved"],
  ["/guides/split-shifts", "/pricing", "price of a second shift", "Compare that with the price of a second shift on the same day.", "rejected"],
];
export const linksFor = (at: Date): (typeof linkSuggestions.$inferInsert)[] => PLACES.map(([from, to, phrase, sentence, status], i) => ({
  id: `smp_link_${i + 1}`, fromUrl: SITE + from, toUrl: SITE + to, phrase, sentence, status, decidedBy: null, decidedAt: status === "open" ? null : at, createdAt: at,
}));
