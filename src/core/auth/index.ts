import type { Actor, Route } from "../http.ts";

export const authRoutes: Route[] = [];

/** Closed by default: until sign-in exists, nobody is signed in. */
export async function getActor(_request: Request, _env: Env): Promise<Actor | null> {
  return null;
}
