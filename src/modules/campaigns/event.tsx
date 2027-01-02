// The people of an event: whom to greet before, and who needs a follow-up
// after. They are kept apart from the contacts, and only for a while.
import { useState } from "react";
import { useNavigate } from "react-router";
import { EVENT_LISTS } from "../../core/api/events.ts";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Detail } from "../../web/behind.tsx";
import { Field, Form, RadioField, TextAreaField } from "../../web/form.tsx";
import { day, number, plural, when } from "../../web/format.ts";
import { Button, Confirm, Dialog, Load, Rows, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { FileForm } from "./file.tsx";
import { NotForReaders, usePage } from "./shared.tsx";
import type { Campaign } from "./words.ts";

type View = Returns<"eventPeople">;
type Group = NonNullable<View["after"]>[number];
const LISTS: Record<(typeof EVENT_LISTS)[number], { label: string; hint: string }> = {
  invited: { label: "Invited", hint: "Everyone who got an invitation." },
  signed_up: { label: "Signed up", hint: "If the file has a column named Attended with yes or no, it also says who came." },
  came: { label: "Came", hint: "Everyone who was there. Whoever signed up and isn't on it counts as not there." },
  talked: { label: "Talked to us", hint: "Such as the people whose cards you took. They count as there, too." },
};

export function EventPage({ campaign }: { campaign: Campaign }) {
  const { body: { canEdit } } = usePage();
  return (
    <Detail title={`${campaign.name}: who came`} back={`/m/campaigns?campaign=${campaign.id}`} to="the campaign">
      {!canEdit ? <NotForReaders /> : campaign.channel !== "Events" ? <p className="muted">This page is for campaigns with the channel Events and webinars. To use it here, go back, press Edit and change the channel.</p> : <Whole campaign={campaign} />}
    </Detail>
  );
}

function Whole({ campaign }: { campaign: Campaign }) {
  const { id } = campaign;
  const found = useLoad("eventPeople", { params: { id } }, String(campaign.version));
  return <Load from={found} name="this event" rows={6}>{(view) => <Loaded id={id} view={view} reload={found.reload} />}</Load>;
}

function Loaded({ id, view, reload }: { id: string; view: View; reload: () => Promise<void> }) {
  const { say, workspace, isOwner } = useSignedIn();
  const [open, setOpen] = useState<"clear" | "keep" | Group | null>(null);
  const [done, setDone] = useState<Returns<"loadEventList"> | null>(null);
  const { counts, greet, after, keep } = view;
  const close = () => setOpen(null);
  return (
    <>
      <p className="muted">Load a list at each step: who was invited, who signed up, who came, and who talked to you. {view.day ? `The event is on ${day(view.day)}, the last day in the plan.` : "The plan has no day yet. Add one with Edit, so that we know what happened after the event."}</p>
      {counts && (
        <Section title="So far" note={`${number(view.known)} of ${plural(view.people, "person", "people")} work at a company in your CRM.`}>
          <dl className="big-numbers">
            <div><dt>Invited</dt><dd>{number(counts.invited)}</dd></div>
            <div><dt>Signed up</dt><dd>{number(counts.signedUp)}</dd></div>
            <div><dt>Came</dt><dd>{number(counts.came)}</dd></div>
            <div><dt>Talked to you</dt><dd>{number(counts.talked)}</dd></div>
          </dl>
        </Section>
      )}
      {counts && !after && !view.isOver && (
        <Section title="Whom to greet" note={greet.total > 0 ? `${plural(greet.total, "person", "people")} from a customer or a company with an open deal. Those who signed up come first.` : undefined}>
          <People list={greet} empty="Nobody on the list is from a customer or a company with an open deal." />
        </Section>
      )}
      {counts && !after && view.isOver && <Section title="Who needs a follow-up"><p className="muted">The event is over, and no list says who came. Load that list, and you see here whom to write to.</p></Section>}
      {after && (
        <Section title="Who still needs a follow-up" note="Nobody here had an email, a call or a meeting since the event, as far as your CRM and calendar know.">
          {after.map((group) => (
            <div key={group.id} className="stack">
              <h3>{group.title}</h3>
              <People list={group} empty="Nobody is left here." />
              {group.total > 0 && <div className="actions"><Button label={`Draft an email for them: ${group.title}`} onClick={() => setOpen(group)}>Draft an email for them</Button></div>}
            </div>
          ))}
        </Section>
      )}
      <Section title={counts ? "Load another list" : "Load a list"}>
        <FileForm label="File with the people" submit="Load this list" busyLabel="Reading every row…" hint="A CSV file with a column for Email, up to 5,000 rows. Columns for name and company help. Someone who is on two lists stays one person."
          onFile={async (file, read) => {
            const list = read("list");
            if (!list) throw new ApiFailure("no_list", "We don't know yet what this list says.", "Pick one of the four above the file, then try again.");
            setDone(null);
            setDone(await call("loadEventList", { params: { id, list }, file }));
            await reload();
            say("The list is loaded.");
          }}>
          <RadioField name="list" label="Everyone in this file" value={counts ? "came" : "signed_up"} options={EVENT_LISTS.map((value) => ({ value, ...LISTS[value] }))} />
        </FileForm>
        {done && <p role="status">{plural(done.people, "person", "people")} from {plural(done.rows, "row")}, {number(done.added)} of them new.{done.own > 0 && ` ${number(done.own)} from your own team left out.`}{done.skipped > 0 && ` ${plural(done.skipped, "row")} left out: no usable email, or someone who asked to be forgotten.`}</p>}
      </Section>
      <Section title="How long these people are kept" note={keep.until ? `They are deleted ${when(keep.until, workspace.timeZone)}.` : undefined}>
        <p className="muted">They don't become contacts. Names and emails are encrypted, and deleted {plural(keep.days, "day")} after the event, or after the newest list if that is later. Only the numbers stay, in the campaign's report.{!isOwner && " An owner can change the time."}</p>
        <div className="actions">
          {isOwner && <Button onClick={() => setOpen("keep")}>Change the time</Button>}
          {counts && <Button kind="quiet" onClick={() => setOpen("clear")}>Delete them now</Button>}
        </div>
      </Section>
      {open === "clear" && (
        <Confirm title="Delete the people of this event?" yes="Delete them" busyLabel="Deleting…" danger onClose={close} onYes={async () => { await call("clearEvent", { params: { id } }); await reload(); say("The people are deleted."); }}>
          <p>All lists of this event go, and so do their numbers in the report. Your own files, your CRM and drafts you made stay.</p>
        </Confirm>
      )}
      {open === "keep" && (
        <Dialog title="How long are they kept?" onClose={close}>
          <Form submit="Save" busyLabel="Saving…" onCancel={close} onSubmit={async (read) => { await call("keepEventLists", { body: { days: read("days") === "" ? NaN : Number(read("days")) } }); await reload(); close(); say("Saved."); }}>
            <Field name="days" label="Days after the event" inputMode="numeric" defaultValue={keep.days} autoComplete="off" hint="From 1 to 365. It counts for every event, also for lists that are here already. If you make it shorter, some may go within minutes." />
          </Form>
        </Dialog>
      )}
      {open !== null && typeof open === "object" && <DraftDialog id={id} group={open} ai={view.ai} onClose={close} />}
    </>
  );
}

function People({ list, empty }: { list: { total: number; rows: View["greet"]["rows"] }; empty: string }) {
  const [all, setAll] = useState(false);
  const rows = all ? list.rows : list.rows.slice(0, 10);
  return (
    <>
      <Rows empty={empty} items={rows.map((row) => ({ id: row.id, title: row.name ?? row.email, detail: [row.name && row.email, row.company, row.say].filter(Boolean).join(" · ") }))} />
      {list.rows.length > 10 && <div><Button kind="quiet" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${number(list.rows.length - 10)} more`}</Button></div>}
      {all && list.total > list.rows.length && <p className="muted">These are the first {number(list.rows.length)} of {number(list.total)}. The others come up once these have an answer.</p>}
    </>
  );
}

const ABOUT: Record<Group["id"], { label: string; hint: string }> = {
  talked: { label: "What did you talk about?", hint: "What many of them told you, and anything you promised. You change it for each person later." },
  came: { label: "What were the two or three main points?", hint: "The things people wrote down." },
  missed: { label: "What were the two or three main points?", hint: "They get the most useful one, and no thanks for coming." },
};
function DraftDialog({ id, group, ai, onClose }: { id: string; group: Group; ai: View["ai"]; onClose: () => void }) {
  const navigate = useNavigate();
  // The same ID for every try, so that pressing twice makes one draft.
  const [draft] = useState(() => `event-${crypto.randomUUID()}`);
  const on = ai === "on";
  return (
    <Dialog title={`Draft an email: ${group.title}`} onClose={onClose}>
      <Form submit={on ? "Write it with AI" : "Start the draft"} busyLabel={on ? "Writing, this can take a minute…" : "Starting…"} onCancel={onClose} onSubmit={async (read) => {
        const { id: made } = await call("draftForGroup", { params: { id }, body: { id: draft, group: group.id, how: on ? "ai" : "hand", about: read("about"), next: read("next") } });
        await navigate(`/m/write?draft=${made}`);
      }}>
        {!on && <p className="muted">{ai === "off" ? "AI isn't set up, so you get the parts of the email to fill in." : "The AI limit for this month is reached, so you get the parts of the email to fill in."}</p>}
        <TextAreaField name="about" label={ABOUT[group.id].label} rows={4} hint={ABOUT[group.id].hint} />
        <Field name="next" label="What should they do next?" autoComplete="off" hint="One small thing, such as a short call next week." />
        <p className="muted">It opens under Write, where each claim is checked. Groundroot doesn't send it.</p>
      </Form>
    </Dialog>
  );
}
