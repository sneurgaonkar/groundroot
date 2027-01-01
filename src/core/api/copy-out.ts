// Copying out to the company's own BigQuery. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { COPY_PLACES, DATASET } from "../../copy-out/tables.ts";

const instant = z.iso.datetime();
const ok = z.object({ ok: z.literal(true) });
const password = z.string().min(1, "Enter your password.").max(128);
const keyFile = z.string().trim().min(1, "Choose the key file.").max(20_000, "That is too long to be a key.");
const options = { /** Contacts with their emails. */ people: z.boolean(), /** Quotes from calls that are marked safe to use. */ quotes: z.boolean() };
const EDITORS = ["owner", "editor"] as const;

export const copyOutApi = {
  /** `removing`: it is off, and our tables at Google are being deleted. `tables` is how many of them may still be there. */
  copyOut: {
    method: "GET", path: "/api/copy-out", access: EDITORS,
    returns: z.object({
      state: z.enum(["off", "on", "removing"]), running: z.boolean(), /** Such as harborlane-data.groundroot. null before it was ever on. */ dataset: z.string().nullable(),
      location: z.enum(COPY_PLACES).nullable(), ...options, tables: z.number(), lastOkAt: instant.nullable(), late: z.boolean(), problem: z.object({ what: z.string(), next: z.string() }).nullable(),
    }),
  },
  /** Makes the dataset and starts the first copy. Only an owner, with their password. */
  turnOnCopy: {
    method: "POST", path: "/api/copy-out/on", access: ["owner"],
    body: z.object({ key: keyFile, dataset: z.string().trim().regex(DATASET, "Use letters, digits and underscores, and start with a letter."), location: z.enum(COPY_PLACES), ...options, password }), returns: ok,
  },
  /** What goes along, and a new key if there is one. */
  changeCopy: { method: "POST", path: "/api/copy-out/change", access: ["owner"], body: z.object({ ...options, key: keyFile.optional(), password }), returns: ok },
  copyNow: { method: "POST", path: "/api/copy-out/now", access: ["owner"], returns: ok },
  /** `delete` also deletes our tables at Google, in the background. `keep` forgets the key at once. */
  turnOffCopy: { method: "POST", path: "/api/copy-out/off", access: ["owner"], body: z.object({ tables: z.enum(["keep", "delete"]) }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const copyOutActions: Record<string, [done: string, tried: string]> = {
  "copy_out.on": ["Turned on the copy to BigQuery", "turn on the copy to BigQuery"],
  "copy_out.change": ["Changed what is copied to BigQuery", "change what is copied to BigQuery"],
  "copy_out.start": ["Started a copy to BigQuery", "start a copy to BigQuery"],
  "copy_out.finish": ["Finished a copy to BigQuery", "copy to BigQuery"],
  "copy_out.off": ["Turned off the copy to BigQuery", "turn off the copy to BigQuery"],
  "copy_out.delete": ["Asked to delete the tables in BigQuery", "delete the tables in BigQuery"],
  "copy_out.delete_finish": ["Finished deleting the tables in BigQuery", "finish deleting the tables in BigQuery"],
};
