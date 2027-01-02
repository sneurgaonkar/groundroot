import { z } from "zod";
import { atRiskView, followupsView, ownActivity, setupView, teamActivity } from "../../core/api/followups.ts";

/** What the opened page starts with. The other parts are null. It depends on who asks, and someone else's is never in it. */
export const output = z.object({ list: followupsView.nullable(), setup: setupView.nullable(), own: ownActivity.nullable(), team: teamActivity.nullable(), atRisk: atRiskView.nullable() });
export type Body = z.output<typeof output>;
