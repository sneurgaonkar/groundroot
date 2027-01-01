// Ticking off what your own side promised on a call. It is a mark like "Done"
// on a follow-up, and changes nothing but the page.
import { inArray, sql } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { mayEdit } from "../brain/person.ts";
import type { Role } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { followupMarks } from "../db/schema.ts";
import { PROMISE } from "../voices/topics.ts";

/** What a ticked promise has in `followup_marks`, as the rest of the list does. */
const DONE = "done";

defineErrors({
  promise_gone: { status: 409, what: "This promise isn't here any more. Its call was deleted or read again.", next: "Reload the page to see the promises there are." },
});

/** A mark belongs to the line of the call. The quote gets a new ID when the call is read again, and the line keeps its own. */
const ITEM = "'promise:' || coalesce(q.utterance_id, q.id)";
/** 1 or 0, for a quote `q`. */
export const DONE_PROMISE = `EXISTS (SELECT 1 FROM followup_marks m WHERE m.item = ${ITEM} AND m.action = 'done')`;

type Person = { id: string; role: Role; ipHash: string };
/** Doing the same again changes nothing. */
export async function markPromise(db: Db, person: Person, quoteId: string, done: boolean, now: Date): Promise<void> {
  // A promise from a call that nobody agreed to is never shown, so it can't be ticked either.
  const [found] = await db.all<{ item: string; done: number }>(sql`select ${sql.raw(ITEM)} as item, ${sql.raw(DONE_PROMISE)} as done from quotes q left join utterances u on u.id = q.utterance_id left join calls c on c.id = coalesce(q.call_id, u.call_id)
    where q.id = ${quoteId} and q.topic = ${PROMISE} and coalesce(c.consent_confirmed, 1) = 1`);
  if (!found) throw new AppError("promise_gone");
  if ((found.done === 1) === done) return;
  await changeIf(db, { no_access: mayEdit(db, person) }, [
    done ? db.insert(followupMarks).values({ id: newId(), item: found.item, action: DONE, userId: person.id, createdAt: now, updatedAt: now }).onConflictDoUpdate({ target: followupMarks.item, set: { action: DONE, until: null, userId: person.id, updatedAt: now } })
      : db.delete(followupMarks).where(inArray(followupMarks.item, [found.item])),
    auditInsert(db, { actorId: person.id, action: done ? "promise.done" : "promise.undo", targetKind: "quote", targetId: quoteId, result: "ok", ipHash: person.ipHash }),
  ]);
}
