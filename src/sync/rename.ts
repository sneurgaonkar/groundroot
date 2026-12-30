// When a stage gets a new name in the tool. Our copies of the old name are
// replaced in one go, in deals and in their history, so nothing that goes by
// the name ever sees two stages, or a change that nobody made.
import { jsonChunks } from "../db/bulk.ts";

type Renamed = { id: string; pipelineId: string; before: string; after: string };

/** The stages that we have under another name. */
export async function newNames(db: D1Database, sourceId: string, now: readonly { externalId: string; name: string }[]): Promise<Renamed[]> {
  const { results } = await db.prepare("SELECT id, external_id AS ref, pipeline_id AS pipelineId, name FROM stages WHERE source_id = ?1").bind(sourceId).all<{ id: string; ref: string; pipelineId: string; name: string }>();
  const names = new Map(now.map((one) => [one.externalId, one.name]));
  return results.flatMap(({ id, ref, pipelineId, name }) => {
    const after = names.get(ref);
    // Of two stages with one name we can't tell which one an old change means. The tool's own history says it when the deal is read.
    const alone = results.filter((one) => one.pipelineId === pipelineId && one.name === name).length === 1;
    return after !== undefined && after !== name && alone ? [{ id, pipelineId, before: name, after }] : [];
  });
}

export function renameStages(db: D1Database, renamed: readonly Renamed[]): D1PreparedStatement[] {
  // Both columns at once, so that two stages can also swap their names.
  const now = (column: string) => `coalesce((SELECT j.value ->> 2 FROM json_each(?1) j JOIN deals d ON d.id = deal_events.deal_id AND d.pipeline_id = j.value ->> 0 WHERE j.value ->> 1 = deal_events.${column}), ${column})`;
  return [
    ...[...jsonChunks(renamed.map(({ pipelineId, before, after }) => [pipelineId, before, after]))].map((chunk) => db.prepare(`UPDATE deal_events SET old_value = ${now("old_value")}, new_value = ${now("new_value")}
      WHERE field = 'stage' AND deal_id IN (SELECT id FROM deals WHERE pipeline_id IN (SELECT value ->> 0 FROM json_each(?1)))`).bind(chunk)),
    ...[...jsonChunks(renamed.map(({ id, after }) => [id, after]))].map((chunk) => db.prepare("UPDATE deals SET stage = (SELECT j.value ->> 1 FROM json_each(?1) j WHERE j.value ->> 0 = deals.stage_id) WHERE stage_id IN (SELECT value ->> 0 FROM json_each(?1))").bind(chunk)),
  ];
}
