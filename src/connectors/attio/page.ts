import { AppError } from "../../core/errors.ts";
import type { AttioApi, AttioRecord, Question } from "./call.ts";

/**
 * The next records from a place on. The place is the moment the last one was made, and how many of that same moment are
 * done, because a list that was imported can have many of one moment.
 */
export async function pageFrom(api: AttioApi, object: Parameters<AttioApi["records"]>[0], position: string | null, size: number, from?: string): Promise<{ rows: AttioRecord[]; next: string | null }> {
  const place = position === null ? null : /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|(\d{1,9})$/.exec(position);
  if (position !== null && !place) throw new AppError("tool_bad_answer");
  const [since, offset] = place ? [place[1]!, Number(place[2])] : [from, 0];
  const question: Question = { limit: size, offset, sorts: [{ attribute: "created_at", direction: "asc" }], ...(since && { filter: { created_at: { $gte: since } } }) };
  const rows = await api.records(object, question);
  if (rows.length < size) return { rows, next: null };
  const moments = rows.map((one) => new Date(one.created_at).toISOString()), last = moments.at(-1)!;
  // Anything else would read the same records over and over.
  if (moments.some((one, i) => i > 0 && one < moments[i - 1]!)) throw new AppError("tool_bad_answer");
  const same = moments.filter((one) => one === last).length;
  return { rows, next: `${last}|${same + (last === since ? offset : 0)}` };
}
