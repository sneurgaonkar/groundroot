// Taking the company's data out, forgetting one person, and deleting all of it.
import { useEffect, useRef, useState } from "react";
import { FAIL_SAFE_DAYS, HISTORY_DAYS } from "../../copy-out/tables.ts";
import type { Returns } from "../../core/contract.ts";
import { call, download } from "../api.ts";
import { Field, Form } from "../form.tsx";
import { bytes, dayOf, plural, when } from "../format.ts";
import { Button, Empty, ErrorNote, LateNote, Load, PageHead, Section } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad, type Loaded } from "../use.ts";
import { Both } from "./two-step-settings.tsx";

type View = Returns<"yourData">;
type LookUp = Returns<"lookUpPerson">;
type Counts = LookUp["counts"];
type Who = { email: string; name: string; picked: string[] };

const POLL_MS = 3000;
const DAY = 86_400_000;
/** A backup is made each week, and the eighth newer one pushes out the last that was made today. */
type After = Returns<"deleteEverything">;
/** Our tables in the company's BigQuery, if they may be there. */
type CopyThere = Returns<"yourData">["copy"];
const BACKUPS_GONE_DAYS = 56;
const UNDO_DAYS = 30;

export default function YourData() {
  const { isOwner } = useSignedIn();
  const [after, setAfter] = useState<After | null>(null);
  if (after) return <Goodbye {...after} />;
  return (
    <>
      <PageHead title="Your data" lead="It belongs to your company. Take it with you, remove one person from it, or delete all of it." />
      {isOwner ? <Owners onDeleted={setAfter} /> : <Empty icon="/your-data" title="Only owners can use this page">Ask an owner if you need a copy, or if someone wants to be removed.</Empty>}
    </>
  );
}

function Owners({ onDeleted }: { onDeleted: (after: After) => void }) {
  const view = useLoad("yourData");
  return (
    <>
      {view.data?.restored && <Restored madeAt={view.data.restored.madeAt} reload={view.reload} />}
      <Export view={view} />
      <Forget reload={view.reload} copy={view.data?.copy ?? null} />
      <DeleteEverything onDeleted={onDeleted} />
    </>
  );
}

function Restored({ madeAt, reload }: { madeAt: string; reload: () => Promise<void> }) {
  const { workspace, say } = useSignedIn();
  const { busy, failure, run } = useAction();
  return (
    <>
      <LateNote title="People you asked us to forget may be back.">
        This Groundroot was put back from a backup made on {when(madeAt, workspace.timeZone)}. Anyone forgotten after that is in it again. Forget them again below, then tell us here.{" "}
        <Button busy={busy} busyLabel="Saving…" onClick={() => void run(async () => { await call("confirmRestored"); await reload(); say("Thank you. The note is gone."); })}>That's done</Button>
      </LateNote>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

function Export({ view }: { view: Loaded<View> }) {
  const { workspace, say } = useSignedIn();
  const start = useAction();
  const save = useAction();
  const { reload } = view;
  const state = view.data?.export.state;
  const running = state === "running";
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && state === "ready") say("Your export is ready to download.");
    wasRunning.current = running;
  }, [running, state, say]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);
  return (
    <Section title="Take it with you" id="export" note="One .zip file that opens without Groundroot: every table as a spreadsheet file, your facts and documents as text, and the files you uploaded that are still stored.">
      <Load from={view} name="your export" rows={2}>
        {({ export: { readyAt, expiresAt, bytes: size, problem } }) => (
          <div className="split">
            <div className="stack">
              {problem && <div className="note bad" role="alert"><p><strong>{problem.what}</strong></p><p>{problem.next}</p></div>}
              {readyAt && expiresAt && size !== null ? (
                <p>Ready since {when(readyAt, workspace.timeZone)}, {bytes(size)}. It is deleted by itself on {when(expiresAt, workspace.timeZone)}.</p>
              ) : !problem && <p className="muted">{running ? "We're putting it together. You can leave this page and come back." : "No export yet. Making one takes from a few seconds to a few minutes."}</p>}
              {(start.failure ?? save.failure) && <ErrorNote failure={(start.failure ?? save.failure)!} />}
              <div className="actions">
                {readyAt && <Button kind="main" busy={save.busy} busyLabel="Downloading…" onClick={() => void save.run(() => download("downloadExport", "groundroot-export.zip"))}>Download the export</Button>}
                <Button busy={start.busy || running} busyLabel="Making the export…" onClick={() => void start.run(async () => { await call("startExport"); await reload(); })}>{readyAt ? "Make a new one" : "Make an export"}</Button>
              </div>
            </div>
            <ul className="notes">
              <li>Names and email addresses are readable in it, so keep it somewhere safe and delete it when you're done.</li>
              <li>Passwords, sign-ins and the keys to your tools are left out. So are chats with Ask and the answers people saved there, because only they may see those.</li>
              <li>Only owners can download it.</li>
            </ul>
          </div>
        )}
      </Load>
    </Section>
  );
}

const KINDS: [keyof Counts, one: string, many: string, what: string][] = [
  ["records", "contact record or signup", "contact records and signups", "deleted"],
  ["lines", "line they said in a call", "lines they said in calls", "deleted"],
  ["quotes", "quote", "quotes", "deleted"],
  ["answers", "answer in Ask that quotes them", "answers in Ask that quote them", "deleted"],
  ["mentions", "other place that names or quotes them", "other places that name or quote them", "their name and words are taken out"],
  ["meetings", "meeting", "meetings", "kept, without them as a guest"],
  ["activities", "email, call or other contact noted in your CRM", "emails, calls and other contacts noted in your CRM", "deleted"],
  ["uploads", "row or file from an upload or a call", "rows and files from uploads and calls", "deleted"],
  ["leads", "lead", "leads", "kept in your totals as a number that leads to nobody"],
];
function CountList({ counts }: { counts: Counts }) {
  const shown = KINDS.filter(([kind]) => counts[kind] > 0);
  if (shown.length === 0) return <p>We found nothing about them. If you go on, they are kept out of what comes in later.</p>;
  return <ul className="rows">{shown.map(([kind, one, many, what]) => <li key={kind}><div className="row-main"><span className="row-title">{plural(counts[kind], one, many)}</span><span className="muted">{what[0]!.toUpperCase() + what.slice(1)}.</span></div></li>)}</ul>;
}

function Forget({ reload, copy }: { reload: () => Promise<void>; copy: CopyThere }) {
  const [found, setFound] = useState<{ who: Who; result: LookUp } | null>(null);
  const [done, setDone] = useState<Counts | null>(null);
  const outcome = useRef<HTMLHeadingElement>(null);
  const step = done ? "done" : found ? "found" : "ask";
  // What came back takes the place of what had focus.
  useEffect(() => { if (step !== "ask") outcome.current?.focus(); }, [step]);
  const look = async (who: Who) => setFound({ who, result: await call("lookUpPerson", { body: who }) });
  return (
    <Section title="Forget a person" id="forget" note="For when a customer or lead asks you to delete what you have about them. We show you what we found before anything happens.">
      {done ? (
        <div className="stack">
          <h3 ref={outcome} tabIndex={-1}>They're forgotten here</h3>
          <CountList counts={done} />
          <p>If a sync or an upload brings them again, they are left out.</p>
          <WhatStays copy={copy} />
          <div className="actions"><Button onClick={() => { setDone(null); setFound(null); }}>Forget someone else</Button></div>
        </div>
      ) : found ? (
        <Found found={found} heading={outcome} look={look} onCancel={() => setFound(null)} onForgotten={async (counts) => { setDone(counts); await reload(); }} />
      ) : (
        <Form submit="Look them up" busyLabel="Looking everywhere. This can take a minute…" onSubmit={(read) => look({ email: read("email").trim(), name: read("name").trim(), picked: [] })}>
          <Field name="email" type="email" label="Their email address" autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <Field name="name" label="Their full name" autoComplete="off" hint="If you don't have an email, or to find records without one." />
        </Form>
      )}
    </Section>
  );
}

type FoundProps = { found: { who: Who; result: LookUp }; heading: React.RefObject<HTMLHeadingElement | null>; look: (who: Who) => Promise<void>; onCancel: () => void; onForgotten: (counts: Counts) => Promise<void> };
function Found({ found: { who, result }, heading, look, onCancel, onForgotten }: FoundProps) {
  const again = useAction();
  const { people, names, counts, untraceable } = result;
  const sure = people.filter((person) => person.sure);
  const maybe = people.filter((person) => !person.sure);
  const about = (person: LookUp["people"][number]) => [person.company, person.source, !person.hasEmail && "no email"].filter(Boolean).join(", ");
  return (
    <div className="stack">
      <h3 ref={heading} tabIndex={-1}>What we found</h3>
      {sure.length > 0 && <p>{sure.map((person) => `${person.name ?? "A record without a name"} (${about(person)})`).join("; ")}</p>}
      {maybe.length > 0 && (
        <fieldset className="field">
          <legend>Is this the same person?</legend>
          <p className="hint">These have the same name and not the email you typed. Tick the ones that are the same person.</p>
          {maybe.map((person) => (
            <label key={person.id} className="check">
              <input type="checkbox" checked={who.picked.includes(person.id)} aria-disabled={again.busy || undefined} onChange={(event) => void again.run(() => look({ ...who, picked: event.target.checked ? [...who.picked, person.id] : who.picked.filter((id) => id !== person.id) }))} />
              {person.name ?? "No name"} ({about(person)})
            </label>
          ))}
          <p role="status" className="hint">{again.busy ? "Counting again…" : ""}</p>
        </fieldset>
      )}
      {again.failure && <ErrorNote failure={again.failure} />}
      <CountList counts={counts} />
      {names.length > 0 && <p>We take the full name “{names.join("”, “")}” out of every text, even where it means someone else with that name. A first name alone stays, because we can't tell whose it is.</p>}
      {untraceable > 0 && <p>{plural(untraceable, "saved quote no longer says", "saved quotes no longer say")} who spoke. If this person was on a call with you, read through them yourself.</p>}
      <p>Numbers you have already looked at don't change.</p>
      <Form submit="Forget this person" busyLabel="Removing them everywhere…" danger onCancel={onCancel} onSubmit={async (read) => {
        const { counts: gone } = await call("forgetPerson", { body: { ...who, confirm: read("confirm").trim().toLowerCase() as "forget" } });
        await onForgotten(gone);
      }}>
        <Field name="confirm" label="Type the word forget to confirm" autoComplete="off" autoCapitalize="none" hint="This can't be undone." />
      </Form>
    </div>
  );
}

function WhatStays({ copy }: { copy: CopyThere }) {
  const { workspace } = useSignedIn();
  const [today] = useState(() => Date.now());
  const on = (days: number) => dayOf(new Date(today + days * DAY).toISOString(), workspace.timeZone);
  return (
    <div>
      <p>What still holds them, and until when:</p>
      <ul className="notes">
        <li>Your weekly backups, until about {on(BACKUPS_GONE_DAYS)}. By then newer ones have replaced them all.</li>
        <li>Cloudflare's own undo for the database, until {on(UNDO_DAYS)}. Only someone who can open your Cloudflare account can use it.</li>
        {copy?.state === "on" && <li>The copy in your BigQuery, {copy.dataset}, until the new one that has just started is there. That can take up to an hour. Google keeps the old version until {on(HISTORY_DAYS)}, and its support can bring it back until {on(HISTORY_DAYS + FAIL_SAFE_DAYS)}. If the new copy fails, Groundroot tries again and tells you on Home.</li>}
        {copy?.state === "removing" && <li>The copy in your BigQuery, {copy.dataset}, until Groundroot has deleted it there. Connections says how far that is.</li>}
        {copy?.state === "off" && <li>The old copy in your BigQuery, {copy.dataset}. Groundroot can't reach it any more, so delete it there yourself.</li>}
        {copy && <li>Copies of those tables that your analysts made. Ask them.</li>}
        <li>Backups and exports that someone downloaded. Delete those yourself.</li>
        <li>The tools you connected. Delete the person there too.</li>
        <li>New deals or companies that are named after them at a tool. If one turns up, look them up here again by name.</li>
      </ul>
    </div>
  );
}

function DeleteEverything({ onDeleted }: { onDeleted: (after: After) => void }) {
  const { workspace, person } = useSignedIn();
  return (
    <Section title="Delete everything" id="delete" note="For when you're done with Groundroot. It can't be undone.">
      <div className="split danger-zone">
        <div className="stack">
        <ul className="notes">
          <li>All records, facts, documents, files, backups and saved keys are deleted, for everyone.</li>
          <li>Everyone is signed out at once, and all accounts are deleted, yours too.</li>
          <li>We then list the tools where the key itself still works, so that you can delete it there too.</li>
          <li>Groundroot itself stays in your Cloudflare account, empty. You can set it up again with your setup code.</li>
          <li>The activity log stays, without any names: it can't be changed by anyone, us included.</li>
        </ul>
        <p><strong>Want a copy?</strong> Make an export first and download it.</p>
        </div>
        <Form submit="Delete everything" busyLabel="Deleting…" danger onSubmit={async (read) => {
          const after = await call("deleteEverything", { body: { workspaceName: read("workspaceName"), password: read("password"), code: read("code") } });
          onDeleted(after);
        }}>
          <Field name="workspaceName" label={`Type ${workspace.name} to confirm`} autoComplete="off" />
          <Both email={person.email} />
        </Form>
      </div>
    </Section>
  );
}

const inWords = (names: string[]) => new Intl.ListFormat("en-US").format(names);
function Goodbye({ left, copy }: After) {
  const { workspace, refresh } = useSignedIn();
  const { busy, run } = useAction();
  const [today] = useState(() => Date.now());
  const on = (days: number) => dayOf(new Date(today + days * DAY).toISOString(), workspace.timeZone);
  return (
    <>
      <PageHead title="Your data is being deleted" lead="It takes a few minutes and goes on by itself, so you can close this page. Nobody can sign in any more." />
      {left.length > 0 && <LateNote title={`Delete the key in ${inWords(left)} too.`}>Groundroot forgets it, but it keeps working until you delete it where you made it: in HubSpot under Service keys, in Salesforce under External Client App Manager, in Attio under Developers, in Pipedrive by making a new token under Personal preferences, in Google Cloud under Keys of the service account, in Fireflies under Integrations, in Fathom under API Access, in Zoom under your app in the App Marketplace, in Granola under Workspace API keys, in Slack under Incoming Webhooks of your app, in Teams under Workflows, and in Outlook under Shared calendars. If you once signed in to a tool from here instead, remove that sign-in from its list of connected apps.</LateNote>}
      {copy && !copy.gone && <LateNote title="The copy in your BigQuery may still be there.">Groundroot couldn't make sure that its tables in {copy.dataset} are gone. It tries once more, but it can't tell you how that went. Open BigQuery in ten minutes, and delete what is left of them.</LateNote>}
      <Section title="What stays, and until when">
        <ul className="notes">
          {copy?.gone && <li>Google's own undo for the tables in {copy.dataset}, which are deleted. They can be brought back until {on(HISTORY_DAYS)}, and by Google's support until {on(HISTORY_DAYS + FAIL_SAFE_DAYS)}.</li>}
          <li>Cloudflare's own undo for the database, until {on(UNDO_DAYS)}. Deleting the databases in Cloudflare shortens that to 7 days.</li>
          <li>Backups and exports that someone downloaded. Delete those yourself.</li>
          <li>The activity log, without names.</li>
        </ul>
      </Section>
      <Section title="To remove Groundroot itself" note="Do this in your Cloudflare account, in this order.">
        <ol className="stack">
          <li>Open Workers & Pages, choose groundroot, then Settings, and press Delete at the bottom.</li>
          <li>Open D1, and delete the two databases whose names start with groundroot.</li>
          <li>Open R2, and delete the bucket whose name starts with groundroot.</li>
          <li>Open Queues, and delete the ones whose names start with groundroot.</li>
          <li>On GitHub, delete your copy of the code if you made one.</li>
        </ol>
      </Section>
      <div className="actions"><Button busy={busy} onClick={() => void run(refresh)}>Close this page</Button></div>
    </>
  );
}
