import { desc, sql } from "drizzle-orm";
import { aiState } from "../../ai/index.ts";
import { defineJob } from "../../core/module.ts";
import { campaigns } from "../../db/schema.ts";
import { readLinks } from "../../links/view.ts";
import { listDrafts } from "../../write/drafts.ts";
import { notMadeUp } from "../../write/material.ts";
import { listRecipes } from "../../write/recipes.ts";
import { listLibrary, ourFiles } from "../../write/library.ts";
import { readTopics } from "../../write/topics.ts";
import { approvedVoices, otherVoices, ownVoice } from "../../write/voice.ts";
import type { Body, Library, LinksBody, Topics, VoiceBody } from "./output.ts";

export const job = defineJob<Body | Library | LinksBody | Topics | VoiceBody>({
  // Drafts are written when someone asks for one, and each says itself when it was saved.
  schedule: null,
  synced: false,
  async read(ctx) {
    if (ctx.page === "links") return readLinks(ctx);
    const { db, env, now, role, page, workspace, personId = "" } = ctx;
    const canEdit = role !== "reader";
    if (page === "library") return { page, canEdit, files: await listLibrary(db, { id: personId, role }), ours: ourFiles() };
    if (page === "topics") return { page, ...await readTopics({ db, env, now, workspace }) };
    if (page === "voice") return { page, mine: await ownVoice(db, personId), others: canEdit ? await otherVoices(db, personId) : [] };
    const [ai, recipes, drafts, picks, voices] = await Promise.all([
      aiState(env, db, now),
      canEdit ? listRecipes(db) : [],
      listDrafts(db, !canEdit),
      canEdit ? db.select({ id: campaigns.id, name: campaigns.name, ended: sql<boolean>`${campaigns.status} = 'ended'`.mapWith(Boolean) }).from(campaigns).where(notMadeUp(campaigns.id)).orderBy(desc(campaigns.startsOn), campaigns.name).limit(100) : [],
      canEdit ? approvedVoices(db) : [],
    ]);
    return { canEdit, ai, recipes, drafts, campaigns: picks, voices };
  },
});
