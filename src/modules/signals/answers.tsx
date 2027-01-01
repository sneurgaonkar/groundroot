// AI answers: who the models name when a buyer asks, and what they get wrong.
// An answer is a stranger's text. It is shown as plain text, and a page it
// cites opens only over https.
import { createContext, use, useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { MOST_LETTERS, MOST_QUESTIONS } from "../../core/api/answers.ts";
import { Act } from "../../web/act.tsx";
import { ApiFailure, call } from "../../web/api.ts";
import { Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { day, dollars, plural, when } from "../../web/format.ts";
import { Button, Confirm, Dialog, Empty, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { answers, type AnswersBody } from "./output.ts";

type Page = { body: AnswersBody; done: (message: string) => Promise<void>; show: (month: string) => Promise<void> };
const PageContext = createContext<Page | null>(null);
function usePage(): Page {
  const page = use(PageContext);
  if (!page) throw new Error("usePage needs the AI answers page above it");
  return page;
}
const monthName = (month: string): string => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const of = (count: number, all: number): string => `${count} of ${all}`;

export function AnswersPage({ body: first }: { body: AnswersBody }) {
  const { say } = useSignedIn();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [adding, setAdding] = useState(false);
  const read = useCallback(async (month: string | null) => {
    try {
      setBody(answers.parse((await call("subPage", { params: { name: "signals", page: "answers" }, ...(month && { query: { month } }) })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  }, []);
  const page = useMemo(() => ({ body, done: async (message: string) => { say(message); await read(body.month); }, show: read }), [body, say, read]);
  const { canEdit, questions, sample, month } = body;
  const add = canEdit && <Button kind="main" onClick={() => setAdding(true)}>Add questions</Button>;
  return (
    <PageContext value={page}>
      {old && <LateNote title="This may be out of date.">We couldn't get the newest version of this page. A change you made is saved. <Button onClick={() => void read(body.month)}>Try again</Button></LateNote>}
      {questions.length === 0 ? (
        <Empty icon="ask" title="No questions yet" action={add}>
          {canEdit ? "Write down what your buyers ask before they know you, such as: What is the best tool for planning shifts in a clinic? Once a month the AI models you connect are asked, and you see who they name." : "Once an owner or editor adds the questions your buyers ask, you'll see here who the AI models name."}
        </Empty>
      ) : (
        <>
          {sample && <p className="note" role="note"><Tag>Sample</Tag> These questions and answers are made up. They go away once you add a question of your own.</p>}
          {canEdit && <div className="actions tools">{add}</div>}
          {month === null ? <p className="muted">No answers yet. {body.companies.some((one) => one.state === "on") ? "The questions are asked in the morning, and the answers show up here." : "Nobody is asked yet. See who can be asked below."}</p> : <><Counts /><Claims /></>}
          <Questions />
        </>
      )}
      <Companies />
      {adding && <AddQuestions onClose={() => setAdding(false)} />}
    </PageContext>
  );
}

function Counts() {
  const { body: { counts, names, months, month, us }, show } = usePage();
  const all = counts.reduce((sum, one) => sum + one.answers, 0);
  return (
    <Section title={`Who the answers name in ${monthName(month!)}`} note="Each model is asked each question once a month, through its paid service. The app that people use can answer in another way, and the same question can get another answer tomorrow. So read this as a trend, not as a rank.">
      {months.length > 1 && <SelectField name="month" label="Month" value={month!} options={months.map((value) => ({ value, label: monthName(value) }))} onChange={(value) => void show(value)} />}
      <div className="tables">
      <div className="scroll" tabIndex={0} role="group" aria-label={`Answers that name ${us}`}>
        <table className="table report-table">
          <thead><tr><th scope="col">Asked</th><th scope="col" className="num">Name you</th><th scope="col" className="num">Month before</th><th scope="col" className="num">Name you first</th><th scope="col" className="num">Cite your website</th></tr></thead>
          <tbody>{counts.map((one) => (
            <tr key={one.provider}><th scope="row">{one.title}</th><td className="num">{of(one.namesUs, one.answers)}</td><td className="num">{one.before ? of(one.before.namesUs, one.before.answers) : "Not known"}</td><td className="num">{of(one.firstUs, one.answers)}</td><td className="num">{of(one.citesUs, one.answers)}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="scroll" tabIndex={0} role="group" aria-label="Who comes up">
        <table className="table report-table">
          <thead><tr><th scope="col">Company</th><th scope="col" className="num">Answers that name it</th></tr></thead>
          <tbody>{names.map((one) => <tr key={one.name}><th scope="row">{one.name}{one.own && <> <Tag tone="strong">You</Tag></>}</th><td className="num">{of(one.answers, all)}</td></tr>)}</tbody>
        </table>
      </div>
      </div>
      <p className="muted">We look for your company, your brand search words and the competitors in Brain. A company that isn't there isn't counted. The month before is shown when it had an answer to the same questions.</p>
    </Section>
  );
}

function Claims() {
  const { body: { claims, unchecked, skipped } } = usePage();
  const open = claims.filter((one) => one.state === "open"), decided = claims.filter((one) => one.state !== "open");
  return (
    <Section open title="Sentences that don't fit your facts" note="The AI compares what the answers say about you with your approved public facts, and only points. You decide what is wrong.">
      {open.length === 0 ? <p className="quiet-card">{unchecked > 0 ? "Nothing found so far." : "Nothing found."}</p> : <ul className="feed">{open.map((one) => <li key={`${one.answerId}-${one.id}`}><Claim claim={one} /></li>)}</ul>}
      {unchecked > 0 && <p className="muted">{plural(unchecked, "answer isn't", "answers aren't")} compared yet. We try again every morning. It needs the AI switched on, and at least one approved public fact in Brain.</p>}
      {skipped > 0 && <p className="muted">{plural(skipped, "sentence was", "sentences were")} left out of the comparison, because of an address in it or because it speaks to an AI. Read the answers below yourself.</p>}
      {decided.length > 0 && <details className="more"><summary>Show {decided.length} you decided about</summary><ul className="feed">{decided.map((one) => <li key={`${one.answerId}-${one.id}`}><Claim claim={one} /></li>)}</ul></details>}
    </Section>
  );
}

function Claim({ claim }: { claim: AnswersBody["claims"][number] }) {
  const { workspace } = useSignedIn();
  const canOpen = useCanOpen();
  const { body: { canEdit }, done } = usePage();
  const about = claim.sentence.slice(0, 80);
  const decide = (to: typeof claim.state, said: string) => async () => { await call("decideClaim", { params: { id: claim.answerId }, body: { claim: claim.id, to } }); await done(said); };
  return (
    <article className="signal">
      <div className="versus">
        <div className="side said-there">
          <p className="muted">{claim.title}, asked: {claim.question}</p>
          <blockquote>{claim.sentence}</blockquote>
        </div>
        <div className="side our-fact">
          <p className="muted">Your fact</p>
          <p>{claim.fact}</p>
          {canOpen("brain") && <p><Link to={`/m/brain?${new URLSearchParams({ fact: claim.factKey })}`}>Open Brain<span className="hidden"> at this fact</span></Link></p>}
        </div>
      </div>
      {claim.state !== "open" && <p className="muted"><Tag tone={claim.state === "wrong" ? "bad" : "good"}>{claim.state === "wrong" ? "Wrong" : "Fine as it is"}</Tag> {claim.by && `Decided by ${claim.by}`}{claim.at && `, ${when(claim.at, workspace.timeZone)}`}</p>}
      {claim.state === "wrong" && <p className="muted">You can't correct a model directly. Say the right thing clearly on your own website, and ask the pages it cites to fix theirs.</p>}
      {canEdit && <div className="actions">
        {claim.state === "open" ? <>
          <Act name="It's wrong" about={about} kind="plain" busy="Saving…" run={decide("wrong", "Marked as wrong.")} />
          <Act name="It's fine" about={about} busy="Saving…" run={decide("fine", "Marked as fine.")} />
        </> : <Act name="Decide again" about={about} busy="Changing…" run={decide("open", "It's open again.")} />}
      </div>}
    </article>
  );
}

function Questions() {
  const { workspace } = useSignedIn();
  const { body: { questions, canEdit, sample, month }, done } = usePage();
  const [removing, setRemoving] = useState<AnswersBody["questions"][number] | null>(null);
  return (
    <Section title={month === null ? "The questions" : "The questions and their answers"} note={`Up to ${MOST_QUESTIONS}. None of them names your company, because the point is who comes up by itself.`}>
      <ul className="asked">
        {questions.map((one) => (
          <li key={one.id}>
            <article>
              <h3>{one.question}</h3>
              {!one.on && <p><Tag>Paused</Tag></p>}
              {one.namesUs && <p><Tag tone="warn">Not asked</Tag> It holds a name of your company. Delete it and ask in another way.</p>}
              {one.answers.map((answer) => (
                <details key={answer.id} className="more"><summary>{answer.title}: {answer.named.length > 0 ? `names ${answer.named.join(", ")}` : "names nobody you know"}<span className="hidden">, asked: {one.question}</span></summary>
                  <p className="model-text">{answer.text}</p>
                  {answer.cited.length > 0 && <ol className="cited">{answer.cited.map((page, i) => <li key={i}>{page.url.startsWith("https://") && !sample ? <a href={page.url} target="_blank" rel="noopener noreferrer nofollow">{page.title ?? page.url}<span className="hidden"> (opens a new tab)</span></a> : page.title ?? page.url} <span className="muted">{hostOf(page.url)}</span>{page.own && <> <Tag tone="strong">Yours</Tag></>}</li>)}</ol>}
                  <p className="muted">Asked {when(answer.askedAt, workspace.timeZone)}{answer.model && `, model ${answer.model}`}. Written by an AI, and not checked by anyone.</p>
                </details>
              ))}
              {canEdit && !sample && <div className="actions">
                <Act name={one.on ? "Pause" : "Ask again"} about={one.question} busy="Changing…" run={async () => { await call("switchQuestion", { params: { id: one.id }, body: { on: !one.on } }); await done(one.on ? "It isn't asked any more. Its answers stay." : "It is asked again."); }} />
                <Button kind="quiet" label={`Delete: ${one.question}`} onClick={() => setRemoving(one)}>Delete</Button>
              </div>}
            </article>
          </li>
        ))}
      </ul>
      {removing && (
        <Confirm title="Delete this question?" yes="Delete it" busyLabel="Deleting…" danger onClose={() => setRemoving(null)} onYes={async () => { await call("removeQuestion", { params: { id: removing.id } }); await done("The question and its answers are deleted."); }}>
          <p>{removing.question}</p>
          <p>Every answer to it is deleted too, also those of earlier months. To keep them, pause it.</p>
        </Confirm>
      )}
    </Section>
  );
}
const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "");

function AddQuestions({ onClose }: { onClose: () => void }) {
  const { done } = usePage();
  return (
    <Dialog title="Add questions" onClose={onClose}>
      <Form submit="Add them" busyLabel="Adding…" onCancel={onClose} onSubmit={async (read) => {
        const { added } = await call("addQuestions", { body: { questions: read("questions").split("\n").map((line) => line.trim()).filter(Boolean) } });
        onClose();
        await done(added === 0 ? "They were on the list already." : `${plural(added, "question")} added.`);
      }}>
        <TextAreaField name="questions" label="One question on each line" rows={8} hint={`Ask as a buyer who doesn't know you yet. Leave out your own name, and the names of people and customers. Up to ${MOST_LETTERS} characters each.`} />
      </Form>
    </Dialog>
  );
}

const cents = (usd: number): string => dollars(Math.max(usd, 0.01));
function Companies() {
  const { modules, isOwner: owner } = useSignedIn();
  const { body: { companies, isOwner, willAsk, mostCalls, cost, thisMonth }, done } = usePage();
  const [starting, setStarting] = useState<AnswersBody["companies"][number] | null>(null);
  const connections = owner && modules.some((module) => module.name === "connections" && module.enabled);
  const state = (one: AnswersBody["companies"][number]): string => {
    if (one.state === "none") return isOwner ? "Not connected. It needs a key from your own account there." : "Not connected. An owner can do that.";
    if (one.state === "stopped") return `${one.why!.what} ${one.why!.next}`;
    if (one.state === "off") return "Connected, but nothing is asked until an owner switches it on.";
    const left = willAsk - one.answers;
    const progress = willAsk === 0 ? "There is nothing to ask." : left <= 0 ? `All ${plural(willAsk, "question")} of ${monthName(thisMonth)} are answered.` : `${of(one.answers, willAsk)} questions answered for ${monthName(thisMonth)}.`;
    return `${progress} ${left > 0 && one.calls >= mostCalls ? `This month's ${mostCalls} calls are used up, so the rest isn't asked before next month.` : left > 0 ? "The rest is asked in the mornings." : ""}`.trim();
  };
  return (
    <Section title="Who is asked" note="Only the question is sent, with nothing about you or your workspace. Google isn't on the list, because its rules forbid storing such answers.">
      <Rows empty="" items={companies.map((one) => ({
        id: one.kind, icon: "ai", title: one.title, detail: state(one),
        aside: <>
          {one.state === "on" && <Tag tone="good">On</Tag>}{one.state === "stopped" && <Tag tone="bad">Stopped</Tag>}
          {isOwner && one.state === "off" && willAsk > 0 && <Button label={`Switch on: ${one.title}`} onClick={() => setStarting(one)}>Switch on</Button>}
          {isOwner && one.state === "on" && <Act name="Switch off" about={one.title} busy="Switching off…" run={async () => { await call("switchAsking", { params: { kind: one.kind }, body: { on: false } }); await done(`${one.title} isn't asked any more.`); }} />}
          {connections && (one.state === "none" || one.state === "stopped") && <Link to="/m/connections" aria-label={`Open Connections for ${one.title}`}>Open Connections</Link>}
        </>,
      }))} />
      {isOwner && willAsk === 0 && companies.some((one) => one.state === "off") && <p className="muted">Add a question first. Then you see the likely cost, and can switch it on.</p>}
      {starting && (
        <Confirm title={`Ask ${starting.title} every month?`} yes="Switch it on" busyLabel="Switching on…" onClose={() => setStarting(null)} onYes={async () => { await call("switchAsking", { params: { kind: starting.kind }, body: { on: true } }); await done(`${starting.title} is asked from the next morning on.`); }}>
          <p><strong>Likely between {cents(cost.lowUsd)} and {cents(cost.highUsd)} a month</strong> for your {plural(willAsk, "question")}. What it really is depends on the model you picked and on how much it reads.</p>
          <p>{starting.title} bills you directly. This is worked out from public prices of {day(cost.pricesFrom)}, and they can change. It doesn't count towards the monthly AI limit of Groundroot, so also set a limit in your account there.</p>
          <p>It is never asked more than {mostCalls} times a month, however many questions you add or tries fail.</p>
          <p>Your questions go to {starting.title}, and nothing else does.</p>
        </Confirm>
      )}
    </Section>
  );
}
