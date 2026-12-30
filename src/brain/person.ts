import { and, eq, exists, inArray } from "drizzle-orm";
import type { Actor } from "../core/http.ts";
import type { Db } from "../db/index.ts";
import { user } from "../db/schema.ts";

/** The signed-in person behind a change. Only a request with a session has one: see `personOf`. */
export type Person = { readonly id: string; readonly ipHash: string };
export const personOf = ({ actor, ipHash }: { actor: Actor; ipHash: string }): Person => ({ id: actor.id, ipHash });

/** Read again at the moment of the change, so an id that isn't an owner's or editor's account can change nothing. */
export const mayEdit = (db: Db, by: Person) => exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, by.id), inArray(user.role, ["owner", "editor"]))));
