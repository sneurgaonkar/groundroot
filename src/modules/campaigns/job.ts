import { desc, eq, sql } from "drizzle-orm";
import { localDay } from "../../core/dates.ts";
import { defineJob } from "../../core/module.ts";
import { campaigns, changes, forms, user } from "../../db/schema.ts";
import { readCampaignResults } from "../../metrics/index.ts";
import type { Body } from "./output.ts";

const MOST = 200;
const MOST_CHANGES = 30;
const MOST_FORMS = 100;

export const job = defineJob<Body>({
  schedule: null,
  async read({ db, now, workspace, role }) {
    const canEdit = role !== "reader";
    const [rows, all, changeRows, people, formRows] = await Promise.all([
      db.select({ row: campaigns, owner: user.name }).from(campaigns).leftJoin(user, eq(user.id, campaigns.ownerId))
        .orderBy(sql`${campaigns.status} = 'ended'`, desc(sql`coalesce(${campaigns.startsOn}, '9999')`), campaigns.id).limit(MOST),
      db.select({ id: campaigns.id, name: campaigns.name, linkTag: campaigns.linkTag, matchRules: campaigns.matchRules, startsOn: campaigns.startsOn, endsOn: campaigns.endsOn }).from(campaigns),
      db.select().from(changes).orderBy(desc(changes.happenedOn), desc(changes.createdAt), desc(changes.id)).limit(MOST_CHANGES),
      canEdit ? db.select({ id: user.id, name: user.name }).from(user).orderBy(user.name).limit(200) : [],
      canEdit ? db.select({ id: forms.id, name: forms.name }).from(forms).where(eq(forms.isActive, true)).orderBy(forms.name, forms.id).limit(MOST_FORMS) : [],
    ]);
    const { results, unplanned } = await readCampaignResults({ db, now, workspace }, all);
    return {
      today: localDay(now, workspace.timeZone), weekStartsOn: workspace.weekStartsOn, currency: workspace.currency, canEdit,
      campaigns: rows.map(({ row, owner }) => ({
        id: row.id, name: row.name, goal: row.goal, audience: row.audience, channel: row.channel, startsOn: row.startsOn, endsOn: row.endsOn, budget: row.budget, currency: row.currency, linkTag: row.linkTag, plannedLeads: row.plannedLeads, matchRules: row.matchRules ?? [], formIds: row.formIds ?? [],
        status: row.status, ownerId: row.ownerId, owner, steps: row.checklistJson, links: row.linksJson ?? [], version: row.updatedAt.getTime(), result: results.get(row.id)!,
      })),
      leftOut: all.length - rows.length,
      unplanned: unplanned.map(({ label, platform, channel, spend, currency, firstDay }) => ({ label, platform, channel, spend, currency, firstDay })),
      changes: changeRows.map(({ id, kind, title, channel, happenedOn, origin }) => ({ id, kind, title, channel, happenedOn, byHand: origin === "manual" })),
      people,
      forms: formRows,
    };
  },
});
