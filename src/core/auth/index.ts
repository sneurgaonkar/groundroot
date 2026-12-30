import type { Route } from "../http.ts";
import { settingsRoutes } from "../settings.ts";
import { linkRoutes } from "./links.ts";
import { peopleRoutes } from "./people.ts";
import { signInRoutes } from "./sign-in.ts";
import { twoStepRoutes } from "./two-step.ts";

export { getActor } from "./session.ts";

export const authRoutes: Route[] = [...signInRoutes, ...twoStepRoutes, ...linkRoutes, ...peopleRoutes, ...settingsRoutes];
