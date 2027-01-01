import type { z } from "zod";
import type { Db } from "../db/index.ts";
import { workspace } from "../db/schema.ts";
import { connectedChat } from "../connectors/notes.ts";
import { auditInsert } from "./audit.ts";
import { changeIf, isOwner } from "./auth/guard.ts";
import type { ChatTool } from "./chat.ts";
import { API, type workspaceView } from "./contract.ts";
import { AppError } from "./errors.ts";
import { route, type Route } from "./http.ts";
import type { Workspace } from "./module.ts";

/** The one workspace row. It exists from setup on. */
export async function getWorkspace(db: Db): Promise<Workspace> {
  const [row] = await db.select().from(workspace).limit(1);
  if (!row) throw new AppError("not_found");
  return row;
}

export function showWorkspace(row: Workspace, chat: readonly ChatTool[]): z.output<typeof workspaceView> {
  const { name, currency, timeZone, weekStartsOn, fiscalYearStartMonth, readersSeeTranscripts, morningNote, sellsByUsage } = row;
  return { name, currency, timeZone, weekStartsOn, fiscalYearStartMonth, readersSeeTranscripts, morningNote, sellsByUsage, chat: [...chat] };
}

export const settingsRoutes: Route[] = [
  route({
    ...API.settings,
    handler: async ({ db, actor, body, ipHash }) => {
      if (Object.keys(body).length > 0) {
        await changeIf(db, { no_access: isOwner(db, actor.id) }, [
          db.update(workspace).set(body),
          auditInsert(db, { actorId: actor.id, action: "settings.change", targetKind: "workspace", targetId: "workspace", result: "ok", ipHash }),
        ]);
      }
      return showWorkspace(...(await Promise.all([getWorkspace(db), connectedChat(db)])));
    },
  }),
];
