// What the integration user has to see, in the words of Salesforce's own pages.
// Salesforce leaves out a field that someone may not see, or refuses the whole
// question, so each one is looked up by name before anything is read.

import type { FieldType, PickedField } from "../sync-rules.ts";
import type { Described } from "./call.ts";

type Needed = { /** How Salesforce's Object Settings call it. */ tab: string; fields: Record<string, string> };
export const NEEDED = {
  Account: { tab: "Accounts", fields: { Name: "Account Name", Website: "Website", NumberOfEmployees: "Employees", Industry: "Industry" } },
  Contact: { tab: "Contacts", fields: { Name: "Name", Email: "Email", AccountId: "Account Name", LeadSource: "Lead Source", CreatedDate: "Created Date" } },
  Lead: { tab: "Leads", fields: { Name: "Name", Email: "Email", LeadSource: "Lead Source", CreatedDate: "Created Date", IsConverted: "Converted", ConvertedDate: "Converted Date", ConvertedContactId: "Converted Contact" } },
  Opportunity: {
    tab: "Opportunities",
    fields: { Name: "Opportunity Name", StageName: "Stage", Amount: "Amount", CloseDate: "Close Date", AccountId: "Account Name", OwnerId: "Opportunity Owner", LeadSource: "Lead Source", CreatedDate: "Created Date", IsClosed: "Closed", IsWon: "Won" },
  },
} as const satisfies Record<string, Needed>;
/** Worth having, and not needed. One that the user may not see, or that isn't there, is left out. `lack` is what the sync then notes. */
export const OPTIONAL = {
  Account: { OwnerId: "companies_owner", BillingCountry: "companies_region" },
  Contact: { Title: "people_jobTitle", OwnerId: "people_owner", HasOptedOutOfEmail: "people_optedOut" },
  Lead: { Title: "people_jobTitle", OwnerId: "people_owner", HasOptedOutOfEmail: "people_optedOut" },
  Opportunity: {},
} as const satisfies Record<keyof typeof NEEDED, Record<string, string>>;
/** What each kind of field in Salesforce is to us. One that isn't here, such as an encrypted one, isn't offered. */
const TYPES: Record<string, FieldType> = { string: "text", textarea: "text", url: "text", email: "text", phone: "text", picklist: "choice", multipicklist: "choice", boolean: "yesno", int: "number", double: "number", currency: "number", percent: "number", date: "date", datetime: "date" };
/** Salesforce's own notes about a record, which say nothing about the customer. */
const ITS_OWN = ["IsDeleted", "SystemModstamp", "LastModifiedDate", "LastActivityDate", "LastViewedDate", "LastReferencedDate", "CleanStatus", "HasOpportunityLineItem", "FiscalQuarter", "FiscalYear", "Fiscal", "CreatedDate"];
/** What an owner can pick, without the fields that are read anyway. */
export const ownFields = (object: "Account" | "Opportunity", all: readonly Described[]): (PickedField & { holdsContact: boolean })[] => all.flatMap(({ name, label, type }) => {
  const kind = TYPES[type ?? ""];
  return !kind || ITS_OWN.includes(name) || Object.hasOwn(NEEDED[object].fields, name) || Object.hasOwn(OPTIONAL[object], name) ? [] : [{ name, label: label || name, type: kind, holdsContact: type === "email" || type === "phone" }];
});
export type MainObject = keyof typeof NEEDED;
export const MAIN_OBJECTS = Object.keys(NEEDED) as MainObject[];

export const noObject = (object: MainObject): string => `salesforce_needs_${object.toLowerCase()}`;
export const noField = (object: MainObject, field: string): string => `salesforce_hides_${object.toLowerCase()}_${field.toLowerCase()}`;

const OPEN = "In Salesforce, open Setup, then Permission Sets and the one you made for Groundroot. Open Object Settings, then";
const AFTER = "Press Save, then try again here.";
type Message = { status: 409; what: string; next: string };
/** One message for each thing that can be missing, so that it can say exactly which. */
export const MISSING_MESSAGES: Record<string, Message> = Object.fromEntries(MAIN_OBJECTS.flatMap((object): [string, Message][] => {
  const { tab, fields } = NEEDED[object];
  const many = tab.toLowerCase();
  return [
    [noObject(object), { status: 409, what: `The Salesforce user isn't allowed to read ${many}.`, next: `${OPEN} ${tab}. Press Edit, tick Read and View All Records, and Read Access for ${Object.values(fields).join(", ")} where there is a box. ${AFTER}` }],
    ...Object.entries(fields).map(([field, label]): [string, Message] => [noField(object, field), {
      status: 409, what: `The Salesforce user can't see the field ${label} of ${many}, so numbers would be wrong or missing.`,
      next: `${OPEN} ${tab}. Press Edit, and tick Read Access for ${label}. Look at the other fields from the steps there too. ${AFTER}`,
    }]),
  ];
}));
