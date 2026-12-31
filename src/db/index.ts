import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema.ts";

export type Db = DrizzleD1Database<typeof schema> & { $client: D1Database };

export const openDb = (env: Pick<Env, "DB">): Db => drizzle(env.DB, { schema });
