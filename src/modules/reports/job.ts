import { askModel } from "../../ai/index.ts";
import { reportId } from "../../core/api/reports.ts";
import { defineJob } from "../../core/module.ts";
import { queueInWords } from "../../groups/check.ts";
import { emailsToTest, readGroup, readGroups } from "../../metrics/index.ts";
import { reportsFor } from "../../reports/open.ts";
import { REASON_TABLES, writeReasons } from "../../reports/reasons.ts";
import { readPlain, readReport, refreshReport } from "../../reports/saved.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // Copies are made after each sync, whether this page is on or off. The content report also needs the night's
  // look at the website, which comes after the syncs. Then the AI may word the new reasons in it.
  schedule: { at: "06:20" },
  tables: [...REASON_TABLES, "report_cache", "facts"],
  async run({ db, env, now, workspace }) {
    const ctx = { db, now, workspace };
    await refreshReport(ctx, "content");
    // Only here: the list of modules holds this file too.
    const { recipeOf } = await import("../../ask/answer.ts");
    return writeReasons(ctx, { env, ask: askModel, recipe: await recipeOf(db, "reports") });
  },
  async read({ db, now, workspace, role, page, query }) {
    const ctx = { db, now, workspace };
    if (page === "groups") {
      const [groups, queue, group] = await Promise.all([readGroups(ctx), queueInWords(db), query?.group ? readGroup(ctx, query.group, role !== "reader") : null]);
      return { page, groups, queue, group };
    }
    if (page === "ab") return { page, emails: await emailsToTest(ctx) };
    const asked = reportId.safeParse(page).data;
    if (asked) return { page: asked, ...await readReport(ctx, asked) };
    const reports = await Promise.all(reportsFor(role).map((id) => readPlain(ctx, id)));
    // Not every company has a product that people sign up for, or wants its events counted. And not every one has uploaded its emails or connected its billing.
    const shown = reports.filter(({ report: { report, numbers } }) => (report !== "signups" && report !== "events" && report !== "email" && report !== "revenue") || numbers.some((one) => one.value !== null));
    return { page: "all", reports: shown.map(({ report: { report, main, period } }) => ({ report, main, period })) };
  },
});
