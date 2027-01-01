import type { z } from "zod";
import { API, bridgePart, metricId, type numbersBoard, type rowsView } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { definitions, METRICS, presetPeriod, readBoard, readBridgeRows, readRows, readTargets, type MetricsContext } from "./index.ts";
import { checkPeriod } from "./periods.ts";

const open = async (db: Db): Promise<MetricsContext> => ({ db, workspace: await getWorkspace(db), now: new Date() });

export const metricRoutes: Route[] = [
  route({
    ...API.numbers,
    handler: async ({ db, query: { period, from, to } }): Promise<z.output<typeof numbersBoard>> => {
      const ctx = await open(db);
      if ((from === undefined) !== (to === undefined)) throw new AppError("period_not_usable");
      const days = from !== undefined && to !== undefined ? checkPeriod(ctx, { from, to }) : presetPeriod(ctx, period ?? "last_week");
      const [board, targets] = await Promise.all([readBoard(ctx, METRICS, days), readTargets(ctx)]);
      return { ...board, targets };
    },
  }),
  route({
    ...API.numberRows,
    handler: async ({ db, params, query: { from, to, ...page } }): Promise<z.output<typeof rowsView>> => {
      const id = metricId.safeParse(params.metric);
      if (!id.success) throw new AppError("not_found");
      const ctx = await open(db);
      const [found, all] = await Promise.all([readRows(ctx, id.data, { from, to }, page), definitions(ctx)]);
      return { definition: all.find((one) => one.id === id.data)!, period: { from, to }, currency: ctx.workspace.currency, ...found };
    },
  }),
  route({
    ...API.bridgeRows,
    handler: async ({ db, params, query: { from, to, after } }): Promise<z.output<typeof rowsView>> => {
      const part = bridgePart.safeParse(params.part);
      if (!part.success) throw new AppError("not_found");
      const ctx = await open(db);
      return { definition: null, period: { from, to }, currency: ctx.workspace.currency, ...(await readBridgeRows(ctx, part.data, { from, to }, { after })) };
    },
  }),
];
