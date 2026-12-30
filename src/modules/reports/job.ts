import { reportId } from "../../core/api/reports.ts";
import { defineJob } from "../../core/module.ts";
import { reportsFor } from "../../reports/open.ts";
import { readReport } from "../../reports/saved.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // Copies are made after each sync, whether this page is on or off.
  schedule: null,
  async read({ db, now, workspace, role, page }) {
    const ctx = { db, now, workspace };
    const asked = reportId.safeParse(page).data;
    if (asked) return { page: asked, ...await readReport(ctx, asked) };
    const reports = await Promise.all(reportsFor(role).map((id) => readReport(ctx, id)));
    return { page: "all", reports: reports.map(({ report: { report, main, period } }) => ({ report, main, period })) };
  },
});
