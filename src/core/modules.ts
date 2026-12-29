import type { z } from "zod";
import type { Db } from "../db/index.ts";
import type { moduleView } from "./contract.ts";
import type { Role, Route } from "./http.ts";

export const moduleRoutes: Route[] = [];

/** The modules this role may open. There are none yet. */
export async function listModules(_db: Db, _role: Role): Promise<z.output<typeof moduleView>[]> {
  return [];
}
