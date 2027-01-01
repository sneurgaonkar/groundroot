// Where Cloudflare can keep a database. scripts/regions.mjs has the same names,
// for the question during the install, and a test compares the two.

export const REGION_CODES = ["wnam", "enam", "weur", "eeur", "apac", "oc"] as const;
export type Region = (typeof REGION_CODES)[number];

export const REGIONS: Record<Region, string> = {
  wnam: "North America, west",
  enam: "North America, east",
  weur: "Western Europe",
  eeur: "Eastern Europe",
  apac: "Asia",
  oc: "Australia and New Zealand",
};

/** D1 says with each answer where the database is that gave it. Null if it doesn't, as on your own computer. */
export function regionOf(meta: Pick<D1Meta, "served_by_region" | "served_by_primary">): Region | null {
  // A copy elsewhere says nothing about where the database itself is.
  if (meta.served_by_primary === false) return null;
  const code = meta.served_by_region?.toLowerCase();
  return REGION_CODES.find((one) => one === code) ?? null;
}

type Point = readonly [latitude: number, longitude: number];
/** About the middle of each region. Asia is too wide for one. */
const MIDDLES: Record<Region, readonly Point[]> = {
  wnam: [[45, -120], [34, -118]],
  enam: [[39, -77]],
  weur: [[49, 2]],
  eeur: [[50, 20]],
  apac: [[1, 104], [22, 114], [36, 140], [19, 73]],
  oc: [[-34, 151]],
};
const FAR_KM = 3_500;

function kilometers([a, b]: Point, [c, d]: Point): number {
  const turn = Math.PI / 180;
  const half = Math.sin(((c - a) * turn) / 2) ** 2 + Math.cos(a * turn) * Math.cos(c * turn) * Math.sin(((d - b) * turn) / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(half)));
}

/** Only true when Cloudflare says roughly where the visitor is. That isn't kept anywhere. */
export function isFarFrom(region: Region | null, cf: { latitude?: unknown; longitude?: unknown } | undefined): boolean {
  const here = [Number.parseFloat(String(cf?.latitude)), Number.parseFloat(String(cf?.longitude))] as const;
  if (!region || !here.every(Number.isFinite)) return false;
  return MIDDLES[region].every((middle) => kilometers(here, middle) > FAR_KM);
}
