import type { Route } from "../http.ts";
import { settingsRoutes } from "../settings.ts";
import { linkRoutes } from "./links.ts";
import { peopleRoutes } from "./people.ts";
import { signInRoutes } from "./sign-in.ts";

export { getActor } from "./session.ts";

export const authRoutes: Route[] = [...signInRoutes, ...linkRoutes, ...peopleRoutes, ...settingsRoutes];
