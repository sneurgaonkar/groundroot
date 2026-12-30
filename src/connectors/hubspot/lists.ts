// The short lists that give deals and activity their names: pipelines with
// their stages, owners and forms.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { collect, expectShape, shortText } from "../records.ts";
import { formRecord, ownerRecord, pipelineRecord, type FormRecord, type OwnerRecord, type Page, type PipelineRecord } from "../types.ts";
import { refOf } from "./map.ts";
import type { HubspotApi } from "./read.ts";

const id = z.union([z.string(), z.number()]).transform(String);
const text = z.union([z.string(), z.number(), z.boolean()]).nullish();
const list = z.object({ results: z.array(z.unknown()), paging: z.object({ next: z.object({ after: id }).optional() }).nullish() });

const stage = z.object({ id, label: z.string().nullish(), displayOrder: z.number().nullish(), archived: z.boolean().nullish(), metadata: z.object({ isClosed: text, probability: text }).nullish() });
const pipeline = z.object({ id, label: z.string().nullish(), displayOrder: z.number().nullish(), archived: z.boolean().nullish(), stages: z.array(stage) });

const place = (order: number | null | undefined, index: number) => (Number.isInteger(order) ? order! : index);

function toPipeline(item: unknown): object | null {
  const parsed = pipeline.safeParse(item);
  if (!parsed.success) return null;
  const { id: externalId, label, displayOrder, archived, stages } = parsed.data;
  return {
    externalId, name: shortText(label) ?? "Unnamed pipeline", position: place(displayOrder, 0), isActive: !archived,
    stages: stages.map((one, index) => {
      const chance = shortText(one.metadata?.probability);
      const odds = chance === null ? null : Number(chance);
      // One field says whether a stage is closed. Where it is missing, only the chance is left: 1 for won and 0 for lost.
      const isOpen = one.metadata?.isClosed == null ? odds !== 1 && odds !== 0 : String(one.metadata.isClosed) !== "true";
      return { externalId: one.id, name: shortText(one.label) ?? one.id, position: place(one.displayOrder, index), isOpen, isWon: !isOpen && odds === 1, isActive: !one.archived };
    }),
  };
}

export const pipelinesPage = (answer: unknown): Page<PipelineRecord> => ({ ...collect(expectShape(list, answer).results, pipelineRecord, toPipeline, refOf), next: null });
export const pipelinesOf = (answer: unknown): PipelineRecord[] => pipelinesPage(answer).records;

const owner = z.object({ id, email: z.string().nullish(), firstName: z.string().nullish(), lastName: z.string().nullish(), archived: z.boolean().nullish() });
function toOwner(item: unknown): object | null {
  const parsed = owner.safeParse(item);
  if (!parsed.success) return null;
  const { id: externalId, email, firstName, lastName, archived } = parsed.data;
  return { externalId, name: shortText([firstName, lastName].filter(Boolean).join(" ")), email: shortText(email), isActive: !archived };
}

/** Whoever left the company still owns old deals. HubSpot lists them apart, so they are read after the others. */
export async function ownersPage(api: Pick<HubspotApi, "owners">, position: string | null): Promise<Page<OwnerRecord>> {
  const left = position?.startsWith("left:") ?? false;
  const after = position?.slice(position.indexOf(":") + 1) || undefined;
  const answer = expectShape(list, await api.owners({ limit: "100", archived: String(left), ...(after && { after }) }));
  const next = answer.paging?.next?.after;
  if (next !== undefined && next === after) throw new AppError("tool_bad_answer");
  const { records, skipped } = collect(answer.results, ownerRecord, toOwner, refOf);
  return { records: records.map((one) => (left ? { ...one, isActive: false } : one)), skipped, next: next !== undefined ? `${left ? "left" : "here"}:${next}` : left ? null : "left:" };
}

const form = z.object({ id, name: z.string().nullish(), formType: z.string().nullish(), archived: z.boolean().nullish() });
function toForm(item: unknown): object | null {
  const parsed = form.safeParse(item);
  if (!parsed.success) return null;
  return { externalId: parsed.data.id, name: shortText(parsed.data.name) ?? "Unnamed form", kind: shortText(parsed.data.formType), isActive: !parsed.data.archived };
}

/** HubSpot sends each form whole, with every field, so only a few at a time. */
export async function formsPage(api: Pick<HubspotApi, "forms">, position: string | null): Promise<Page<FormRecord>> {
  const answer = expectShape(list, await api.forms({ limit: "50", formTypes: "all", ...(position && { after: position }) }));
  const next = answer.paging?.next?.after ?? null;
  if (next !== null && next === position) throw new AppError("tool_bad_answer");
  return { ...collect(answer.results, formRecord, toForm, refOf), next };
}
