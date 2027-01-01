// Which roles a page of a module is for. Everything that serves a page, or a part of one, asks here.
import { ROLES } from "../db/schema.ts";
import type { Role } from "./http.ts";
import type { SubPage } from "./module.ts";

/** ROLES starts with the one who may do the most. */
export const reaches = (role: Role, { min_role }: Pick<SubPage, "min_role">): boolean => !min_role || ROLES.indexOf(role) <= ROLES.indexOf(min_role);
