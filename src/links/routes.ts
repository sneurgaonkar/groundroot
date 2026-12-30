import { and, eq, sql } from "drizzle-orm";
import { askModel } from "../ai/index.ts";
import { mayEdit, personOf } from "../brain/person.ts";
import { PER_PAGE, PER_TARGET } from "../core/api/links.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { API } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { linkSuggestions } from "../db/schema.ts";
import { csvLine } from "../ops/audit.ts";
import { lookForLinks } from "./look.ts";
import { suggestions } from "./view.ts";

defineErrors({
  links_full: { status: 409, what: `This page has ${PER_PAGE} links already, or ${PER_TARGET} others lead to the same page.`, next: "Say no to one of those first." },
});

export const linksRoutes: Route[] = [
  route({
    ...API.lookForLinks,
    handler: async ({ env, db, actor, ipHash, body }) => {
      const { looked, found, left } = await lookForLinks({ env, db, ask: askModel, fetcher: (url, init) => fetch(url, init), now: new Date() }, () => body.start, undefined,
        () => auditInsert(db, { actorId: actor.id, action: "links.look", targetKind: "website", result: "ok", ipHash }));
      return { looked, found, left };
    },
  }),
  route({
    ...API.exportLinks,
    handler: async ({ db, actor, ipHash }) => {
      await takeTry(db, `links-export:${actor.id}`, 20);
      await auditInsert(db, { actorId: actor.id, action: "links.export", targetKind: "website", result: "ok", ipHash });
      const { rows, titles } = await suggestions(db, "approved");
      const lines = rows.map((one) => csvLine([one.fromUrl, titles.get(one.fromUrl) ?? "", one.sentence, one.phrase, one.toUrl, titles.get(one.toUrl) ?? ""]));
      // The first character tells Excel that the words are in UTF-8.
      return new Response(`\ufeff${csvLine(["Page", "Page title", "Sentence on the page", "Words to link", "Link to", "Title of that page"])}${lines.join("")}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="groundroot-internal-links.csv"' } });
    },
  }),
  route({
    ...API.decideLink,
    handler: async (ctx) => {
      const { db, body: { to } } = ctx, by = personOf(ctx), id = ctx.params.id!;
      const [row] = await db.select().from(linkSuggestions).where(eq(linkSuggestions.id, id)).limit(1);
      if (!row) throw new AppError("not_found");
      if (row.status === to) return; // pressed twice
      const others = (column: "from_url" | "to_url", value: string) => sql`(select count(*) from link_suggestions where ${sql.raw(column)} = ${value} and status <> 'rejected' and id <> ${id})`;
      await changeIf(db, {
        no_access: mayEdit(db, by), not_found: sql`exists (select 1 from link_suggestions where id = ${id})`,
        ...(to !== "rejected" && { links_full: sql`${others("from_url", row.fromUrl)} < ${PER_PAGE} and ${others("to_url", row.toUrl)} < ${PER_TARGET}` }),
      }, [
        db.update(linkSuggestions).set({ status: to, decidedBy: to === "open" ? null : by.id, decidedAt: to === "open" ? null : new Date() }).where(and(eq(linkSuggestions.id, id))),
        auditInsert(db, { actorId: by.id, action: "links.decide", targetKind: "link_suggestion", targetId: id, result: "ok", ipHash: by.ipHash }),
      ]);
    },
  }),
];
