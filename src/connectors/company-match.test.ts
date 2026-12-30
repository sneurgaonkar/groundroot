import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { companies, deals, sources } from "../db/schema.ts";
import { db } from "../ops/test-helpers.ts";
import { ownDomainsOf } from "../core/domains.ts";
import { matchCompanies } from "./company-match.ts";

test("a company is matched by its guests' domain, and never guessed", async () => {
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] });
  const company = (id: string, domain: string | null) => ({ id, sourceId: "s1", externalId: id, name: id, domain });
  await db.insert(companies).values([company("larkhollow", "larkhollow.example"), company("brinewood", "www.brinewood.example"), company("twin-a", "twin.example"), company("twin-b", "twin.example"), company("own", "harborlane.example"), company("mail", "gmail.com")]);
  await db.insert(deals).values({ id: "d1", sourceId: "s1", externalId: "d1", companyId: "twin-b", name: "Deal", stage: "Demo", currency: "USD", createdOn: new Date(0), isOpen: true, isWon: false });
  const own = ownDomainsOf(["maya@harborlane.example", "sam@gmail.com"]);
  const cases: [string[], string | null][] = [
    [["Priya@Larkhollow.example", "maya@harborlane.example"], "larkhollow"], [["a@larkhollow.example", "b@larkhollow.example"], "larkhollow"], [["sam@brinewood.example"], "brinewood"],
    [["a@larkhollow.example", "b@brinewood.example"], null], // two companies
    [["a@larkhollow.example", "consultant@nowhere.example"], "larkhollow"],
    [["maya@harborlane.example"], null], [["someone@gmail.com"], null], [["a@mail.larkhollow.example"], null], [["a@nowhere.example"], null], [[], null],
    [["a@twin.example"], "twin-b"], // one company, twice in the CRM: the one with an open deal
  ];
  expect(await matchCompanies(env.DB, cases.map(([emails]) => emails), own)).toEqual(cases.map(([, id]) => id));
  expect([...own]).toEqual(["harborlane.example"]);
});
