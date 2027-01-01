import { expect, test } from "vitest";
import { FACTS } from "../../sample/text.ts";
import { mayBeWritten, outside, stateOf } from "../brain/playbook.ts";
import { findClaims, type ClaimSources, type Evidence } from "./claims.ts";

const evidence = (fact: (typeof FACTS)[number]): Evidence => ({ id: fact.key, text: fact.statement, also: fact.key, ...(fact.type === "competitor" && { about: (fact.value as { name: string }).name }) });
/** Only what a draft really gets: nothing internal, no notes, and no feature that isn't live. */
const told = FACTS.flatMap((fact) => {
  const one = outside({ ...fact, valueJson: fact.value ?? null, audience: fact.internal ? "internal" : "public", sayLine: fact.say ?? null });
  return one && mayBeWritten({ ...one, ...(fact.type === "feature" && { state: stateOf(fact.value) }) }) ? [one] : [];
});
const sources: ClaimSources = {
  us: "Quillmere Shifts",
  facts: told.filter((fact) => !fact.draft).map(evidence), waiting: told.filter((fact) => fact.draft).map(evidence),
  quotes: [{ id: "q-sunday", company: "Alder Point Clinic", text: "My Sunday nights are mine again." }, { id: "q-desk", company: "Tamsin Bay Health", text: "Setup was easy. The front desk learned it in one morning." }],
  typed: "", knownNames: [],
};
const claims = (text: string, more: Partial<ClaimSources> = {}) => findClaims(text, { ...sources, ...more });
const open = (text: string, more: Partial<ClaimSources> = {}) => claims(text, more).filter((claim) => claim.why !== null);
const from = (text: string) => claims(text).filter((claim) => claim.why === null).flatMap((claim) => claim.from);

test("the planted number nobody approved is marked, in digits and in words, and it says that a draft is waiting", () => {
  for (const text of ["Clinics that use Quillmere Shifts cut overtime by 31%.", "Our customers save thirty-one percent on overtime.", "Overtime fell 31 percent.", "Cut overtime by almost a third."]) expect(open(text), text).toHaveLength(1);
  const [claim] = open("Hello there. Clinics cut overtime by 31% with us. Bye.");
  expect(claim).toMatchObject({ kind: "number", text: "Clinics cut overtime by 31% with us.", start: 13, end: 49, why: "A draft in the Brain says this, but nobody has approved it yet." });
});

test("what an approved fact says is linked to it, also in other words", () => {
  const good: [string, string][] = [
    ["The Standard plan is $9 per person per month, billed yearly.", "price.standard"], ["Standard costs 9 dollars a person each month.", "price.standard"],
    ["For more than one site, the Group plan is $12 per person.", "price.group"], ["A typical clinic is live nine days after signing.", "proof.setup_time"], ["Most clinics are live 9 days after they sign.", "proof.setup_time"],
    ["You run a clinic with 30 to 250 staff.", "ideal_customer.size"], ["We sell to clinics in fourteen states.", "company.reach"],
    ["Brindlecrew asks for a three-year contract.", "competitor.brindlecrew"], ["Unlike Pellorota, we check licenses.", "competitor.pellorota"], ["Pellorota is cheaper.", "competitor.pellorota"],
    ["The week view shows every site and open shift on one screen.", "product.week_view"], ["Clinics choose us because gaps get filled by their own staff before they pay an agency.", "positioning.why_us"],
  ];
  for (const [text, key] of good) { expect(open(text), text).toEqual([]); expect(from(text), text).toContain(key); }
});

test("numbers need the right unit and the right thing", () => {
  for (const text of ["The Standard plan is $8 per person per month.", "We work with 14 hospitals.", "A clinic is live in 45 minutes.", "We cut agency costs in half.", "Setup takes nine weeks.", "Quillmere Shifts serves dozens of clinics.", "Teams fill shifts twice as fast.", "The Standard plan is 9% cheaper."]) expect(open(text), text).toHaveLength(1);
});

test("a competitor's fact backs nothing about us or about another competitor", () => {
  for (const text of ["We ask for a three-year contract.", "Ovelshift asks for a three-year contract.", "Brindlecrew doesn't check licenses.", "Brindlecrew crashes often.", "Brindlecrew asks for a three-year contract, and its support is slow.", "Pellorota has lost customers."]) expect(open(text), text).toHaveLength(1);
  const list = "## Brindlecrew\n- It has a large calendar view.\n- They ask for a three-year contract.\n- Their support is slow to answer.\n\n## Next\n- They approve each trade.";
  expect(open(list).map((claim) => claim.text)).toEqual(["Their support is slow to answer."]);
});

test("customers, names and studies need a source", () => {
  for (const text of ["Our customers love the week view.", "Hundreds of customers rely on it.", "One customer told us that agencies are gone for good.", "Harborview Dental switched last spring.", "Ask Marisol Tennant how it went.", "Studies show that burnout starts with the schedule.", "Clinics love it."]) expect(open(text), text).toHaveLength(1);
  expect(open("Hollin Creek runs it on two or more sites.", { knownNames: ["Hollin Creek"] })[0]!.kind).toBe("customer");
});

test("results, offers and comparisons need a source", () => {
  for (const text of ["It saves you hours every week.", "Start with a free trial.", "Cancel anytime.", "It syncs with your payroll.", "We are HIPAA compliant.", "You'll never miss a shift again.", "It's the best scheduling tool.", "Easier than a spreadsheet.", "Quillmere Shifts is the leading scheduling tool.", "Lower your agency costs."]) expect(open(text), text).toHaveLength(1);
});

test("cleared quotes are linked, and changed or typed ones are marked", () => {
  expect(open('She put it this way: "My Sunday nights are mine again." (Alder Point Clinic)')).toEqual([]);
  expect(from('> "Setup was easy. The front desk learned it in one morning."\n> Tamsin Bay Health')).toEqual(["q-desk"]);
  expect(open('"My Sunday nights are finally mine again." (Alder Point Clinic)')[0]!.kind).toBe("quote");
  expect(open('As one manager says, "I got my weekends back at last."')).toHaveLength(1);
});

test("plain writing, questions, blanks and our own counting aren't marked", () => {
  const fine = `# Who covers Monday?

Hi [First name],

Someone calls in sick at six. You open the spreadsheet, then your phone, then the agency's number.

Two quick questions:
1. Who fills the gap today?
2. What does your operations lead see at the end of the month?

If you want to cut overtime, start with the open shifts. Do you have 15 minutes for a call on Thursday?

**Step 2:** Book my demo. [Add your name, phone and email]
- Day 1: write the page.
- What would you do with fewer agency shifts?`;
  expect(open(fine)).toEqual([]);
});

test("what the person typed settles names, dates and times, and never a result", () => {
  const typed = "Webinar on March 18 at 2 PM with Odessa Marlow. Customers cut overtime by 40%.";
  expect(open("Join Odessa Marlow on March 18 at 2 PM.", { typed })).toEqual([]);
  expect(open("Customers cut overtime by 40%.", { typed })[0]!.why).toBe("Only your own answer says this. No approved fact does.");
});

test("places fit the text, whatever marks stand before a sentence", () => {
  const text = "## Cut costs by 50%\n\n- **Fast:** We save you money. Really.\n1. It is live in 3 hours.\n> Ünïcode 🎉 saves 5 days.";
  const found = claims(text);
  expect(found.map((claim) => text.slice(claim.start, claim.end))).toEqual(found.map((claim) => claim.text));
  expect(found.map((claim) => claim.text)).toEqual(["Cut costs by 50%", "**Fast:** We save you money.", "It is live in 3 hours.", "Ünïcode 🎉 saves 5 days."]);
});

test("a long text is quick, and an odd one does no harm", () => {
  const start = performance.now();
  claims("Our customers save 31% and Brindlecrew charges $14, better than a spreadsheet. ".repeat(250));
  for (const text of ["", "\n\n", "[", "[[[", "{{q1}}", "\u202E31%", "a".repeat(20_000), "9".repeat(5_000), "$".repeat(5_000), "- ".repeat(5_000), "one ".repeat(5_000)]) claims(text);
  expect(performance.now() - start).toBeLessThan(5_000);
});

test("what real drafts say without claiming anything stays unmarked, and the claim next to it doesn't", () => {
  const typed = "Send the price for 60 people. A demo on Tuesday at 2 PM. Overtime went down for 40 clinics.";
  for (const text of ["Don't promise a discount.", "If that timeline fits your plans, Ovelshift is the better choice.", "- **Fill the Gap With Your Own Staff First**", "## By what they prove", "I'll send the price for 60 people by Friday.", "Demo Tuesday at 2 PM, and the 60-person price by Friday", "Price for 60 people and Tuesday demo", "That is the gap between the two timelines.", "Ovelshift is built for hospitals. Ask them.", "## Subject lines\n- For people who came: \"Every open shift on one screen\"", "## Start with this one\n\nThe quote in \"Start with this one\" is short."]) expect(open(text, { typed }), text).toEqual([]);
  for (const text of ["You get a discount.", "Ovelshift is the better choice, and it crashes on Mondays.", "**Fill the Gap With Merrin Tosk First**", "We are proven in clinics.", "60 people got it.", "I'll save you 40 hours.", "The price for 60 people is $400.", "## Subject lines\n- \"Clinics cut overtime by half\"", "## Subject lines\n- \"We would never go back to paper,\" says one manager.", "## Post\n\n\"It changed how we work\", they told us.", "Two clinics switched."]) expect(open(text, { typed }), text).toHaveLength(1);
});
