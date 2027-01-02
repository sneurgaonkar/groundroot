// A cold email campaign: the emails, the last check, the files for the sending
// tool, and what came back. Groundroot sends none of it.
import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { COLD_EMAIL } from "../../core/api/campaigns.ts";
import { MOST_EMAILS, LEAST_EMAILS, type EmailSeries } from "../../core/api/outreach.ts";
import type { Returns } from "../../core/contract.ts";
import { formatValue } from "../../metrics/format.ts";
import { Act } from "../../web/act.tsx";
import { call, download } from "../../web/api.ts";
import { Detail, List } from "../../web/behind.tsx";
import { Field, Form, TextAreaField } from "../../web/form.tsx";
import { number, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, ErrorNote, Load, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { FileForm } from "./file.tsx";
import { NotForReaders, usePage } from "./shared.tsx";
import type { Campaign } from "./words.ts";

type View = Returns<"outreach">;
const END = "\n\n{{senderName}}\n\n{{postalAddress}}\n{{optOut}}";

export function OutreachPage({ campaign }: { campaign: Campaign }) {
  const { body: { canEdit } } = usePage();
  return (
    <Detail title={`${campaign.name}: the emails`} back={`/m/campaigns?campaign=${campaign.id}`} to="the campaign">
      {!canEdit ? <NotForReaders /> : campaign.channel !== COLD_EMAIL ? <p className="muted">This page is for campaigns with the channel Cold email. To use it here, go back, press Edit and change the channel.</p> : <Whole id={campaign.id} />}
    </Detail>
  );
}

function Whole({ id }: { id: string }) {
  const found = useLoad("outreach", { params: { id } });
  return (
    <>
      <p className="muted">Write the emails here, and send them with your own sending tool. Groundroot gives you two files for it and never sends an email itself. Once it ran, load the results, so that replies and opt-outs are known here.</p>
      <Load from={found} name="the emails" rows={6}>{(view) => <Loaded id={id} view={view} reload={found.reload} />}</Load>
    </>
  );
}

function Loaded({ id, view, reload }: { id: string; view: View; reload: () => Promise<void> }) {
  const [series, setSeries] = useState(view.series);
  /** What the words on the page started from. A newer version only takes their place while nobody typed. */
  const [base, setBase] = useState(view);
  const changed = JSON.stringify(series) !== JSON.stringify(base.series);
  const last = useRef(view);
  useEffect(() => {
    if (view === last.current) return;
    last.current = view;
    if (changed) return;
    setBase(view);
    setSeries(view.series);
  }, [changed, view]);
  useEffect(() => {
    if (!changed) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [changed]);
  return (
    <div className="outreach">
      {view.results && <Results results={view.results} />}
      <Emails id={id} view={view} seen={base.saved?.mark ?? null} series={series} change={setSeries} saved={setBase} reload={reload} />
      <Ready id={id} view={view} changed={changed} reload={reload} />
      <Section title="Load the results" note="Export them from your sending tool once the emails went out. Loading the same file again changes nothing.">
        <ResultsForm id={id} saved={view.saved !== null} two={view.series.other !== null} reload={reload} />
      </Section>
    </div>
  );
}

function Emails({ id, view, seen, series, change, saved, reload }: { id: string; view: View; seen: string | null; series: EmailSeries; change: (series: EmailSeries) => void; saved: (view: View) => void; reload: () => Promise<void> }) {
  const { say, workspace } = useSignedIn();
  // Two answers of the AI can arrive in any order, so each goes into the newest text.
  const newest = useRef(series);
  newest.current = series;
  const set = (part: Partial<EmailSeries>) => change({ ...newest.current, ...part });
  const setEmail = (at: number, part: Partial<EmailSeries["emails"][number]>) => set({ emails: newest.current.emails.map((one, i) => (i === at ? { ...one, ...part } : one)) });
  const { emails, other } = series;
  const write = async (step: number, version: "A" | "B") => call("writeEmail", { params: { id }, body: { series: newest.current, step, version } });
  const ai = view.ai === "on";
  return (
    <Section title="The emails" note={view.saved ? `Saved ${when(view.saved.at, workspace.timeZone)}${view.saved.by ? ` by ${view.saved.by}` : ""}.` : "Nothing is saved yet."}>
      <Form submit="Save the emails" busyLabel="Saving and checking…" onSubmit={async () => {
        const sent = newest.current;
        const next = await call("saveSeries", { params: { id }, body: { seen, series: sent } });
        // The server cuts spaces at the ends. What was typed while it saved stays.
        if (JSON.stringify(newest.current) === JSON.stringify(sent)) change(next.series);
        saved(next);
        await reload();
        say("The emails are saved and checked.");
      }}>
        <Field name="series.who" label="Who is it for?" value={series.who} onChange={(event) => set({ who: event.target.value })} autoComplete="off" hint="The job and the kind of company, such as office managers at clinics with several sites." />
        <TextAreaField name="series.whyNow" label="Why are you writing to them now?" rows={2} value={series.whyNow} onChange={(event) => set({ whyNow: event.target.value })} hint="Something that is true for everyone on the list, such as a new rule or a busy season." />
        <Field name="series.nextStep" label="What should they do next?" value={series.nextStep} onChange={(event) => set({ nextStep: event.target.value })} autoComplete="off" hint="One small thing, such as replying with a yes." />
        <div className="two">
          <Field name="series.sender" label="Who are the emails from?" value={series.sender} onChange={(event) => set({ sender: event.target.value })} autoComplete="off" hint="The name at the end of each email." />
          <Field name="series.address" label="Your company's postal address" value={series.address} onChange={(event) => set({ address: event.target.value })} autoComplete="off" hint="It stands at the end of each email. The law asks for it in many places." />
        </div>
        {!ai && <p className="muted">{view.ai === "off" ? "AI isn't set up, so write the emails yourself. Everything else works the same." : "The AI limit for this month is reached, so write the emails yourself for now."}</p>}
        {emails.map((email, i) => {
          const last = i === emails.length - 1, name = `Email ${i + 1}`;
          return (
            <Fragment key={i}>
            <fieldset className="version">
              <legend>{i === 0 && other ? `${name}, version A` : name}{i > 0 && last ? ", the last one" : ""}</legend>
              {i > 0 && <Field name={`series.emails.${i}.wait`} type="number" min={1} max={60} label="Days after the one before" value={Number.isNaN(email.wait) ? "" : email.wait} onChange={(event) => setEmail(i, { wait: event.target.valueAsNumber })} />}
              <Mail of={name} at={`series.emails.${i}`} mail={email} ai={ai} first={i === 0} onChange={(part) => setEmail(i, part)} write={() => write(i + 1, "A")} />
              {i >= LEAST_EMAILS && <div className="actions"><Button kind="quiet" label={`Take this email out: email ${i + 1}`} onClick={() => set({ emails: emails.filter((_, at) => at !== i) })}>Take this email out</Button></div>}
            </fieldset>
            {i === 0 && (other ? <fieldset className="version">
            <legend>Email 1, version B</legend>
            <p className="muted">Half of the people get this one instead, picked by chance. Change one thing only, such as the subject or the first sentence.</p>
            <Mail of="Version B" at="series.other" mail={other} ai={ai} first onChange={(part) => set({ other: { ...newest.current.other!, ...part } })} write={() => write(1, "B")} />
            <div className="actions"><Button kind="quiet" onClick={() => set({ other: null })}>Take version B out</Button></div>
            </fieldset> : <div className="actions"><Button onClick={() => set({ other: { subject: emails[0]!.subject, text: emails[0]!.text } })}>Test a second version of email 1</Button></div>)}
            </Fragment>
          );
        })}
        {emails.length < MOST_EMAILS && <div className="actions"><Button onClick={() => set({ emails: [...emails, { subject: "", text: `Hi {{firstName}},\n\n${END}`, wait: 7 }] })}>Add another email</Button></div>}
        <p className="muted">Places for what differs: {"{{firstName}}, {{companyName}}, {{senderName}}, {{postalAddress}} and {{optOut}}"}. The last one becomes a sentence that says how to get no more emails.</p>
      </Form>
    </Section>
  );
}

type Words = { subject: string; text: string };
function Mail({ of, at, mail, ai, first, onChange, write }: { of: string; at: string; mail: Words; ai: boolean; first: boolean; onChange: (part: Words) => void; write: () => Promise<Words> }) {
  const [before, setBefore] = useState<Words | null>(null);
  const { busy, failure, run } = useAction();
  const { subject, text } = mail;
  return (
    <>
      <Field name={`${at}.subject`} label="Subject" value={subject} onChange={(event) => onChange({ subject: event.target.value, text })} autoComplete="off" hint={first ? undefined : "Leave it empty to send this as a reply to the first email."} />
      <TextAreaField name={`${at}.text`} label="Text" rows={11} value={text} onChange={(event) => onChange({ subject, text: event.target.value })} />
      {failure && <ErrorNote failure={failure} />}
      <div className="actions">
        {ai && <Button busy={busy} busyLabel="Writing, this can take a minute…" label={`Write it with AI: ${of.toLowerCase()}`} onClick={() => void run(async () => { const old = { subject, text }; onChange(await write()); setBefore(old); })}>Write it with AI</Button>}
        {before && <Button kind="quiet" label={`Put back what was there: ${of.toLowerCase()}`} onClick={() => { onChange(before); setBefore(null); }}>Put back what was there</Button>}
      </div>
    </>
  );
}

function Ready({ id, view, changed, reload }: { id: string; view: View; changed: boolean; reload: () => Promise<void> }) {
  const { say, workspace } = useSignedIn();
  const [signs, setSigns] = useState(false);
  const ready = view.checks.every((one) => one.ok);
  const topics = view.checks.find((one) => one.id === "topics" && !one.ok);
  return (
    <Section title="Before you get the files" aside={<Tag tone={ready && !changed ? "good" : "warn"}>{changed ? "Not saved" : ready ? "Ready" : "Not yet"}</Tag>} note={changed ? "You changed something. Save it, and it's checked again." : undefined}>
      <ul className="launch-list read">
        {view.checks.map((one) => (
          <li key={one.id}><Icon name={one.ok ? "good" : "warn"} size={16} />
            <div>
              <p><strong>{one.title}</strong><span className="hidden">{one.ok ? ": done." : ": open."}</span></p>
              <p className="muted">{one.say}{one.id === "topics" && view.signedOff && ` ${view.signedOff.by ?? "Someone who left"}, ${when(view.signedOff.at, workspace.timeZone)}.`}</p>
              {one.items.length > 0 && !one.ok && <ul className="notes">{one.items.map((item, i) => <li key={i}><strong>{item.where}:</strong> {item.text} {item.why}</li>)}</ul>}
            </div>
          </li>
        ))}
      </ul>
      <div className="actions">
        <Link className="button" to={`/m/campaigns?campaign=${id}&view=list`}>{view.list ? "See or replace the list" : "Check a list"}</Link>
        {topics && !changed && <Button onClick={() => setSigns(true)}>Sign off these words</Button>}
      </div>
      {ready && !changed && (
        <>
          <div className="actions">
            <Act name="Download the people" about="a CSV file for your sending tool" kind="main" busy="Checking and getting it…" run={async () => { await download("outreachPeople", "people.csv", { id }); await reload(); }} />
            <Act name="Download the emails" about="a text file with the templates" kind="plain" busy="Checking and getting it…" run={async () => { await download("outreachEmails", "emails.txt", { id }); await reload(); }} />
          </div>
          <p className="muted">The names of the columns are the same as the places in the emails. The steps for your sending tool stand at the top of the file with the emails. Once you have it, the file with the people is yours to look after: delete it when the campaign is done.</p>
        </>
      )}
      {signs && view.saved && (
        <Confirm title="Sign off these words?" yes="I answer for it" busyLabel="Signing off…" onClose={() => setSigns(false)} onYes={async () => { await call("signOffSeries", { params: { id }, body: { mark: view.saved!.mark } }); await reload(); say("Signed off."); }}>
          <p>You say that the marked sentences are right and may go out. Your name is kept with it. Any change to the emails needs a new sign-off.</p>
        </Confirm>
      )}
    </Section>
  );
}

function ResultsForm({ id, saved, two, reload }: { id: string; saved: boolean; two: boolean; reload: () => Promise<void> }) {
  const [done, setDone] = useState<Returns<"loadResults"> | null>(null);
  const { say } = useSignedIn();
  if (!saved) return <p className="muted">Save the emails first. Results are counted for each of them.</p>;
  return (
    <>
      <FileForm label="File with the results" submit="Load the results" busyLabel="Reading every row…"
        hint={`A CSV file with a column for Email, and either one named Status or Event, or columns named Delivered, Bounced, Replied and Opted out. A column named Step says which email it was, counted from 1. Without it, the first is meant.${two ? " You test two versions, so keep the column named version." : ""}`}
        onFile={async (file) => { setDone(null); const answer = await call("loadResults", { params: { id }, file }); setDone(answer); await reload(); say("The results are loaded."); }} />
      {done && <p role="status">{plural(done.added, "new result")} from {plural(done.rows, "row")}.{done.known > 0 && ` ${number(done.known)} were known already.`}{done.skipped > 0 && ` ${plural(done.skipped, "row")} said nothing we could count.`}{done.optedOut > 0 && ` ${plural(done.optedOut, "person", "people")} opted out, and every list you check from now on leaves them out.`}</p>}
    </>
  );
}

function Results({ results: { emails, people, currency, notes, test } }: { results: NonNullable<View["results"]> }) {
  return (
    <>
      <Section title="What came back" note="From the results you loaded, and from your CRM and calendar after someone replied.">
        <dl className="big-numbers">
          <div><dt>People reached</dt><dd>{number(people.delivered)}</dd></div>
          <div><dt>Replied</dt><dd>{number(people.replied)}</dd></div>
          <div><dt>Then had a meeting or call</dt><dd>{number(people.met)}</dd></div>
          <div><dt>Deals of their companies since</dt><dd>{number(people.deals)}</dd></div>
          {people.deals > 0 && <div><dt>Worth</dt><dd>{formatValue(people.amount, "money", currency)}</dd></div>}
        </dl>
        <div className="scroll" tabIndex={0} role="group" aria-label="Results of each email">
          <table className="table">
            <thead><tr>{["Email", "Delivered", "Bounced", "Replied", "Opted out"].map((head, i) => <th key={head} scope="col" className={i === 0 ? undefined : "num"}>{head}</th>)}</tr></thead>
            <tbody>{emails.map((one) => <tr key={one.step}><th scope="row">{one.step}</th>{[one.delivered, one.bounced, one.replied, one.optedOut].map((value, i) => <td key={i} className="num">{number(value)}</td>)}</tr>)}</tbody>
          </table>
        </div>
        {notes.length > 0 && <List notes={notes} />}
      </Section>
      {test && (
        <Section title={`Version A or B: ${test.title}`} note="Only the first email counts here, and only who replied to it.">
          <Rows empty="" items={test.versions.map((one) => ({ id: one.name, title: `Version ${one.name}`, detail: `${number(one.delivered)} delivered`, aside: plural(one.replied, "reply", "replies") }))} />
          <p className="muted">{test.why}</p>
        </Section>
      )}
    </>
  );
}
