// The briefs of one day, to read, print or copy on the way in.
import { Fragment, useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { addDays, localDay } from "../../core/dates.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { clock, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Empty, ErrorNote, Load } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { FollowupsNote } from "../follow-ups/count.tsx";
import type { Body } from "./output.ts";
import { CalendarNote } from "./Screen.tsx";
import { briefText, longDay, PARTS, sourceOf, type Brief, type Line } from "./words.ts";

export function Briefs({ day, calendar }: { day: string; calendar: Body["calendar"] }) {
  const loaded = useLoad("briefs", { query: { day } });
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day));
  return (
    <div className="briefs">
      <p><Link className="back" to="/m/accounts"><Icon name="back" size={16} />All accounts</Link></p>
      {valid && <Head day={day} canPrint={(loaded.data?.briefs.length ?? 0) > 0} />}
      <CalendarNote state={calendar} />
      <FollowupsNote />
      <Load from={loaded} name="the briefs" rows={6}>{(data) => <Day data={data} />}</Load>
    </div>
  );
}

function Head({ day, canPrint }: { day: string; canPrint: boolean }) {
  const { workspace } = useSignedIn();
  const today = localDay(new Date(), workspace.timeZone);
  const tomorrow = addDays(today, 1);
  return (
    <div className="briefs-head">
      <h2>{day === tomorrow ? "Tomorrow, " : day === today ? "Today, " : ""}{longDay(day)}</h2>
      <div className="actions">
        <Link className="button plain" to={`/m/accounts?day=${addDays(day, -1)}`}>Day before</Link>
        <Link className="button plain" to={`/m/accounts?day=${addDays(day, 1)}`}>Day after</Link>
        {canPrint && <Button kind="main" onClick={() => window.print()}><Icon name="print" size={16} />Print</Button>}
      </div>
    </div>
  );
}

function Day({ data: { briefs, unmatched, more } }: { data: Returns<"briefs"> }) {
  return (
    <>
      {briefs.length === 0 && <Empty icon="calendar" title="No meeting with a company we know">{unmatched > 0 ? "There are meetings on this day, but none of the guests belongs to a company in your CRM." : "Nothing is in the calendar for this day."}</Empty>}
      {briefs.map((brief) => <One key={brief.meeting.id} from={brief} />)}
      {more && <p className="muted">There are more meetings on this day than fit here. The first {briefs.length} are shown.</p>}
      {briefs.length > 0 && unmatched > 0 && <p className="muted">{plural(unmatched, "more meeting has", "more meetings have")} guests whose company isn't in your CRM. We don't guess, so there's no brief.</p>}
    </>
  );
}

function One({ from }: { from: Brief }) {
  const { workspace, say } = useSignedIn();
  const [brief, setBrief] = useState(from);
  const making = useAction();
  const { meeting, state } = brief;
  const make = () => void making.run(async () => { setBrief(await call("makeBrief", { params: { id: meeting.id } })); say(`The brief for ${meeting.company} is ready.`); });
  const headingId = `brief-${meeting.id}`;
  return (
    <article className="brief" aria-labelledby={headingId}>
      <header>
        <h3 id={headingId}>{clock(meeting.startsAt, workspace.timeZone)}, <Link to={`/m/accounts?${new URLSearchParams({ company: meeting.companyId })}`}>{meeting.company}</Link></h3>
        <p className="muted">{meeting.title}</p>
      </header>
      {brief.notes.length > 0 && <ul className="notes">{brief.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {brief.summary.length > 0 && <p className="brief-summary">{brief.summary.map((line, i) => <Fragment key={i}>{i > 0 && " "}<Parts brief={brief} line={line} /></Fragment>)}</p>}
      <div className="brief-parts">{PARTS.map(([key, title]) => brief[key].length > 0 && (
        <div key={key}>
          <h4>{title}</h4>
          <ul>{brief[key].map((line, i) => <li key={i}><Parts brief={brief} line={line} />{key === "questions" && <From brief={brief} line={line} />}</li>)}</ul>
        </div>
      ))}</div>
      {making.failure && <ErrorNote failure={making.failure} />}
      <div className="actions">
        {state !== "ready" && <Button busy={making.busy} busyLabel="Writing it. This can take a minute…" onClick={make} label={`${state === "none" ? "Make a brief now" : "Make it again"}: ${meeting.company}`}>{state === "none" ? "Make a brief now" : "Make it again"}</Button>}
        <Copy brief={brief} say={say} />
        {state === "ready" && brief.writtenAt && <span className="muted">{brief.summary.length > 0 ? "Summary and questions by AI" : "Put together"}, {when(brief.writtenAt, workspace.timeZone)}</span>}
      </div>
    </article>
  );
}

/** The value itself is the link to the record it came from. */
function Parts({ brief, line }: { brief: Brief; line: Line }) {
  return line.map(({ kind, text, source }, i) => {
    const from = kind === "text" ? undefined : brief.sources.find((one) => one.id === source);
    const shown = from ? <Link to={from.link} title={from.label}>{text}</Link> : text;
    return <Fragment key={i}>{kind === "quote" ? <q>{shown}</q> : shown}</Fragment>;
  });
}
/** A question is the AI's own sentence, so the link beside it says what it goes back to. */
function From({ brief, line }: { brief: Brief; line: Line }) {
  const source = sourceOf(brief, line);
  return source && <span className="muted"> From: <Link to={source.link}>{source.label}</Link></span>;
}

function Copy({ brief, say }: { brief: Brief; say: (message: string) => void }) {
  const { workspace } = useSignedIn();
  const { busy, failure, run } = useAction();
  const copy = () => void run(async () => {
    try {
      await navigator.clipboard.writeText(briefText(brief, workspace.timeZone, location.origin));
    } catch {
      throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
    }
    say("Copied, with its sources.");
  });
  return <><Button busy={busy} busyLabel="Copying…" onClick={copy} label={`Copy the brief: ${brief.meeting.company}`}>Copy</Button>{failure && <ErrorNote failure={failure} />}</>;
}
