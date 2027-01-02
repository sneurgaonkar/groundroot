import type { z } from "zod";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { reportId, type reportRowsView, type savedReport } from "../core/api/reports.ts";
import type { Db } from "../db/index.ts";
import { reportRows, type MetricsContext } from "../metrics/index.ts";
import { mayLookUp, reportsFor } from "./open.ts";
import { refreshReport } from "./saved.ts";

const open = async (db: Db): Promise<MetricsContext> => ({ db, workspace: await getWorkspace(db), now: new Date() });

export const reportRoutes: Route[] = [
  route({
    ...API.refreshReport,
    handler: async ({ db, actor, params }): Promise<z.output<typeof savedReport> & { made: boolean }> => {
      const id = reportId.safeParse(params.report);
      if (!id.success || !reportsFor(actor.role).includes(id.data)) throw new AppError("not_found");
      await takeTry(db, `report:${actor.id}`, 60);
      return refreshReport(await open(db), id.data);
    },
  }),
  route({
    ...API.reportRows,
    handler: async ({ db, actor, params, query: { from, to, ...more } }): Promise<z.output<typeof reportRowsView>> => {
      if (!mayLookUp(actor.role, params.show!)) throw new AppError("not_found");
      const ctx = await open(db);
      return { period: { from, to }, currency: ctx.workspace.currency, ...await reportRows(ctx, params.show!, { from, to }, { ...more, sees: actor.role !== "reader" || ctx.workspace.readersSeeTranscripts }) };
    },
  }),
];
