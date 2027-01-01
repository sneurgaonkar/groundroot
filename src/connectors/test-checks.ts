// The same checks for every route, so that changing a source's route can't
// change what it does. A route joins by describing itself as a `Subject`.
import { describe, expect, test } from "vitest";
import { AppError } from "../core/errors.ts";
import { companyRecord, contactRecord, dealRecord, TryAgain, type Action, type Connector, type Page } from "./types.ts";

export const GOOD = 120;
export const BAD_REF = "9999";
/** Sits in the bad record. It may not turn up in what we say about it. */
export const PLANTED = "Marlow Tideswell";
export type CrmObject = "companies" | "contacts" | "deals";
export type Fault = "slow_down" | "time_out" | "wrong_key" | "no_permission";

export type Subject = {
  name: string;
  /**
   * A new connector for a tool that holds GOOD records of this kind, with the
   * IDs "1" to "120", and one bad one with the ID BAD_REF. With `fault`, the
   * tool answers every read that way.
   */
  open(object: CrmObject, fault?: Fault): Promise<Connector>;
  /** The code for each fault that can happen on this route. */
  faults: Partial<Record<Fault, string>>;
  /** How a skipped record is named, if not by its ID. */
  badRef?: string;
  /** For a tool whose IDs have a form of their own: the number in one. */
  numberOf?: (externalId: string) => string;
};

const SCHEMAS = { companies: companyRecord, contacts: contactRecord, deals: dealRecord };
type AnyPage = Page<{ externalId: string }>;
const readPage = (connector: Connector, object: CrmObject, position: string | null): Promise<AnyPage> => connector.read(`${object}.page`, { position });

export function connectorChecks(subject: Subject): void {
  describe(`every route: ${subject.name}`, () => {
    test.each(["companies", "contacts", "deals"] as const)("reads all %s once, page by page, and carries on from a saved place", async (object) => {
      const ids: string[] = [];
      const skipped: { ref: string; why: string }[] = [];
      let position: string | null = null;
      let pages = 0;
      do {
        // A new connector each time: nothing may depend on what an earlier one remembers.
        const page: AnyPage = await readPage(await subject.open(object), object, position);
        for (const record of page.records) expect(SCHEMAS[object].safeParse(record).success).toBe(true);
        ids.push(...page.records.map((record) => subject.numberOf?.(record.externalId) ?? record.externalId));
        skipped.push(...page.skipped);
        position = page.next;
        expect(++pages).toBeLessThan(20);
      } while (position);
      expect(ids.sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: GOOD }, (_, index) => String(index + 1)));
      expect(skipped).toHaveLength(1);
      expect(subject.numberOf?.(skipped[0]!.ref) ?? skipped[0]!.ref).toBe(subject.badRef ?? BAD_REF);
      expect(skipped[0]!.why).toMatch(/^[A-Z].*\.$/);
      expect(JSON.stringify(skipped)).not.toContain(PLANTED);
    });

    test("says how many records the tool has, or that it can't", async () => {
      for (const object of ["companies", "contacts", "deals"] as const) expect([GOOD + 1, null]).toContain(await (await subject.open(object)).read("count", { object }));
    });

    test.each(Object.entries(subject.faults) as [Fault, string][])("%s gives %s", async (fault, code) => {
      const error = await readPage(await subject.open("contacts", fault), "contacts", null).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(fault === "slow_down" || fault === "time_out" ? TryAgain : AppError);
      expect((error as AppError | TryAgain).code).toBe(code);
      // A code without its own wording would show "Something went wrong on our side".
      if (error instanceof AppError) expect(error.what).not.toMatch(/on our side/);
    });

    test("refuses an action that isn't on the list", async () => {
      const connector = await subject.open("deals");
      for (const action of ["deals.delete", "contacts.update", "constructor"]) await expect(connector.read(action as Action, { position: null } as never)).rejects.toBeInstanceOf(AppError);
    });

    test("says what it reads and who sees it, and can be disconnected twice", async () => {
      const connector = await subject.open("companies");
      const note = connector.describeAccess();
      expect(note.reads.length).toBeGreaterThan(0);
      expect(note.passesThrough.map((company) => company.name)).toContain("Cloudflare");
      await connector.disconnect();
      await connector.disconnect();
    });
  });
}
