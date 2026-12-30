// The checks that every route has to pass, here for uploaded files.
import { beforeEach } from "vitest";
import { openConnector } from "../index.ts";
import { BAD_REF, connectorChecks, GOOD, PLANTED, type CrmObject } from "../test-checks.ts";
import { context } from "../test-helpers.ts";
import type { SourceRow } from "../types.ts";
import { csvFixture } from "./fixture.ts";

const FILES: Record<CrmObject, { heading: string; good: string; bad: string }> = {
  companies: { heading: "Record ID,Company name,Company domain name", good: "Harbor Lane,harborlane.example", bad: `,${PLANTED}` },
  contacts: { heading: "Record ID,First name,Email,Create date", good: "Ada,ada@harborlane.example,2026-05-04 15:30", bad: `${PLANTED},,` },
  deals: { heading: "Record ID,Deal name,Deal stage,Amount,Create date", good: "40 seats,Contract sent,1500.00,2026-05-04 15:30", bad: `${PLANTED},,,` },
};
let uploaded = new Map<CrmObject, SourceRow>();
beforeEach(() => void (uploaded = new Map()));

connectorChecks({
  name: "a file",
  async open(object) {
    if (!uploaded.has(object)) {
      const { heading, good, bad } = FILES[object];
      const rows = Array.from({ length: GOOD }, (_, index) => `${index + 1},${good}`);
      uploaded.set(object, (await csvFixture("hubspot", object, [heading, ...rows, `${BAD_REF},${bad}`].join("\n"))).source);
    }
    return openConnector(context, uploaded.get(object)!);
  },
  // A file has no key, no permission and no limit.
  faults: {},
  badRef: `Row ${GOOD + 2}`,
});
