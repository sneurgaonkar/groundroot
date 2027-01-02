import { defineJob } from "../../core/module.ts";
import { showOwnActivity, showTeamActivity } from "../../followups/activity.ts";
import { listDealsAtRisk } from "../../followups/at-risk.ts";
import { listNewLeads } from "../../followups/leads.ts";
import { listFollowups, type ListContext } from "../../followups/list.ts";
import { listReopens } from "../../followups/reopen.ts";
import { readSetup } from "../../followups/setup.ts";
import type { Body } from "./output.ts";

const NOTHING: Body = { list: null, setup: null, own: null, team: null, atRisk: null, leads: null, reopen: null };
/** Longer than any ID. Anyone can type behind the "?". */
const LONGEST = 64;

export const job = defineJob<Body>({
  schedule: null,
  async read({ env, db, now, workspace, role, page, personId, query = {} }) {
    // Nobody in particular asks, so there is nobody's list to show.
    if (personId === undefined) return NOTHING;
    const ctx: ListContext = { env, db, workspace, now, person: { id: personId, role, ipHash: "" } };
    if (page === "setup") return { ...NOTHING, setup: role === "owner" ? await readSetup(ctx) : null };
    if (page === "reopen") return { ...NOTHING, reopen: await listReopens(ctx) };
    if (page === "activity") {
      const [own, team] = await Promise.all([showOwnActivity(ctx), role === "owner" ? showTeamActivity(ctx) : null]);
      return { ...NOTHING, own, team };
    }
    if (page === "at-risk") return { ...NOTHING, atRisk: await listDealsAtRisk(ctx, query.who?.slice(0, LONGEST)) };
    if (page === "leads") return { ...NOTHING, leads: await listNewLeads(ctx) };
    return { ...NOTHING, list: await listFollowups(ctx, query.who?.slice(0, LONGEST)) };
  },
});
