// The part of Settings about page groups: which pages were launched together,
// and the rule for going on, set before the launch.
import { useState } from "react";
import { Link } from "react-router";
import { RULE_WEEKS } from "../core/api/groups.ts";
import type { Returns } from "../core/contract.ts";
import { call } from "./api.ts";
import { Field, Form, SelectField, TextAreaField } from "./form.tsx";
import { day, dayOf, plural } from "./format.ts";
import { Button, Confirm, Dialog, Load, Rows, Section, Tag } from "./parts.tsx";
import { useSignedIn } from "./session.tsx";
import { useLoad } from "./use.ts";

type Group = Returns<"pageGroups">["groups"][number];

const WEEKS = RULE_WEEKS.map((weeks) => ({ value: String(weeks), label: `${weeks} weeks` }));
const whole = (text: string): number | null => (text.trim() === "" ? null : Number(text));

export function PageGroups() {
  const list = useLoad("pageGroups");
  const { say } = useSignedIn();
  const [open, setOpen] = useState<Group | "new" | null>(null);
  const [removing, setRemoving] = useState<Group | null>(null);
  const covers = ({ pattern, urls }: Group) => pattern ?? plural(urls?.length ?? 0, "address", "addresses");
  return (
    <Section title="Page groups" id="page-groups" note="Similar pages that you launch together. Each group gets a report: what Google has of them, how each wave did, and whether your rule says to go on.">
      <Load from={list} name="your page groups" rows={2}>
        {({ groups }) => (
          <>
            {groups.length === 0 ? <p className="muted">No page groups yet. Add one before you launch, so that your rule is set before the first numbers come in.</p> : (
              <Rows empty="" items={groups.map((group) => ({
                id: group.id, title: <Link to={`/m/reports/groups?group=${encodeURIComponent(group.id)}`}>{group.name}</Link>, detail: `${covers(group)}. Launch: ${day(group.launchedOn)}`,
                aside: <>{group.sample && <Tag>Sample</Tag>}<Button kind="quiet" label={`Edit ${group.name}`} onClick={() => setOpen(group)}>Edit</Button><Button kind="quiet" label={`Delete ${group.name}`} onClick={() => setRemoving(group)}>Delete</Button></>,
              }))} />
            )}
            <div className="actions"><Button onClick={() => setOpen("new")}>Add a page group</Button></div>
          </>
        )}
      </Load>
      {open && <GroupForm group={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={async (name) => { setOpen(null); await list.reload(); say(`"${name}" is saved.`); }} />}
      {removing && (
        <Confirm title={`Delete "${removing.name}"?`} yes="Delete it" busyLabel="Deleting…" danger onClose={() => setRemoving(null)} onYes={async () => {
          await call("deletePageGroup", { params: { id: removing.id } });
          await list.reload();
          say("The page group is deleted.");
        }}><p>Its report, its rule and what was decided go. Your website and its numbers stay as they are.</p></Confirm>
      )}
    </Section>
  );
}

function GroupForm({ group, onClose, onSaved }: { group: Group | null; onClose: () => void; onSaved: (name: string) => Promise<void> }) {
  const { workspace } = useSignedIn();
  const today = dayOf(new Date().toISOString(), workspace.timeZone);
  const [how, setHow] = useState(group?.urls ? "list" : "pattern");
  const [weeks, setWeeks] = useState(group ? String(group.rule?.weeks ?? "none") : "4");
  const locked = group?.launched ?? false;
  return (
    <Dialog title={group ? `Edit "${group.name}"` : "Add a page group"} onClose={onClose}>
      <Form submit={group ? "Save" : "Add the group"} busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
        const plan = group && locked ? { name: read("name"), pattern: group.pattern, urls: group.urls, launchedOn: group.launchedOn, rule: group.rule } : {
          name: read("name"), pattern: how === "pattern" ? read("pattern") : null, urls: how === "list" ? read("urls").split(/\s+/).filter(Boolean) : null, launchedOn: read("launchedOn"),
          rule: weeks === "none" ? null : { weeks: Number(weeks), indexed: whole(read("rule.indexed")), clicks: whole(read("rule.clicks")) },
        };
        if (group) await call("editPageGroup", { params: { id: group.id }, body: { ...plan, seen: group.seen } });
        else await call("addPageGroup", { body: plan });
        await onSaved(plan.name);
      }}>
        <Field name="name" label="Name" defaultValue={group?.name} autoComplete="off" hint="Such as: Pages for each specialty" />
        {locked ? <p className="muted">This group has launched. Its pages, its launch day and its rule stay as they were set, so that the result means something.</p> : (
          <>
            <SelectField name="how" label="Which pages?" value={how} onChange={setHow} options={[{ value: "pattern", label: "All with the same start" }, { value: "list", label: "A list of addresses" }]} />
            {how === "pattern"
              ? <Field name="pattern" label="Their addresses start with" defaultValue={group?.pattern ?? ""} autoComplete="off" hint="Such as /for/ or /*/shift-planner. A * stands for anything. Pages added later belong to it too." />
              : <TextAreaField name="urls" label="Addresses, one on each line" rows={6} defaultValue={group?.urls?.join("\n") ?? ""} hint="Full addresses, 1,000 at most. Each has to be in your website's sitemap." />}
            <Field name="launchedOn" type="date" label="Launch day" defaultValue={group?.launchedOn ?? ""} hint={`Today is ${today}. Pages that were online more than a week before it aren't counted.`} />
            <SelectField name="rule.weeks" label="When do you decide?" value={weeks} onChange={setWeeks} options={[...WEEKS.map((one) => ({ ...one, label: `${one.label} after the launch` })), { value: "none", label: "No rule, they are online already" }]} />
            {weeks !== "none" && (
              <>
                <p className="muted">Go on if all of this is true by then. After the launch day begins, it can't be changed.</p>
                <Field name="rule.indexed" type="number" inputMode="numeric" min={1} max={100} label="Percent of the pages in Google's index, at least" defaultValue={group?.rule ? group.rule.indexed ?? "" : 60} hint="Leave it empty if it doesn't matter." />
                <Field name="rule.clicks" type="number" inputMode="numeric" min={1} label="Clicks from Google, for all pages together, at least" defaultValue={group?.rule?.clicks ?? ""} hint="Leave it empty if it doesn't matter." />
              </>
            )}
          </>
        )}
      </Form>
    </Dialog>
  );
}
