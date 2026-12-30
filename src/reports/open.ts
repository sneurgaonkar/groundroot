// Who may see which report. One copy serves everyone who may open its page, so
// whatever hands out a copy, or the rows behind it, asks here first.
import type { Role } from "../core/http.ts";
import type { ModuleManifest } from "../core/module.ts";
import { reaches } from "../core/reaches.ts";
import { REPORTS, reportsWith, type ReportId } from "../metrics/index.ts";
import manifest from "../modules/reports/module.json";

type Pages = Pick<ModuleManifest, "roles" | "pages">;
/** A report without a page of its own is nobody's. */
export const reportsFor = (role: Role, { roles, pages = [] }: Pages = manifest as Pages): ReportId[] =>
  REPORTS.filter((id) => roles.includes(role) && pages.some((page) => page.name === id && reaches(role, page)));

/** A number can be in more than one report. One that its reader may open is enough. */
export const mayLookUp = (role: Role, show: string, pages?: Pages): boolean => { const open = reportsFor(role, pages); return reportsWith(show).some((id) => open.includes(id)); };
