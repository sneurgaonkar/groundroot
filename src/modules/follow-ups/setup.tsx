// For owners: which person is which owner in the CRM, and the numbers in the rules.
import { useState } from "react";
import { Link } from "react-router";
import { checkValue } from "../../brain/values.ts";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { Button, Dialog, LateNote, Load, Rows, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { ruleSentence } from "./words.ts";

type Data = Returns<"followupSetup">;
type Owner = Data["owners"][number];
const KEY = "definition.follow_up";
const BY_EMAIL = "";
/** As in src/metrics/followups.ts, which a page can't load. A test compares them. */
export const USUAL_LEAD_HOURS = 4;

export function Setup({ came }: { came: Returns<"followupSetup"> | null }) {
  const loaded = useLoad("followupSetup", undefined, undefined, true, came);
  return <Load from={loaded} name="who is who">{(data) => <div className="columns"><People data={data} reload={loaded.reload} /><Rules key={data.ruleFact} data={data} reload={loaded.reload} /></div>}</Load>;
}

function People({ data: { owners, people }, reload }: { data: Data; reload: () => Promise<void> }) {
  const { say } = useSignedIn();
  const [open, setOpen] = useState<Owner | null>(null);
  const nameOf = (id: string | null) => people.find((one) => one.id === id)?.name;
  return (
    <Section title="Who is who in your CRM" note="The same email address links someone by itself. If that's wrong or missing, pick the right person. Each person sees the follow-ups of the name they are linked to, and owners can see everyone's.">
      <Rows empty="Your CRM hasn't sent the names of its owners yet. They come with the next sync, if the key may read them." items={owners.map((one) => ({
        id: one.id, title: one.name, detail: one.personId ? `Is ${nameOf(one.personId)} here` : "Nobody here yet",
        aside: <>{one.how && <Tag>{one.how === "email" ? "Same email" : "Picked by an owner"}</Tag>}{!one.isActive && <Tag>Left the CRM</Tag>}<Button kind="quiet" label={`Change who ${one.name} is`} onClick={() => setOpen(one)}>Change</Button></>,
      }))} />
      {open && (
        <Dialog title={`Who is ${open.name}?`} onClose={() => setOpen(null)}>
          <Form submit="Save" busyLabel="Saving…" onCancel={() => setOpen(null)} onSubmit={async (read) => {
            await call("linkOwner", { params: { id: open.id }, body: { personId: read("person") || null } });
            say("Saved.");
            await reload();
            setOpen(null);
          }}>
            <SelectField name="person" label="The person in Groundroot" value={open.how === "chosen" ? open.personId! : BY_EMAIL} options={[{ value: BY_EMAIL, label: "Whoever has the same email address" }, ...people.map(({ id, name }) => ({ value: id, label: name }))]} hint="This person will see the follow-ups of this name, and its activity too, unless they are an owner of the workspace. Owners see only the activity that has their own email." />
          </Form>
        </Dialog>
      )}
    </Section>
  );
}

function Rules({ data: { rules, rulesFrom, ruleFact }, reload }: { data: Data; reload: () => Promise<void> }) {
  const { say } = useSignedIn();
  const canOpen = useCanOpen();
  const save = async (read: (name: string) => string) => {
    const [replyDays, leadHours, meetingDays, quietDays] = ["reply", "lead", "meeting", "quiet"].map((name) => {
      const typed = read(name).trim();
      const [least, most] = name === "quiet" ? [2, 90] : name === "lead" ? [1, 80] : [1, 20];
      if (!/^\d{1,3}$/.test(typed) || Number(typed) < least || Number(typed) > most) throw checkFields({ [name]: `Enter a whole number from ${least} to ${most}.` });
      return Number(typed);
    }) as [number, number, number, number];
    const checked = checkValue(KEY, { reply_business_days: replyDays, meeting_business_days: meetingDays, quiet_days: quietDays,
      // Left out while it is the usual one, so that the version before this can still read the fact.
      ...(leadHours !== USUAL_LEAD_HOURS && { lead_hours: leadHours }) });
    if ("problem" in checked) throw checkFields({ reply: checked.problem });
    await call("saveFact", { body: { key: KEY, type: "definition", statement: ruleSentence({ replyDays, meetingDays, quietDays, leadHours }), value: checked.value, ownerId: null, reviewBy: null, basedOn: ruleFact, seen: ruleFact, approve: true } });
    say("Saved. The list follows the new numbers.");
    await reload();
  };
  return (
    <Section title="After how long" note={<>These count for everyone. {canOpen("brain") && <>They are kept as an approved fact in <Link to={`/m/brain?fact=${KEY}`}>Brain</Link>, with who changed them and when.</>}</>}>
      {rulesFrom === "unreadable" && <LateNote title="The saved numbers can't be used.">The list follows the standard ones, shown here. Save them, or enter your own.</LateNote>}
      <Form submit="Save" busyLabel="Saving…" onSubmit={save}>
        <Field name="reply" label="Business days to answer an email" inputMode="numeric" autoComplete="off" defaultValue={rules.replyDays} />
        <Field name="lead" label="Working hours to get in touch with a new lead" inputMode="numeric" autoComplete="off" defaultValue={rules.leadHours} hint="Only Monday to Friday, 9 to 5, counts. A working day has 8 hours." />
        <Field name="meeting" label="Business days to follow up after a meeting" inputMode="numeric" autoComplete="off" defaultValue={rules.meetingDays} />
        <Field name="quiet" label="Days without contact until an open deal counts as quiet" inputMode="numeric" autoComplete="off" defaultValue={rules.quietDays} />
      </Form>
    </Section>
  );
}
