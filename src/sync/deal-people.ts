// The contacts that a CRM links to a deal. What someone of the team adds here,
// a person or a role, is theirs: a sync never changes or removes it.
import type { DealRecord } from "../connectors/types.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";

/** Comes after the deals in the same batch. A contact that we don't have, such as someone who asked to be forgotten, gets no link. */
export function saveDealPeople(db: D1Database, sourceId: string, deals: readonly DealRecord[]): D1PreparedStatement[] {
  // A route that can't tell who is on a deal says nothing about it, so its links stay.
  const told = deals.flatMap(({ externalId, people, morePeople }) => (people ? [{ externalId, people, whole: !morePeople }] : []));
  const links = told.flatMap(({ externalId, people }) => people.map((one) => [externalId, one.contactExternalId, one.role, newId()]));
  const whole = told.filter((one) => one.whole).map(({ externalId, people }) => [externalId, people.map((one) => one.contactExternalId)]);
  const gone = `in_crm = 1 AND deal_id IN (SELECT d.id FROM json_each(?2) j JOIN deals d ON d.source_id = ?1 AND d.external_id = j.value ->> 0)
    AND deal_id || ' ' || person_id NOT IN (SELECT d.id || ' ' || p.id FROM json_each(?2) j JOIN deals d ON d.source_id = ?1 AND d.external_id = j.value ->> 0
      JOIN json_each(j.value, '$[1]') c JOIN people p ON p.source_id = ?1 AND p.external_id = c.value)`;
  return [
    ...[...jsonChunks(whole)].flatMap((chunk) => [
      db.prepare(`DELETE FROM deal_people WHERE role IS NULL AND set_by IS NULL AND ${gone}`).bind(sourceId, chunk),
      db.prepare(`UPDATE deal_people SET in_crm = 0, crm_role = NULL WHERE ${gone}`).bind(sourceId, chunk),
    ]),
    ...[...jsonChunks(links)].map((chunk) => db.prepare(`INSERT INTO deal_people (id, deal_id, person_id, in_crm, crm_role)
      SELECT j.value ->> 3, d.id, p.id, 1, j.value ->> 2 FROM json_each(?2) j JOIN deals d ON d.source_id = ?1 AND d.external_id = j.value ->> 0 JOIN people p ON p.source_id = ?1 AND p.external_id = j.value ->> 1 WHERE true
      ON CONFLICT (deal_id, person_id) DO UPDATE SET in_crm = 1, crm_role = excluded.crm_role WHERE deal_people.in_crm = 0 OR deal_people.crm_role IS NOT excluded.crm_role`).bind(sourceId, chunk)),
  ];
}

/** `moved`: the old and the new ID of each contact that was merged into another. What the old one did, and the deals they were on, go to the new one. */
export function movePeople(db: D1Database, sourceId: string, moved: readonly string[][]): D1PreparedStatement[] {
  const pairs = "json_each(?2) j JOIN people o ON o.source_id = ?1 AND o.external_id = j.value ->> 0";
  const both = `${pairs} JOIN people n ON n.source_id = ?1 AND n.external_id = j.value ->> 1`;
  const isOld = `SELECT o.id FROM ${pairs}`;
  return [...jsonChunks(moved)].flatMap((chunk) => [
    db.prepare(`UPDATE activities SET person_id = (SELECT n.id FROM ${both} WHERE o.id = activities.person_id) WHERE person_id IN (${isOld})`).bind(sourceId, chunk),
    // Both may have been on the same deal. Then a role that was set here for the old one isn't lost.
    db.prepare(`UPDATE deal_people SET role = was.role, set_by = was.set_by FROM (SELECT l.deal_id, n.id AS person_id, l.role, l.set_by FROM ${both} JOIN deal_people l ON l.person_id = o.id WHERE l.role IS NOT NULL) was
      WHERE deal_people.deal_id = was.deal_id AND deal_people.person_id = was.person_id AND deal_people.role IS NULL`).bind(sourceId, chunk),
    db.prepare(`UPDATE OR IGNORE deal_people SET person_id = (SELECT n.id FROM ${both} WHERE o.id = deal_people.person_id) WHERE person_id IN (${isOld})`).bind(sourceId, chunk),
    db.prepare(`DELETE FROM people WHERE id IN (${isOld})`).bind(sourceId, chunk),
  ]);
}
