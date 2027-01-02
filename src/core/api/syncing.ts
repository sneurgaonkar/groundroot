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

const hours = z.union([z.null(), z.literal(4), z.literal(1), z.literal(0)], "Pick one from the list.");
export type SyncHours = z.output<typeof hours>;
const countingInput = z.object({
  leads: z.boolean(), deals: z.boolean(),
  /** The pipelines that don't count, by the CRM's own ID. */
  leaveOut: z.array(z.string().min(1).max(100)).max(200),
  from: z.iso.date("Enter a day, or leave it empty.").refine((day) => day >= "2000-01-01", "Enter a day after 1999.").nullable(),
});
export type CountingInput = z.output<typeof countingInput>;
/** When it syncs next, in the background. `hours`: null is each night, 0 only by hand. */
export const syncTimes = z.object({ hours, next: z.iso.datetime().nullable() });
export const syncSettingsView = z.object({
  hours, options: z.array(z.object({ hours, /** Why it can't be picked. */ reason: z.string().nullable() })),
  /** When the newest sync of everything started. */
  last: z.iso.datetime().nullable(), next: z.iso.datetime().nullable(),
  /** What counts. null for a tool where there is nothing to choose. */
  counting: countingInput.nullable(), pipelines: z.array(z.object({ id: z.string(), name: z.string(), deals: z.number() })),
});
export type SyncSettings = z.output<typeof syncSettingsView>;

export const syncingApi = {
  /** How often a tool syncs and what of it counts, with what can be chosen. */
  syncSettings: { method: "GET", path: "/api/connections/:id/syncing", access: ["owner"], returns: syncSettingsView },
  /** What would count no longer, or again. It changes nothing. */
  previewCounting: { method: "POST", path: "/api/connections/:id/syncing/preview", access: ["owner"], body: countingInput, returns: z.object({ changes: z.array(z.string()) }) },
  /** `counting` null leaves what counts as it is. */
  saveSyncSettings: { method: "POST", path: "/api/connections/:id/syncing", access: ["owner"], body: z.object({ hours, counting: countingInput.nullable() }), returns: ok },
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
  "connection.sync_hours": ["Changed how often a tool syncs", "change how often a tool syncs"],
  "connection.counting": ["Changed what of a CRM counts", "change what of a CRM counts"],
};
