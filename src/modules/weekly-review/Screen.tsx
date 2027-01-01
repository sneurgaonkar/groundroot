import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { chatNames } from "../../core/chat.ts";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Form, SelectField } from "../../web/form.tsx";
import { when } from "../../web/format.ts";
import { Button, Confirm, Empty, ErrorNote, focusTitle, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useOpensBrain } from "../../web/targets.tsx";
import { useAction } from "../../web/use.ts";
import { EditWords, Judge, RemoveFinding, type Review } from "./edit.tsx";
import { FindingView, ReviewTargets, Summary } from "./finding.tsx";
import { type Body, output } from "./output.ts";
import { ChatPart, chatSaid, LinksPart } from "./share.tsx";

const PAGE = "/m/weekly-review";
const POLL_MS = 3_000;
type Work = NonNullable<Body["work"]>;
type Week = Work["weeks"][number];
type Open = { kind: "summary" | "approve" } | { kind: "edit" | "remove"; finding: Review["findings"][number] } | { kind: "make"; week: Week };

export default function Screen({ body: first }: ScreenProps<Body>) {
  const { say, workspace } = useSignedIn();
  const [query] = useSearchParams();
  const go = useNavigate();
  const review = query.get("review"), week = query.get("week");
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const latest = useRef(0);
  /** Whatever was changed is saved by now, so a failure here only means that the page is out of date. */
  const reread = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const page = await call("module", { params: { name: "weekly-review" }, query: { ...(review && { review }), ...(week && { week }) } });
      const next = output.parse(page.body);
      if (mine === latest.current) { setBody(next); setOld(false); }
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      if (mine === latest.current) setOld(true);
    }
  }, [review, week]);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);

  // The page itself loaded what the address named when it opened. Later choices load here.
  const asked = useRef(reread);
  useEffect(() => {
    if (asked.current === reread) return;
    asked.current = reread;
    void reread().then(() => { window.scrollTo(0, 0); focusTitle(); });
  }, [reread]);

  const running = body.work?.making.running ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void reread(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, reread]);

  const make = async (chosen: Week) => {
    await call("makeReview", { body: { week: chosen.from, replace: chosen.has === "draft" } });
    if (week === chosen.from) await reread();
    else await go(`${PAGE}?week=${chosen.from}`);
  };
  const { work } = body;
  const close = () => setOpen(null);
  const shown = body.review;
  return (
    <>
      {old && <LateNote title="This may be out of date.">We couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {running && <p className="making" role="status">A review is being made. That takes up to a few minutes, and it shows up here by itself.</p>}
      {work?.making.error && <div className="note warn"><p><strong>{work.making.error.what}</strong></p><p>{work.making.error.next}</p></div>}
      <div className="review-page">
      <div>{shown ? <Reading body={body} review={shown} running={running} open={setOpen} done={done} go={(id) => void go(`${PAGE}?review=${id}`)} /> : <Nothing work={work} make={make} />}</div>
      <div className="review-side">
      {work && work.questions.length > 0 && (
        <Section title="Decisions still open" note="Questions from your calls and facts that wait for an answer.">
          <Rows empty="" items={work.questions.map(({ id, question }) => ({ id, title: question }))} />
          <p><Link to="/m/brain">{work.moreQuestions ? "Answer these and more in Brain" : "Answer them in Brain"}</Link></p>
        </Section>
      )}
      {shown?.status === "approved" && shown.work && <LinksPart thing="review" links={shown.work.links} isOwner={body.isOwner} done={done} make={(showNames) => call("shareReview", { params: { id: shown.id }, body: { showNames } })} end={(id) => call("endReviewLink", { params: { id } })} />}
      {work && <ChatPart slack={work.slack} isOwner={body.isOwner} review={shown} done={done} />}
      {work && shown && <MakePart work={work} make={make} ask={(chosen) => setOpen({ kind: "make", week: chosen })} />}
      {body.others.length > 0 && (
        <Section title="Other reviews">
          <Rows empty="" items={body.others.map((other) => ({
            id: other.id, title: <Link to={`${PAGE}?review=${other.id}`}>{other.label}</Link>,
            aside: <>{other.version > 1 && `Version ${other.version}`}{body.canEdit && <Status of={other.status} />}</>,
          }))} />
        </Section>
      )}
      </div>
      </div>
      {shown?.work && open?.kind === "summary" && <EditWords review={shown} work={shown.work} finding={null} onClose={close} done={done} />}
      {shown?.work && open?.kind === "edit" && <EditWords review={shown} work={shown.work} finding={open.finding} onClose={close} done={done} />}
      {shown?.work && open?.kind === "remove" && <RemoveFinding review={shown} work={shown.work} finding={open.finding} onClose={close} done={done} />}
      {shown?.work && open?.kind === "approve" && (
        <Confirm title="Approve this review?" yes="Approve" busyLabel="Approving…" onClose={close} onYes={async () => {
          const { slack } = await call("approveReview", { params: { id: shown.id }, body: { rev: shown.work!.rev } });
          await done(`The review is approved.${chatSaid(workspace.chat)[slack]}`);
        }}>
          <p>Everyone in this workspace can read it then, and its text no longer changes. If something is wrong later, you can start a corrected version.</p>
          {work?.slack.on && <p>A short version without customer names goes to {chatNames(workspace.chat)}.</p>}
        </Confirm>
      )}
      {open?.kind === "make" && (
        <Confirm title="Make this review again?" yes="Make it again" busyLabel="Starting…" danger onClose={close} onYes={() => make(open.week)}>
          <p>The draft of {open.week.label} is replaced, with all edits and marks in it. An approved version stays.</p>
        </Confirm>
      )}
    </>
  );
}

const Status = ({ of }: { of: Review["status"] }) => <Tag tone={of === "approved" ? "good" : "warn"}>{of === "approved" ? "Approved" : "Draft"}</Tag>;

type ReadingProps = { body: Body; review: Review; running: boolean; open: (open: Open) => void; done: (message: string) => Promise<void>; go: (id: string) => void };
function Reading({ body, review, running, open, done, go }: ReadingProps) {
  const { workspace } = useSignedIn();
  const correct = useAction(), brain = useOpensBrain();
  const { work } = review;
  const draft = work && review.status === "draft" ? work : null;
  return (
    <article className="review" aria-label={`Review of ${review.week.label}`}>
      <header className="review-head">
        <div>
          <h2>{review.week.label}</h2>
          <p className="review-state">
            {(work || !body.newest) && <Status of={review.status} />}
            {review.version > 1 && <span>Version {review.version}</span>}
            <span>{review.approvedAt ? `Approved ${work?.approvedBy ? `by ${work.approvedBy}, ` : ""}${when(review.approvedAt, workspace.timeZone)}` : `Made ${when(review.madeAt, workspace.timeZone)}`}</span>
            {!body.newest && <Link to={PAGE}>Go to the newest</Link>}
          </p>
        </div>
        <div className="actions">
          {draft && !running && <Button kind="main" onClick={() => open({ kind: "approve" })}>Approve</Button>}
          {work && review.status === "approved" && !work.other && (
            <Button busy={correct.busy} busyLabel="Starting…" onClick={() => void correct.run(async () => { go((await call("correctReview", { params: { id: review.id } })).id); })}>Correct it</Button>
          )}
        </div>
      </header>
      {correct.failure && <ErrorNote failure={correct.failure} />}
      {draft && <p className="muted">Only owners and editors see this draft. Check the reasons, change what isn't right, and then approve it.</p>}
      {work?.other && (
        <p>{work.other.status === "draft" ? "A corrected version is waiting." : "Others still see the approved version."}{" "}
          <Link to={`${PAGE}?review=${work.other.id}`}>{work.other.status === "draft" ? "Open the draft" : "Open the approved one"}</Link></p>
      )}
      <div className="sheet review-lead">
        <Summary notes={review.notes} summary={review.summary} />
        {draft && <div className="actions"><Button kind="quiet" onClick={() => open({ kind: "summary" })}>Edit the summary</Button></div>}
      </div>
      <ReviewTargets of={review.targets} brain={brain} />
      {review.findings.length > 0 && (
        <ol className="findings">
          {review.findings.map((finding) => (
            <FindingView key={finding.id} finding={finding} judge={draft ? (reason) => <Judge review={review} work={draft} reason={reason} done={done} /> : undefined}>
              {draft && (
                <div className="actions">
                  <Button kind="quiet" label={`Edit the wording of ${finding.title}`} onClick={() => open({ kind: "edit", finding })}>Edit the wording</Button>
                  <Button kind="quiet" label={`Take it out: ${finding.title}`} onClick={() => open({ kind: "remove", finding })}>Take it out</Button>
                </div>
              )}
            </FindingView>
          ))}
        </ol>
      )}
      {work?.writtenNote && !running && <p className="muted">{work.writtenNote}</p>}
      {review.findings.length > 0 && <p className="muted">"Usual" is the middle of the eight weeks before. Something that happened at the same time may be a coincidence.</p>}
    </article>
  );
}

function Nothing({ work, make }: { work: Work | null; make: (week: Week) => Promise<void> }) {
  const { busy, failure, run } = useAction();
  const last = work?.weeks[0];
  return (
    <>
      {failure && <ErrorNote failure={failure} />}
      <Empty icon="weekly-review" title="No review yet" action={last && !work.making.running && <Button kind="main" busy={busy} busyLabel="Starting…" onClick={() => void run(() => make(last))}>Make last week's review now</Button>}>
        {work ? "One is made every Monday at 6 AM. It says what moved, where it sits and what to decide. Others see it once you approve it." : "A review of the week shows up here as soon as an owner or editor has approved it."}
      </Empty>
    </>
  );
}

function MakePart({ work, make, ask }: { work: Work; make: (week: Week) => Promise<void>; ask: (week: Week) => void }) {
  const { busy, failure, run } = useAction();
  const last = work.weeks[0]!;
  const start = (week: Week) => (week.has === "draft" ? Promise.resolve(ask(week)) : make(week));
  if (work.making.running) return null;
  return (
    <Section title="Make a review" note="One is made every Monday at 6 AM. You can also make one yourself.">
      {work.ai !== "on" && <p className="muted">{work.ai === "off" ? "The AI is off." : "The AI limit is reached."} Reviews are complete without it, only plainer.</p>}
      {last.has === null && <div><Button kind="main" busy={busy} busyLabel="Starting…" onClick={() => void run(() => make(last))}>Make last week's review now</Button></div>}
      {failure && <ErrorNote failure={failure} />}
      <Form plain submit="Make this review" busyLabel="Starting…" onSubmit={(read) => start(work.weeks.find((week) => week.from === read("week"))!)}>
        <SelectField name="week" label="Week" value={last.from} options={work.weeks.map(({ from, label, has }) => ({ value: from, label: has ? `${label} (${has})` : label }))} hint="For an approved week, this starts a new version. The approved one stays until you approve the new one." />
      </Form>
    </Section>
  );
}
