// What may be copied to the company's own BigQuery, column by column. This is
// a list of its own, shorter than what an export holds (src/your-data/columns.ts).
// A table or column that isn't here stays in Groundroot: a new one is out until
// someone writes it down here, and a test compares the two lists.
//
// Out on purpose: whoever owns a deal, a campaign or a lead, because that is a
// person. IDs that a tool gave a contact or a signup. What someone wrote, such
// as facts, notes, drafts and reviews. What a customer did or said, unless an
// owner ticks one of the two options.

// What an owner left out of the numbers isn't in the copy either, so that both agree.
import { leadCounts } from "../metrics/left-out.ts";

/** How a value is written there. */
export type CopyType = "STRING" | "INTEGER" | "FLOAT" | "BOOLEAN" | "TIMESTAMP";
/** Both are off until an owner ticks them. */
export const COPY_OPTIONS = ["people", "quotes"] as const;
export type CopyOption = (typeof COPY_OPTIONS)[number];
type Listed = { option: CopyOption | null; /** Only these rows, as SQL on the table's own columns. */ where?: string; columns: Readonly<Record<string, CopyType>> };

const TYPES = { text: "STRING", whole: "INTEGER", number: "FLOAT", yes: "BOOLEAN", time: "TIMESTAMP" } as const;
function table(columns: Partial<Record<keyof typeof TYPES, string>>, { option = null, where }: { option?: CopyOption | null; where?: string } = {}): Listed {
  const all = Object.entries(columns).flatMap(([kind, names]) => names.split(" ").map((name) => [name, TYPES[kind as keyof typeof TYPES]] as const));
  return { option, columns: Object.fromEntries(all), ...(where && { where }) };
}

/** Only a quote that a person marked safe to use, said by a customer, from a call whose recording was agreed to. */
const CLEARED = `approved_for_use = 1
  AND NOT EXISTS (SELECT 1 FROM utterances said WHERE said.id = quotes.utterance_id AND said.is_customer = 0)
  AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = coalesce((SELECT said.call_id FROM utterances said WHERE said.id = quotes.utterance_id), quotes.call_id) AND c.consent_confirmed = 0)`;

/** By the name that each table has here and there. */
export const COPIED: Readonly<Record<string, Listed>> = {
  sources: table({ text: "id kind route", time: "last_ok_at" }, { where: "kind <> 'bigquery_copy'" }),
  companies: table({ text: "id source_id external_id name domain segment", whole: "employees" }),
  leads: table({ text: "id source_id company_id source campaign", time: "created_on qualified_on", yes: "created_by_import" }, { where: leadCounts() }),
  pipelines: table({ text: "id source_id external_id name", whole: "position", yes: "is_active" }),
  stages: table({ text: "id source_id external_id pipeline_id name", whole: "position", yes: "is_open is_won is_active" }),
  deals: table({ text: "id source_id external_id company_id name stage currency close_date source pipeline_id stage_id", whole: "amount", time: "created_on closed_at deleted_at", yes: "is_open is_won" }, { where: "deleted_at IS NOT 0" }),
  // A change of owner names two people.
  deal_events: table({ text: "id source_id deal_id field old_value new_value origin", time: "happened_at" }, { where: "field <> 'owner' AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.id = deal_events.deal_id AND d.deleted_at = 0)" }),
  daily_metrics: table({ text: "id source_id day source metric dimensions_json", number: "value", yes: "is_final" }),
  metric_snapshots: table({ text: "id week_start metric dimensions_json", whole: "definition_version", number: "value", yes: "complete" }),
  settings_snapshots: table({ text: "id source_id day campaign_ref name status currency", whole: "budget" }),
  search_rows: table({ text: "id source_id week_start page query", whole: "clicks impressions", number: "position", yes: "is_brand is_final" }),
  campaigns: table({ text: "id name channel starts_on ends_on currency link_tag status", whole: "budget planned_leads" }),
  // Which company signed up and when, and nothing that leads to the person: not the lead, and not when they were last seen.
  signups: table({ text: "source_id company_id steps_json left_out", time: "signed_up_at" }),
  people: table({ text: "id source_id external_id company_id name email_encrypted", yes: "is_internal" }, { option: "people" }),
  // Without the AI's own summary, and without the line in the transcript.
  quotes: table({ text: "id company_id topic text said_on theme speaker_role_group company_type call_type", yes: "is_strong exact" }, { option: "quotes", where: CLEARED }),
};

/** The address leaves readable, so its column there is called what it is. */
export const nameThere = (column: string): string => (column === "email_encrypted" ? "email" : column);
/** The columns of a table as they are there. */
export const fieldsOf = (name: string): { name: string; type: CopyType }[] => Object.entries(COPIED[name]!.columns).map(([column, type]) => ({ name: nameThere(column), type }));

/** The tables that these choices ask for. */
export const wantedTables = (options: Record<CopyOption, boolean>): string[] => Object.entries(COPIED).filter(([, { option }]) => option === null || options[option]).map(([name]) => name);

/** The label on the dataset and on each table that we made. Its value is this install's own ID. */
export const COPY_LABEL = "groundroot";
export const COPY_PLACES = ["US", "EU"] as const;
export type CopyPlace = (typeof COPY_PLACES)[number];
/** Google keeps every old version of a table this long, for whoever may query it. Two days is the shortest it allows. */
export const HISTORY_DAYS = 2;
/** After that, Google's own support can still bring it back for this long. Nobody can change it. */
export const FAIL_SAFE_DAYS = 7;
export const COPY_NOTE = "Made by Groundroot. It replaces its own tables here once a day.";
/** A dataset's name: letters, digits and underscores. */
export const DATASET = /^[A-Za-z]\w{0,99}$/;
