// Who may see which weeks: each person their own, and an owner the team's
// totals without names. There is no way to look at one colleague.
import type { Returns } from "../core/contract.ts";
import { LEAST_PEOPLE, onlySample, readOwnActivity, readTeamActivity } from "../metrics/index.ts";
import type { ListContext } from "./list.ts";
import { readOwners } from "./people.ts";

const pack = <T extends { through: Date | null }>({ through, ...rest }: T) => ({ ...rest, through: through?.toISOString() ?? null });

export async function showOwnActivity(ctx: ListContext): Promise<Returns<"ownActivity">> {
  const sample = await onlySample(ctx.db);
  const own = (await readOwners(ctx, sample)).owners.filter((one) => one.personId === ctx.person.id);
  // An owner could link themselves to a colleague's name. The email can't be chosen here, so for them only that counts.
  const allowed = ctx.person.role === "owner" && !sample ? own.filter((one) => one.how === "email") : own;
  return { linked: allowed.length > 0 ? "yes" : own.length > 0 ? "chosen" : "no", ...pack(await readOwnActivity(ctx, allowed.map((one) => one.id))) };
}

export async function showTeamActivity(ctx: ListContext): Promise<Returns<"teamActivity">> {
  const { owners } = await readOwners(ctx, await onlySample(ctx.db));
  const by = (who: (one: (typeof owners)[number]) => string | null) => new Map(owners.flatMap((one) => { const found = who(one); return found ? [[one.id, found] as const] : []; }));
  return { least: LEAST_PEOPLE, ...pack(await readTeamActivity(ctx, owners.map((one) => one.id), [by((one) => one.emailHash), by((one) => one.personId)])) };
}
