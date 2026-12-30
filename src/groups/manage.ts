// Adding, changing and deciding about page groups. The rule is set before the
// launch: from that day on, the pages and the rule stay as they are.
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { mayEdit, type Person } from "../brain/person.ts";
import { pageAddress } from "../connectors/searches.ts";
import type { DECISIONS, groupPlan, groupRow } from "../core/api/groups.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { pageGroups, SAMPLE_PREFIX } from "../db/schema.ts";
import { readRule } from "../metrics/index.ts";

defineErrors({
  group_name_used: { status: 409, what: "Another page group already has this name.", next: "Pick another name. If you just added this group, reload the page: it may be there." },
  group_changed: { status: 409, what: "Someone else changed this page group while you had it open.", next: "Your text is still here. Save again to keep yours, or cancel to see theirs." },
  group_launched: { status: 409, what: "This group has launched, so only its name can change. The rule was set before the launch, and stays what it was.", next: "To follow other pages, add another group." },
  group_not_launched: { status: 409, what: "This group hasn't launched yet, so there is nothing to decide.", next: "Come back after the launch." },
  group_many: { status: 409, what: "You have as many page groups as Groundroot can follow.", next: "Delete one you no longer need, then try again." },
});

const MOST_GROUPS = 50;
type Plan = z.output<typeof groupPlan>;
const wrong = (field: string, why: string) => new AppError("bad_input", { [field]: why });
const note = (db: Db, by: Person, action: string, targetId: string) => auditInsert(db, { actorId: by.id, action, targetKind: "page_group", targetId, result: "ok", ipHash: by.ipHash });
const nameIsFree = (name: string, id: string) => sql`not exists (select 1 from page_groups where lower(name) = lower(${name}) and id <> ${id})`;

function checked({ pattern, urls, launchedOn, rule }: Plan, today: string) {
  if (pattern) {
    if (!/^(\/|https:\/\/)/.test(pattern)) throw wrong("pattern", "Start with / or https://, such as /for/ or https://www.example.com/for/.");
    if (pattern.replace(/^https:\/\/[^/]*/, "").replaceAll(/[/*]/g, "") === "") throw wrong("pattern", "This fits your whole website. Add the part that only these pages have.");
  } else if (!urls?.length) throw wrong("pattern", "Enter the start of the addresses, or list them.");
  const listed = pattern ? null : [...new Set(urls!.map((url) => {
    const address = /^https:/.test(url.trim()) ? pageAddress(url.trim()) : null;
    if (!address) throw wrong("urls", "Put one full address on each line, such as https://www.example.com/for/dentists. An address with an email in it can't be used.");
    return address;
  }))];
  if (launchedOn < today && rule) throw wrong("launchedOn", "This day has passed. A rule only counts if it is set before the launch: pick today or later, or follow the pages without a rule.");
  if (launchedOn >= today && !rule) throw wrong("rule.weeks", "Set the rule now. After the launch it's too late, because the first numbers would tempt you.");
  if (rule && rule.indexed === null && rule.clicks === null) throw wrong("rule.indexed", "Fill in at least one of the two.");
  return { pattern: pattern || null, urlsJson: listed, launchedOn, ruleJson: rule ?? {} };
}

export async function addGroup(db: Db, by: Person, plan: Plan, today: string): Promise<{ id: string }> {
  const id = newId(), now = new Date();
  await changeIf(db, { no_access: isOwner(db, by.id), group_name_used: nameIsFree(plan.name, id), group_many: sql`(select count(*) from page_groups) < ${MOST_GROUPS}` }, [
    db.insert(pageGroups).values({ id, name: plan.name, ...checked(plan, today), createdBy: by.id, createdAt: now, updatedAt: now }), note(db, by, "page_group.add", id),
  ]);
  return { id };
}

async function find(db: Db, id: string) {
  const [row] = await db.select().from(pageGroups).where(eq(pageGroups.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  return row;
}

export async function editGroup(db: Db, by: Person, id: string, { seen, ...plan }: Plan & { seen: number }, today: string): Promise<void> {
  const row = await find(db, id), launched = row.launchedOn <= today;
  const same = plan.pattern === row.pattern && JSON.stringify(plan.urls) === JSON.stringify(row.urlsJson) && plan.launchedOn === row.launchedOn && JSON.stringify(plan.rule) === JSON.stringify(shown(readRule(row.ruleJson)));
  if (launched && !same) throw new AppError("group_launched");
  const set = { name: plan.name, ...(!launched && checked(plan, today)), updatedAt: new Date(Math.max(Date.now(), seen + 1)) };
  await changeIf(db, { no_access: isOwner(db, by.id), group_changed: sql`exists (select 1 from page_groups where id = ${id} and updated_at = ${seen})`, group_name_used: nameIsFree(plan.name, id) }, [
    db.update(pageGroups).set(set).where(eq(pageGroups.id, id)), note(db, by, "page_group.edit", id),
  ]);
}

/** Safe to repeat: a second time finds nothing, and says so. */
export async function deleteGroup(db: Db, by: Person, id: string): Promise<void> {
  await find(db, id);
  await changeIf(db, { no_access: isOwner(db, by.id) }, [db.delete(pageGroups).where(eq(pageGroups.id, id)), note(db, by, "page_group.delete", id)]);
}

/** Only notes it. A person changes the website. */
export async function decide(db: Db, by: Person, id: string, decision: (typeof DECISIONS)[number], today: string): Promise<void> {
  const row = await find(db, id);
  if (row.launchedOn > today) throw new AppError("group_not_launched");
  if (row.decision === decision) return;
  const now = new Date();
  await changeIf(db, { no_access: mayEdit(db, by) }, [
    db.update(pageGroups).set({ decision, decidedBy: by.id, decidedAt: now, updatedAt: now }).where(and(eq(pageGroups.id, id), sql`${pageGroups.decision} is not ${decision}`)), note(db, by, "page_group.decide", id),
  ]);
}

const shown = (rule: ReturnType<typeof readRule>): Plan["rule"] => rule && { weeks: rule.weeks, indexed: rule.indexed, clicks: rule.clicks };
export async function listGroups(db: Db, today: string): Promise<z.output<typeof groupRow>[]> {
  const rows = await db.select().from(pageGroups).orderBy(pageGroups.name);
  return rows.map((row) => ({ id: row.id, name: row.name, pattern: row.pattern, urls: row.urlsJson, launchedOn: row.launchedOn, rule: shown(readRule(row.ruleJson)), launched: row.launchedOn <= today, sample: row.id.startsWith(SAMPLE_PREFIX), seen: row.updatedAt.getTime() }));
}
