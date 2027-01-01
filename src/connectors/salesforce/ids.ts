// Salesforce writes one ID in two ways. A report has 15 characters, where
// capital letters matter. Its programs add 3 more, which say which of the 15 are
// capitals. We keep the first 15, so a file and the connection know a record by
// the same ID. https://help.salesforce.com/s/articleView?id=000385585&type=1

export const RECORD_ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
/** What the ID of each kind starts with, in every account. */
export const STARTS = { companies: ["001"], contacts: ["003", "00Q"], deals: ["006"] } as const;

/** Anything else stays as it is. */
export const shortId = (id: string): string => (RECORD_ID.test(id) ? id.slice(0, 15) : id);

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
/** The same ID with its three last characters. */
export const longId = (id: string): string => {
  const short = id.slice(0, 15);
  return short + [0, 5, 10].map((at) => LETTERS[[...short.slice(at, at + 5)].reduce((sum, letter, i) => sum + (/[A-Z]/.test(letter) ? 1 << i : 0), 0)]).join("");
};
/** How a file under "Another CRM" may have named this record, before the same account was connected. */
export const earlierIds = (tool: string, id: string): string[] => (tool === "salesforce" && RECORD_ID.test(id) ? [shortId(id), longId(id)] : []);
