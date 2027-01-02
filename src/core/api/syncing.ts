// What an owner chooses about how a tool syncs. Part of the agreement in ../contract.ts.
import { z } from "zod";

const ok = z.object({ ok: z.literal(true) });
/** Groundroot finds the field by its name, or there is a fixed place for it at the tool. */
export const AUTO = "";
export const NO_FIELD = "-";
const fieldName = z.string().regex(/^(?:|-|[A-Za-z0-9][\w-]{0,99})$/, "Pick one from the list.");
const extras = z.array(z.string().regex(/^[A-Za-z0-9][\w-]{0,99}$/)).max(20, "Pick 20 fields or fewer.");
export const FIELD_USES = ["region", "contractStart", "renewal", "lostReason", "wonReason"] as const;
export type FieldUse = (typeof FIELD_USES)[number];
const offeredField = z.object({
  name: z.string(), label: z.string(), type: z.enum(["text", "choice", "number", "yesno", "date"]),
  /** It looks like it holds something private or secret, by its name. */
  warning: z.enum(["personal", "secret"]).nullable(),
});
/** `fitsTypes` is what a field for this can hold. `auto` says how it is found when nobody picked one, or null if it isn't. */
const fieldUse = z.object({ use: z.enum(FIELD_USES), of: z.enum(["companies", "deals"]), fitsTypes: z.array(offeredField.shape.type), auto: z.string().nullable(), picked: z.string() });
export const crmFieldsView = z.object({ companies: z.array(offeredField), deals: z.array(offeredField), uses: z.array(fieldUse), picked: z.object({ companies: z.array(z.string()), deals: z.array(z.string()) }) });
export type CrmFields = z.output<typeof crmFieldsView>;

export const syncingApi = {
  /** The fields that the company made in its CRM, as the CRM lists them right now. Names only, and no record. */
  crmFields: { method: "GET", path: "/api/connections/:id/fields", access: ["owner"], returns: crmFieldsView },
  /** `sure`: they saw the warning about fields that look private. */
  saveCrmFields: { method: "POST", path: "/api/connections/:id/fields", access: ["owner"], body: z.object({
    uses: z.partialRecord(z.enum(FIELD_USES), fieldName), companies: extras, deals: extras, sure: z.boolean(),
  }).refine(({ companies, deals }) => companies.length + deals.length <= 20, { path: ["deals"], message: "Pick 20 fields or fewer, companies and deals together." }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const syncingActions: Record<string, [done: string, tried: string]> = {
  "connection.fields": ["Chose which fields to copy from a CRM", "choose which fields to copy from a CRM"],
};
