import { desc, sql } from "drizzle-orm";
import { aiState } from "../../ai/index.ts";
import { defineJob } from "../../core/module.ts";
import { campaigns } from "../../db/schema.ts";
import { listDrafts } from "../../write/drafts.ts";
import { notMadeUp } from "../../write/material.ts";
import { listRecipes } from "../../write/recipes.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // Drafts are written when someone asks for one, and each says itself when it was saved.
  schedule: null,
  synced: false,
  async read({ db, env, now, role }) {
    const canEdit = role !== "reader";
    const [ai, recipes, drafts, picks] = await Promise.all([
      aiState(env, db, now),
      canEdit ? listRecipes(db) : [],
      listDrafts(db, !canEdit),
      canEdit ? db.select({ id: campaigns.id, name: campaigns.name, ended: sql<boolean>`${campaigns.status} = 'ended'`.mapWith(Boolean) }).from(campaigns).where(notMadeUp(campaigns.id)).orderBy(desc(campaigns.startsOn), campaigns.name).limit(100) : [],
    ]);
    return { canEdit, ai, recipes, drafts, campaigns: picks };
  },
});
