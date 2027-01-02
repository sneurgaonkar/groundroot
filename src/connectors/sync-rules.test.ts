import { describe, expect, test } from "vitest";
import { offered, pickedFields, readSyncRules, warningFor, withPicked, type PickedField } from "./sync-rules.ts";

const pick = (name: string, type: PickedField["type"] = "text"): PickedField => ({ name, label: name, type });
const one = (field: PickedField, raw: unknown, zone = "America/New_York") => (withPicked("companies", { extra: { companies: [field], deals: [] } }, {}, () => raw, zone) as { extra: Record<string, unknown> | null }).extra?.[field.name] ?? null;

describe("what an owner picked", () => {
  test("nothing saved means no rules, and rules that can't be read stop the sync", () => {
    expect(readSyncRules(null)).toEqual({});
    for (const bad of ["x", { companies: { region: { name: "a b", label: "A", type: "text" } } }, { extra: { companies: Array.from({ length: 21 }, (_, i) => pick(`f${i}`)), deals: [] } }]) expect(() => readSyncRules(bad)).toThrow("sync_rules_unreadable");
  });

  test("a field that is used twice is asked for once", () => {
    expect(pickedFields("companies", { companies: { region: pick("area"), renewal: null }, extra: { companies: [pick("area"), pick("b")], deals: [pick("c")] } }).map(({ name }) => name)).toEqual(["area", "b"]);
  });

  test("each value is kept as the type that the owner saw, and anything else is empty", () => {
    expect([one(pick("a", "number"), "12.5"), one(pick("a", "number"), "many"), one(pick("a", "yesno"), "false"), one(pick("a", "yesno"), "maybe"), one(pick("a"), "x".repeat(300)), one(pick("a"), { deep: 1 })]).toEqual([12.5, null, false, null, "x".repeat(200), null]);
    expect([one(pick("a", "date"), "2027-03-01"), one(pick("a", "date"), "2027-03-01T02:00:00Z"), one(pick("a", "date"), "1772330400000"), one(pick("a", "date"), "soon")]).toEqual(["2027-03-01", "2027-02-28", "2026-02-28", null]);
  });

  test("an open deal has no reason, and without rules a record stays as it is", () => {
    const rules = { deals: { lostReason: pick("why") } };
    expect(withPicked("deals", rules, { isOpen: true, isWon: false }, () => "Price", "UTC")).toEqual({ isOpen: true, isWon: false });
    expect(withPicked("deals", rules, { isOpen: false, isWon: false }, () => "Price", "UTC")).toMatchObject({ closeReason: "Price" });
    expect(withPicked("deals", {}, { isOpen: false }, () => "Price", "UTC")).toEqual({ isOpen: false });
    expect(withPicked("deals", rules, null, () => "Price", "UTC")).toBeNull();
  });
});

describe("the warning before a field is copied", () => {
  test.each([["Contact_Email__c", "Mail"], ["x1", "Date of birth"], ["homePhone", "Home"], ["f", "LinkedIn"], ["f", "Notes"], ["f", "Bank account"]])("%s, %s looks private", (name, label) => expect(warningFor({ name, label })).toBe("personal"));
  test.each([["api_key", "Key"], ["portalPassword", "x"], ["f", "Access token"], ["f", "PIN code"]])("%s, %s looks secret", (name, label) => expect(warningFor({ name, label })).toBe("secret"));
  test.each([["region__c", "Region"], ["renewal_date", "Renewal date"], ["seats", "Number of seats"], ["f", "Shipping method"], ["f", "Stage of adoption"]])("%s, %s is fine", (name, label) => expect(warningFor({ name, label })).toBeNull());
  test("a field for a phone number or an address is one whatever it is called", () => expect(warningFor({ name: "f", label: "Reach" }, true)).toBe("personal"));

  test("a name that we wouldn't put in a request isn't offered at all", () => {
    expect(offered("salesforce", [pick("Region__c"), pick("Long_Description"), pick("a b"), pick("9x")]).map(({ name }) => name)).toEqual(["Region__c"]);
    expect(offered("hubspot", [pick("region"), pick("Region"), pick("a,b"), pick("a&b")]).map(({ name }) => name)).toEqual(["region"]);
  });
});
