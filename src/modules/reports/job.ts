import { askModel } from "../../ai/index.ts";
import { reportId } from "../../core/api/reports.ts";
import { defineJob } from "../../core/module.ts";
import { reportsFor } from "../../reports/open.ts";
import { REASON_TABLES, writeReasons } from "../../reports/reasons.ts";
import { readReport, refreshReport } from "../../reports/saved.ts";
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
  async read({ db, now, workspace, role, page }) {
    const ctx = { db, now, workspace };
    const asked = reportId.safeParse(page).data;
    if (asked) return { page: asked, ...await readReport(ctx, asked) };
    const reports = await Promise.all(reportsFor(role).map((id) => readReport(ctx, id)));
    // Not every company has a product that people sign up for.
    const shown = reports.filter(({ report: { report, numbers } }) => report !== "signups" || numbers.some((one) => one.value !== null));
    return { page: "all", reports: shown.map(({ report: { report, main, period } }) => ({ report, main, period })) };
  },
});
