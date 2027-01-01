import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Form, TextAreaField } from "../../web/form.tsx";
import { when } from "../../web/format.ts";
import { Button, Confirm, Dialog, Empty, ErrorNote, focusTitle, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useOpensBrain } from "../../web/targets.tsx";
import { useAction } from "../../web/use.ts";
import { toStored } from "../weekly-review/edit.tsx";
import { LinksPart } from "../weekly-review/share.tsx";
import { type Body, output } from "./output.ts";
import { SummaryText } from "./text.tsx";

const PAGE = "/m/leadership-summary";
const POLL_MS = 3_000;
type Summary = NonNullable<Body["summary"]>;
type Part = Summary["sections"][number];
type Done = (message: string) => Promise<void>;
type Open = { kind: "edit"; part: Part } | { kind: "approve" | "make" };
/** What only a person can know, so nothing is suggested for it. */
const ASKS: Partial<Record<Part["id"], string>> = { next: "The few things you'll do in the coming weeks. One line for each.", needed: "What you need from the people who read this, such as a decision, a hire or an introduction. If it's nothing, say so." };

export default function Screen({ body: first }: ScreenProps<Body>) {
  const { say, workspace } = useSignedIn();
  const brain = useOpensBrain();
  const [query] = useSearchParams();
  const go = useNavigate();
  const chosen = query.get("summary");
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const latest = useRef(0);
  /** Whatever was changed is saved by now, so a failure here only means that the page is out of date. */
  const reread = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const page = await call("module", { params: { name: "leadership-summary" }, query: { ...(chosen && { summary: chosen }) } });
      const next = output.parse(page.body);
      if (mine === latest.current) { setBody(next); setOld(false); }
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      if (mine === latest.current) setOld(true);
    }
  }, [chosen]);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);

  // The page itself loaded what the address named when it opened. Later choices load here.
  const asked = useRef(reread);
  useEffect(() => {
    if (asked.current === reread) return;
    asked.current = reread;
    void reread().then(() => { window.scrollTo(0, 0); focusTitle(); });
  }, [reread]);
  const { summary, making, month, others } = body;
  useEffect(() => {
    if (!making.running) return;
    const timer = setInterval(() => void reread(), POLL_MS);
    return () => clearInterval(timer);
  }, [making.running, reread]);

  const make = async () => {
    await call("makeSummary", { body: { replace: month.has === "draft" } });
    if (chosen) await go(PAGE);
    else await reread();
  };
  const close = () => setOpen(null);
  const draft = summary?.status === "draft";
  return (
    <>
      {old && <LateNote title="This may be out of date.">We couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {making.running && <p className="making" role="status">A summary is being made. That takes up to a few minutes, and it shows up here by itself.</p>}
      {making.error && <div className="note warn"><p><strong>{making.error.what}</strong></p><p>{making.error.next}</p></div>}
      <div className={summary ? "board" : undefined}>
      {summary && (
        <article className="summary" aria-label={`Leadership summary of ${summary.month}`}>
          <h2 className="print-only">{workspace.name}: leadership summary, {summary.month}</h2>
          <header className="review-head">
            <div>
              <p className="paper-of no-print">{workspace.name}</p>
              <h2 className="no-print">{summary.month}</h2>
              <p className="review-state no-print">
                <Status of={summary.status} />
                {summary.version > 1 && <span>Version {summary.version}</span>}
                {summary.approvedAt && <span>Approved {summary.approvedBy ? `by ${summary.approvedBy}, ` : ""}{when(summary.approvedAt, workspace.timeZone)}</span>}
                {!body.newest && <Link to={PAGE}>Go to the newest</Link>}
              </p>
            </div>
            <div className="actions">
              {draft && !making.running && <Button kind="main" onClick={() => setOpen({ kind: "approve" })}>Approve</Button>}
              {!draft && !summary.other && <Correct id={summary.id} go={(id) => void go(`${PAGE}?summary=${id}`)} />}
              <Button onClick={() => window.print()}>Print or save as PDF</Button>
            </div>
          </header>
          {draft && <p className="muted no-print">Only owners see this page. Read it, write what's next and what's needed, and then approve it. After that you can share it.</p>}
          {draft && <p className="print-only">Draft. Nobody has approved this yet.</p>}
          {summary.other && (
            <p className="no-print">{summary.other.status === "draft" ? "A corrected version is waiting." : "The approved version still counts."}{" "}
              <Link to={`${PAGE}?summary=${summary.other.id}`}>{summary.other.status === "draft" ? "Open the draft" : "Open the approved one"}</Link></p>
          )}
          <SummaryText of={summary} brain={brain} frozenOn={frozenDay(summary.frozenAt, workspace.timeZone)} act={draft ? (part) => (
            <div className="actions"><Button kind="quiet" label={`${part.lines.length ? "Edit" : "Write"}: ${part.title}`} onClick={() => setOpen({ kind: "edit", part })}>{part.lines.length ? "Edit" : "Write"}</Button></div>
          ) : undefined} />
          {summary.writtenNote && !making.running && <p className="muted no-print">{summary.writtenNote}</p>}
        </article>
      )}
      {!summary && <Nothing making={making.running} make={make} />}
      <div className={summary ? "board-side" : undefined}>
      {summary && !draft && (
        <LinksPart thing="summary" links={summary.links} isOwner done={done} make={(showNames) => call("shareSummary", { params: { id: summary.id }, body: { showNames } })} end={(id) => call("endSummaryLink", { params: { id } })} />
      )}
      {summary && !making.running && <MakePart body={body} make={make} ask={() => setOpen({ kind: "make" })} />}
      {others.length > 0 && <Section title="Other months"><Rows empty="" items={others.map((other) => ({ id: other.id, title: <Link to={`${PAGE}?summary=${other.id}`}>{other.label}</Link>, aside: <>{other.version > 1 && `Version ${other.version}`}<Status of={other.status} /></> }))} /></Section>}
      </div>
      </div>

      {summary && open?.kind === "edit" && <Edit summary={summary} part={open.part} onClose={close} done={done} />}
      {summary && open?.kind === "approve" && (
        <Confirm title={`Approve the summary of ${summary.month}?`} yes="Approve" busyLabel="Approving…" onClose={close} onYes={async () => { await call("approveSummary", { params: { id: summary.id }, body: { rev: summary.rev } }); await done("The summary is approved. You can share it now."); }}>
          <p>Its text and numbers no longer change. Only owners see it until you make a private link. If something is wrong later, you can start a corrected version.</p>
        </Confirm>
      )}
      {open?.kind === "make" && (
        <Confirm title="Make this summary again?" yes="Make it again" busyLabel="Starting…" danger onClose={close} onYes={make}>
          <p>The draft of {month.label} is replaced, with everything you wrote in it, and the numbers are taken again. An approved version stays.</p>
        </Confirm>
      )}
    </>
  );
}

const frozenDay = (at: string, timeZone: string): string => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const Status = ({ of }: { of: Summary["status"] }) => <Tag tone={of === "approved" ? "good" : "warn"}>{of === "approved" ? "Approved" : "Draft"}</Tag>;

function Correct({ id, go }: { id: string; go: (id: string) => void }) {
  const { busy, failure, run } = useAction();
  return (
    <>
      <Button busy={busy} busyLabel="Starting…" onClick={() => void run(async () => { go((await call("correctSummary", { params: { id } })).id); })}>Correct it</Button>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

function Edit({ summary, part, onClose, done }: { summary: Summary; part: Part; onClose: () => void; done: Done }) {
  const { texts, tokens } = summary.edit;
  return (
    <Dialog title={part.title} onClose={onClose}>
      <div className="wide">
        <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
          await call("editSummary", { params: { id: summary.id }, body: { rev: summary.rev, section: part.id, text: toStored(read("text"), { tokens }) } });
          // The window closes last: an approval right after this has to name the new version.
          await done("Your wording is saved.");
          onClose();
        }}>
          <p>Numbers can't be typed. Pick one from the list below, with its curly brackets, and it is filled in from the report. That way every number leads back to where it came from.</p>
          <TextAreaField name="text" label="Text, one line for each point" rows={7} defaultValue={texts[part.id]} hint={ASKS[part.id]} />
          {tokens.length > 0 && (
            <details className="more">
              <summary>Numbers you can use</summary>
              <dl className="facts">{tokens.map(({ token, label }) => <div key={token}><dt><code>{token}</code></dt><dd>{label}</dd></div>)}</dl>
            </details>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

function Nothing({ making, make }: { making: boolean; make: () => Promise<void> }) {
  const { busy, failure, run } = useAction();
  return (
    <>
      {failure && <ErrorNote failure={failure} />}
      <Empty icon="leadership-summary" title="No summary yet" action={!making && <Button kind="main" busy={busy} busyLabel="Starting…" onClick={() => void run(make)}>Make one now</Button>}>
        One is drafted on the first morning of each month, from your reports and the weekly reviews you approved. Only owners see it until you share it.
      </Empty>
    </>
  );
}

function MakePart({ body: { ai, month }, make, ask }: { body: Body; make: () => Promise<void>; ask: () => void }) {
  const { busy, failure, run } = useAction();
  return (
    <Section title="Make one" note="One is drafted on the first morning of each month, with the numbers of the last four whole weeks.">
      {ai !== "on" && <p className="muted">{ai === "off" ? "The AI is off." : "The AI limit is reached."} Summaries are complete without it, only plainer.</p>}
      {failure && <ErrorNote failure={failure} />}
      <div><Button busy={busy} busyLabel="Starting…" onClick={() => (month.has === "draft" ? ask() : void run(make))}>{month.has === null ? `Make the one for ${month.label}` : month.has === "draft" ? `Make the one for ${month.label} again` : `Make a new version for ${month.label}`}</Button></div>
    </Section>
  );
}
