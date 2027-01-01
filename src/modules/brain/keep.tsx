// Keep current: what may have to change in the Brain, with old and new side by
// side. Nothing on this page has happened yet, and only a person makes it so.
import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { STATE_NAMES, stateOf } from "../../brain/playbook.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { day, dayOf, plural } from "../../web/format.ts";
import { Button, Empty, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { EditFact } from "./edit.tsx";
import { type Body, keepCurrent, type KeepCurrent } from "./output.ts";
import { Questions } from "./questions.tsx";
import { Acts, BrainContext, Details, Internal, useBrain } from "./shared.tsx";
import { nameOf, TYPES } from "./words.ts";

type Suggestion = KeepCurrent["suggestions"][number];
type Due = KeepCurrent["old"][number];
const KIND: Record<Suggestion["kind"], string> = { new: "New fact", edit: "Change to a fact", retire: "Take a fact out of use" };
const SAID: Record<NonNullable<Suggestion["saidBy"]>, string> = {
  product: "Said by someone who keeps your product facts", sales: "Said by someone in sales", team: "Said by someone on your team", customer: "Said by a customer", record: "From your notes or your CRM", website: "From your website",
};
const MORNING = "Each morning we look at last night's calls and updates. What may have to change in the Brain then waits here for you.";
const FIRST = 10;
const factLink = (key: string) => `/m/brain?${new URLSearchParams({ fact: key })}`;

export function Keep({ body: first }: { body: KeepCurrent }) {
  const { say, workspace: { timeZone } } = useSignedIn();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  /** The change itself is saved by now, so a failure here only means that the page is out of date. */
  const reread = useCallback(async () => {
    try {
      setBody(keepCurrent.parse((await call("subPage", { params: { name: "brain", page: "keep-current" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
    return null;
  }, []);
  const done = useCallback(async (message: string) => { say(message); await reread(); }, [say, reread]);
  // The questions and the form are the ones of the Brain's own page.
  const brain = useMemo(() => {
    const like: Body = { today: body.today, canEdit: true, facts: [], more: false, drafts: [], questions: body.questions, documents: [], people: body.people };
    return { body: like, done, reread };
  }, [body, done, reread]);
  const nothing = body.suggestions.length + body.questions.length + body.passed.length + body.old.length === 0;
  return (
    <BrainContext value={brain}>
      {old && <LateNote title="This may be out of date.">Your change is saved, but we couldn't get the newest version of this page. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {body.failed && <LateNote title="The last look didn't finish.">Nothing is lost. It is tried again tomorrow morning. If this stays, open Health to see why.</LateNote>}
      {body.unread.length > 0 && (
        <LateNote title="We couldn't read everything.">
          <ul className="unread">{body.unread.map(({ what, why }) => <li key={what}>{what}: {why}</li>)}</ul>
        </LateNote>
      )}
      {!nothing && <p className="muted looked">{body.lookedAt ? `Last looked ${dayOf(body.lookedAt, timeZone)}. On a day with nothing new, this page stays as it is.` : MORNING}</p>}
      {nothing && <Empty icon="good" title="Nothing is waiting for you.">{body.lookedAt ? `Last looked ${dayOf(body.lookedAt, timeZone)}. ` : ""}{MORNING}</Empty>}
      <Questions />
      {body.suggestions.length > 0 && (
        <Section open title="Suggested changes" note="Nothing changes until you approve it. An idea you reject doesn't come back.">
          <ul className="ask-you">{body.suggestions.map((one) => <Card key={one.id} one={one} />)}</ul>
        </Section>
      )}
      {body.passed.length > 0 && <Dates title="The expected day has passed" note="Is the feature live, or is there a new date?" items={body.passed} about={(since) => `It was expected on ${since}`} />}
      {body.old.length > 0 && <Dates title="Not confirmed for 90 days" note="Read each one, and say whether it's still right." items={body.old} about={(since) => `Last confirmed ${since}`} confirm />}
    </BrainContext>
  );
}

function Card({ one }: { one: Suggestion }) {
  const { done } = useBrain();
  const [editing, setEditing] = useState(false);
  const { now, next } = one, name = nameOf(next.key);
  const accept = (fact: Parameters<typeof call<"acceptChange">>[1]["body"]["fact"]) => call("acceptChange", { params: { id: one.id }, body: { fact } });
  const approve = async () => {
    await accept(one.kind === "retire" ? null : { key: next.key, type: next.type, statement: next.statement, value: next.value, ownerId: now?.owner?.id ?? null, reviewBy: null, basedOn: now?.id ?? null, seen: now?.newest ?? null, approve: true });
    await done(one.kind === "retire" ? `Retired: ${name}.` : `Approved: ${name}.`);
  };
  const reject = async () => { await call("rejectChange", { params: { id: one.id } }); await done(`Rejected: ${name}. It isn't suggested again.`); };
  return (
    <li className="question on-card">
      <div className="fact-head">
        <h3><span className="muted">{TYPES[next.type].title}: </span>{name}</h3>
        <div className="tags"><Tag>{KIND[one.kind]}</Tag>{now?.audience === "internal" && <Internal />}</div>
      </div>
      <div className="sides from-to">
        <div className="choose">
          <p className="muted">Now</p>
          {now ? <><p className="says">{now.statement}</p>{now.type === "feature" && <p>{STATE_NAMES[stateOf(now.value)]}</p>}{now.sayLine && <p>Line to say: {now.sayLine}</p>}</> : <p>No fact says this yet.</p>}
        </div>
        <div className="choose">
          <p className="muted">Suggested</p>
          {one.kind === "retire" ? <p className="says">Take it out of use. It stays in the history.</p> : <><p className="says">{next.statement}</p>{next.type === "feature" ? <p>{STATE_NAMES[stateOf(next.value)]}</p> : !now && <Details of={next.key} value={next.value} />}</>}
        </div>
      </div>
      <div className="evidence">
        <p className="muted">{one.saidBy ? SAID[one.saidBy] : "Where it comes from"}</p>
        {one.evidence.map((item, i) => (
          <div key={i}>
            <blockquote>“{item.text}”</blockquote>
            <p className="muted">{item.link ? <a href={item.link} target="_blank" rel="noopener noreferrer">{item.label}</a> : item.label}</p>
          </div>
        ))}
      </div>
      {one.details && <p>The details or the line to say may still have the old words. Open it with Edit, check them, and approve it there.</p>}
      <Acts acts={[...(one.details ? [] : [{ name: "Approve", about: name, busy: "Approving…", main: true, run: approve }]), { name: "Reject", about: name, busy: "Rejecting…", run: reject }]}>
        {one.kind !== "retire" && <Button label={`Edit: ${name}`} onClick={() => setEditing(true)}>Edit</Button>}
      </Acts>
      {editing && <EditFact from={now} suggested={{ next, send: accept }} onClose={() => setEditing(false)} />}
    </li>
  );
}

function Dates({ title, note, items, about, confirm = false }: { title: string; note: string; items: Due[]; about: (since: string) => string; confirm?: boolean }) {
  const { done } = useBrain();
  const [all, setAll] = useState(false);
  const more = items.length - FIRST;
  return (
    <Section title={title} note={note}>
      <Rows empty="" items={(all ? items : items.slice(0, FIRST)).map((item) => ({
        id: item.id, title: <Link to={factLink(item.key)}>{nameOf(item.key)}</Link>,
        detail: <>{item.statement}{item.since && <><br /><span className="muted">{about(day(item.since))}</span></>}</>,
        aside: confirm && <Acts acts={[{ name: "Still right", about: nameOf(item.key), busy: "Saving…", run: async () => { await call("confirmFact", { params: { id: item.id } }); await done(`Confirmed today: ${nameOf(item.key)}.`); } }]} />,
      }))} />
      {more > 0 && !all && <div><Button kind="quiet" onClick={() => setAll(true)}>Show {plural(more, "more", "more")}</Button></div>}
    </Section>
  );
}
