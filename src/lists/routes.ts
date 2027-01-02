import { personOf } from "../brain/person.ts";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { route, type Route, type RouteContext } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { LIST_COLUMNS } from "./check.ts";
import { deleteList, openList, readList, saveList } from "./store.ts";
import { readPeople } from "./table.ts";
import { showList, toCsv } from "./words.ts";

const file = (text: string, name: string) => new Response(text, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"` } });
type Ctx = Pick<RouteContext<unknown, unknown>, "env" | "db" | "params" | "ipHash"> & { actor: { id: string } };
async function download({ env, db, params, actor, ipHash }: Ctx, which: "clean" | "taken_out", name: string): Promise<Response> {
  const { file: list } = await openList(env, db, params.id!, new Date());
  await auditInsert(db, { actorId: actor.id, action: "list.download", targetKind: "campaign", targetId: params.id!, result: "ok", ipHash });
  return file(toCsv(list, which), name);
}

export const listRoutes: Route[] = [
  route({ ...API.campaignList, handler: async ({ env, db, params }) => { const found = await readList(env, db, params.id!, new Date()); return { list: found && showList(found) }; } }),
  route({ ...API.checkList, handler: async (ctx) => {
    await takeTry(ctx.db, `list:${ctx.actor.id}`, 20);
    return showList(await saveList(ctx.env, ctx.db, personOf(ctx), ctx.params.id!, await readPeople(ctx.request.body, LIST_COLUMNS), new Date()));
  } }),
  route({ ...API.deleteList, handler: async (ctx) => { await deleteList(ctx.env, ctx.db, personOf(ctx), ctx.params.id!); return { ok: true as const }; } }),
  route({ ...API.cleanList, handler: (ctx) => download(ctx, "clean", "clean-list.csv") }),
  route({ ...API.takenOutList, handler: (ctx) => download(ctx, "taken_out", "taken-out.csv") }),
];
