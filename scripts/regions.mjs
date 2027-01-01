// The places where Cloudflare can keep a database, and the one question about
// them. Cloudflare takes the answer as a wish. It's about speed, and no promise
// that data stays in a country. src/core/regions.ts has the same names.

/**
 * `runs`: a data center of a large cloud in the middle of that region. The app
 * can be placed only by naming one of those.
 */
export const REGIONS = {
  wnam: { label: "North America, west", such: "California, Seattle, Denver, western Canada", runs: "aws:us-west-2" },
  enam: { label: "North America, east", such: "New York, Chicago, Texas, Toronto", runs: "aws:us-east-1" },
  weur: { label: "Western Europe", such: "United Kingdom, France, Germany, Spain", runs: "aws:eu-west-3" },
  eeur: { label: "Eastern Europe", such: "Poland, Romania, Greece, the Baltics", runs: "gcp:europe-central2" },
  apac: { label: "Asia", such: "India, Singapore, Japan, Korea", runs: "aws:ap-southeast-1" },
  oc: { label: "Australia and New Zealand", such: "", runs: "aws:ap-southeast-2" },
};
const CODES = Object.keys(REGIONS);

/** Asia is so wide that its middle can be far from the database. Cloudflare names its own places by airport. */
const IN_ASIA = { NRT: "aws:ap-northeast-1", KIX: "aws:ap-northeast-3", ICN: "aws:ap-northeast-2", HKG: "aws:ap-east-1", TPE: "gcp:asia-east1", BOM: "aws:ap-south-1", DEL: "gcp:asia-south2", MAA: "aws:ap-south-1" };
export const placeBeside = (region, colo) => (region === "apac" && IN_ASIA[colo]) || REGIONS[region].runs;

/** What Cloudflare says, such as "WEUR". Null for anything we don't know. */
export const regionOf = (text) => CODES.find((code) => code === String(text ?? "").toLowerCase()) ?? null;

const letters = (text) => text.toLowerCase().replace(/[^a-z]/g, "");
const ALSO = new Map(Object.entries({ westernnorthamerica: "wnam", northamericawest: "wnam", easternnorthamerica: "enam", northamericaeast: "enam", europewest: "weur", europeeast: "eeur", asiapacific: "apac", australia: "oc", newzealand: "oc", oceania: "oc" }));

/** The answer in someone's own words. Null is "Not sure", and undefined means that we don't understand it. */
export function readRegion(text) {
  const said = letters(text ?? "");
  if (said === "" || said === "notsure") return null;
  return CODES.find((code) => code === said || letters(REGIONS[code].label) === said) ?? ALSO.get(said);
}

export const CHOICES = [...Object.values(REGIONS).map(({ label }) => label), "Not sure"];

const numberOf = (code) => CODES.indexOf(code) + 1;
export const QUESTION = [
  "Where does most of your team work? Your data is then kept near them, so that pages open quickly.",
  ...Object.values(REGIONS).map(({ label, such }, i) => `   ${i + 1}. ${label}${such && ` (${such})`}`),
  `   ${CODES.length + 1}. Not sure`,
  `In South America, ${numberOf("enam")} is the nearest. In Africa, it's ${numberOf("weur")}. In the Middle East, it's ${numberOf("eeur")}.`,
  "This is only about speed. It's no promise that data stays in a country.",
].join("\n");

/** The answer to QUESTION: a number, or the words. */
export function readChoice(text) {
  const said = text.trim();
  if (!/^\d+$/.test(said)) return readRegion(said);
  return Number(said) === CODES.length + 1 ? null : CODES[Number(said) - 1];
}
