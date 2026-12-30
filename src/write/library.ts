// The team's own library of AI skills, prompts and recipes. A file is text: we never run it,
// show it as a page, search it or give it to an AI. An owner approves each before others see it.
import { and, desc, eq, exists, getTableColumns, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { libraryFile, libraryRow, writeApi } from "../core/api/write.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Actor, Role } from "../core/http.ts";
import type { Db } from "../db/index.ts";
import { libraryItems, people, user } from "../db/schema.ts";
import { writeRecipe } from "../recipes/format.ts";
import { RECIPES } from "../recipes/index.ts";
import { type Found, namesIn, scan } from "./scan.ts";

defineErrors({
  library_private: { status: 400, what: "Nothing was saved, because the file holds a key or personal data.", next: "Take out what the marked fields name, then save again. If a key was real, change it where it came from." },
  library_unsafe: { status: 409, what: "This file can't be approved, because it holds a key or personal data.", next: "Edit it: when you save, we say which lines. Or refuse it." },
  library_changed: { status: 409, what: "Someone changed this file since you opened it, so nothing was saved.", next: "Copy what you typed, reload the page and look at the newest version." },
  library_full: { status: 409, what: "The library holds 300 files, which is the most we keep.", next: "Delete one that nobody uses, then add this one again." },
});

type Row = z.output<typeof libraryRow>;
type File = z.output<typeof libraryFile>;
type Saved = z.output<(typeof writeApi)["saveLibraryFile"]["body"]>;
type By = { db: Db; actor: Actor; ipHash: string };
const MOST = 300;
const MOST_NAMED = 5;
const OURS = "ours:";

/** An owner sees all of them, and the author their own. Everyone else sees what is approved. */
const seenBy = ({ id, role }: { id: string; role: Role }): SQL | undefined => (role === "owner" ? undefined : or(eq(libraryItems.status, "approved"), and(sql`${role === "editor"}`, eq(libraryItems.createdBy, id))));

type Item = typeof libraryItems.$inferSelect;
/** For the list, without the text. */
const { body: _text, ...LISTED } = getTableColumns(libraryItems);
const view = (item: Omit<Item, "body">, author: string | null, actor: { id: string; role: Role }): Row => ({
  id: item.id, kind: item.kind, title: item.title, purpose: item.purpose, needs: item.needs, worksWith: item.worksWith, status: item.status,
  author, isMine: item.createdBy === actor.id, savedAt: item.updatedAt.toISOString(), mark: markOf(item),
});
/** The moment of the last change, which every change moves on. */
const markOf = (item: Pick<Item, "updatedAt">) => String(item.updatedAt.getTime());

export async function listLibrary(db: Db, actor: { id: string; role: Role }): Promise<Row[]> {
  const rows = await db.select({ item: LISTED, author: user.name }).from(libraryItems).leftJoin(user, eq(user.id, libraryItems.createdBy)).where(seenBy(actor)).orderBy(desc(libraryItems.updatedAt), libraryItems.id).limit(MOST);
  return rows.map(({ item, author }) => view(item, author, actor));
}

/** Ours, as they ship. An owner's own wording of one stays under Write. */
export const ourFiles = (): { id: string; title: string; purpose: string }[] => [...RECIPES].map(([name, recipe]) => ({ id: OURS + name, title: recipe.title, purpose: recipe.about }));

export async function readLibraryFile({ db, actor }: Omit<By, "ipHash">, id: string): Promise<File> {
  const ours = id.startsWith(OURS) ? RECIPES.get(id.slice(OURS.length)) : undefined;
  if (ours) return { id, kind: "recipe", title: ours.title, purpose: ours.about, needs: null, worksWith: [], status: "approved", author: null, isMine: false, savedAt: null, mark: "ours", body: writeRecipe(ours) };
  const [row] = await db.select({ item: libraryItems, author: user.name }).from(libraryItems).leftJoin(user, eq(user.id, libraryItems.createdBy)).where(and(eq(libraryItems.id, id), seenBy(actor)));
  if (!row) throw new AppError("not_found");
  return { ...view(row.item, row.author, actor), body: row.item.body };
}

type Text = { title: string; purpose: string; needs: string | null; worksWith: readonly string[]; body: string };
/** By field: which lines hold what. The names of the people in the CRM count too, and our own people don't. */
export async function problemsIn(db: Db, { title, purpose, needs, worksWith, body }: Text): Promise<Record<string, string>> {
  const parts = Object.entries({ title, purpose, needs: needs ?? "", worksWith: worksWith.join(", "), body });
  const names = parts.map(([field, text]) => [field, namesIn(text)] as const);
  const known = new Set<string>();
  const all = names.flatMap(([, found]) => [...found]);
  if (all.length > 0) {
    // SQLite makes only A to Z small, so a name with other letters is found the way it is written.
    const small = JSON.stringify(all.map(([name]) => name)), written = JSON.stringify(all.map(([, one]) => one.written));
    const rows = await db.selectDistinct({ name: people.name }).from(people).where(and(eq(people.isInternal, false), sql`(lower(${people.name}) in (select value from json_each(${small})) or ${people.name} in (select value from json_each(${written})))`));
    for (const { name } of rows) known.add(name!.toLowerCase());
  }
  return Object.fromEntries(parts.flatMap(([field, text], i) => {
    const found: Found[] = [...scan(text), ...[...names[i]![1]].flatMap(([name, { lines }]) => (known.has(name) ? lines.map((line) => ({ line, kind: "the name of someone in your CRM" })) : []))].sort((a, b) => a.line - b.line);
    if (found.length === 0) return [];
    const said = [...new Set(found.map(({ line, kind }) => `Line ${line} holds ${kind}.`))];
    return [[field, [...said.slice(0, MOST_NAMED), ...(said.length > MOST_NAMED ? [`And ${said.length - MOST_NAMED} more.`] : [])].join(" ")]];
  }));
}

const own = (db: Db, id: string, actorId: string) => exists(db.select({ id: libraryItems.id }).from(libraryItems).where(and(eq(libraryItems.id, id), eq(libraryItems.createdBy, actorId))));
/** Still an editor or owner, and theirs unless they are an owner. */
const mayChange = (db: Db, id: string, actorId: string) => or(isOwner(db, actorId), and(isEditor(db, actorId), own(db, id, actorId)))!;
const isEditor = (db: Db, id: string) => exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, id), eq(user.role, "editor"))));
const unchanged = (db: Db, id: string, mark: string) => exists(db.select({ id: libraryItems.id }).from(libraryItems).where(and(eq(libraryItems.id, id), eq(libraryItems.updatedAt, new Date(Number(mark))))));
const after = (mark: string) => new Date(Math.max(Date.now(), Number(mark) + 1));

/** `mark` is null for a new file. Whatever changes goes back to an owner. */
export async function saveLibraryFile({ db, actor, ipHash }: By, id: string, { mark, ...file }: Saved): Promise<File> {
  if (id.startsWith(OURS)) throw new AppError("not_found");
  const text = { ...file, body: file.body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") };
  const problems = await problemsIn(db, text);
  if (Object.keys(problems).length > 0) throw new AppError("library_private", problems);
  const [now] = await db.select().from(libraryItems).where(eq(libraryItems.id, id));
  const same = now && (["kind", "title", "purpose", "needs", "body"] as const).every((name) => now[name] === text[name]) && JSON.stringify(now.worksWith) === JSON.stringify(text.worksWith);
  // The same request again.
  if (same && (mark === null ? now.createdBy === actor.id : now.status === "waiting" && Number(mark) < now.updatedAt.getTime())) return readLibraryFile({ db, actor }, id);
  if (mark === null && now) throw new AppError("library_changed");
  if (mark !== null && !now) throw new AppError("not_found");
  const log = (action: string) => auditInsert(db, { actorId: actor.id, action, targetKind: "library", targetId: id, result: "ok", ipHash });
  if (mark === null) {
    await changeIf(db, { no_access: or(isOwner(db, actor.id), isEditor(db, actor.id))!, library_full: sql`(select count(*) from ${libraryItems}) < ${MOST}` }, [db.insert(libraryItems).values({ id, ...text, status: "waiting", createdBy: actor.id }), log("library.add")]);
  } else {
    await changeIf(db, { no_access: mayChange(db, id, actor.id), library_changed: unchanged(db, id, mark) }, [
      db.update(libraryItems).set({ ...text, status: "waiting", approvedBy: null, approvedAt: null, updatedAt: after(mark) }).where(eq(libraryItems.id, id)), log("library.edit"),
    ]);
  }
  return readLibraryFile({ db, actor }, id);
}

/** The owner's yes counts for the text they had on the screen, and it is looked through once more. */
export async function decideLibraryFile({ db, actor, ipHash }: By, id: string, to: "approved" | "refused" | "retired", mark: string): Promise<File> {
  const now = await readLibraryFile({ db, actor }, id);
  if (id.startsWith(OURS)) throw new AppError("not_found");
  if (now.status === to) return now;
  if (now.mark !== mark || (to === "retired") !== (now.status === "approved")) throw new AppError("library_changed");
  if (to === "approved" && Object.keys(await problemsIn(db, now)).length > 0) throw new AppError("library_unsafe");
  await changeIf(db, { no_access: isOwner(db, actor.id), library_changed: unchanged(db, id, mark) }, [
    db.update(libraryItems).set({ status: to, ...(to === "approved" && { approvedBy: actor.id, approvedAt: new Date() }), updatedAt: after(mark) }).where(eq(libraryItems.id, id)),
    auditInsert(db, { actorId: actor.id, action: { approved: "library.approve", refused: "library.refuse", retired: "library.retire" }[to], targetKind: "library", targetId: id, result: "ok", ipHash }),
  ]);
  return readLibraryFile({ db, actor }, id);
}

/** Asking twice changes nothing more and leaves one line in the activity log. */
export async function deleteLibraryFile({ db, actor, ipHash }: By, id: string): Promise<void> {
  const [there] = await db.select({ id: libraryItems.id }).from(libraryItems).where(eq(libraryItems.id, id));
  if (!there) return;
  await changeIf(db, { no_access: mayChange(db, id, actor.id) }, [
    db.delete(libraryItems).where(eq(libraryItems.id, id)),
    auditInsert(db, { actorId: actor.id, action: "library.delete", targetKind: "library", targetId: id, result: "ok", ipHash }),
  ]);
}
