// What to write about next: the list the team made, and ideas from the data.
import { useState } from "react";
import { Link } from "react-router";
import { TOPIC_STATES } from "../../core/api/studio.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { day, days, number, plural } from "../../web/format.ts";
import { Button, Confirm, Dialog, Empty, ErrorNote, LateNote, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { type Topics, topics as shape } from "./output.ts";

type Topic = Topics["topics"][number];
type Idea = Topics["questions"]["ideas"][number];
const STATES: Record<Topic["status"], string> = { idea: "Idea", planned: "Planned", writing: "Being written", done: "Done", dropped: "Dropped" };
const FROM: Record<Topic["origin"], string> = { search: "from search", question: "a buyers' question", person: "from the team" };
const newId = () => crypto.randomUUID().replaceAll("-", "");

export function TopicsPage({ body: first }: { body: Topics }) {
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const [adding, setAdding] = useState(false);
  /** What was done is saved by now, so a failure here only means that the list is out of date. */
  const reread = async () => {
    try {
      setBody(shape.parse((await call("subPage", { params: { name: "write", page: "topics" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  };
  const { search, questions, pages } = body;
  const list = (...states: Topic["status"][]) => body.topics.filter((topic) => states.includes(topic.status));
  const rows = (items: Topic[]) => <ul className="rows topic-list">{items.map((topic) => <TopicRow key={topic.id} topic={topic} people={body.people} reread={reread} />)}</ul>;
  const open = list("writing", "planned", "idea"), done = list("done"), dropped = list("dropped");
  const add = <Button kind="main" onClick={() => setAdding(true)}>Add a topic</Button>;
  return (
    <>
      {old && <LateNote title="This list may be out of date.">Your change is saved, but we couldn't get the newest list. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      <Section title="Your topics" note="What the team plans to write, with the next due day first." aside={open.length > 0 && add}>
        {open.length > 0 ? rows(open) : <Empty icon="write" title="No topics yet" action={add}>Take one of the ideas below, or add your own.</Empty>}
        {done.length > 0 && <details className="more"><summary>Done ({done.length})</summary>{rows(done)}</details>}
        {dropped.length > 0 && <details className="more"><summary>Dropped ({dropped.length})</summary><p className="muted">These ideas don't come back by themselves. Edit one to pick it up again.</p>{rows(dropped)}</details>}
      </Section>
      <div className="columns even">
      <Section title="Ideas from search" note={search ? `Searches where you almost show up, or show up and aren't picked. ${days(search.period)}.` : "Searches where you almost show up, or show up and aren't picked."}>
        {search ? <Ideas ideas={search.ideas} more={search.more} none="Nothing new stands out. Every idea is on your list, was dropped, or has too few views to tell." reread={reread} /> : <p className="muted">No search numbers yet. <Link to="/m/connections">Connect Google Search Console</Link>, and ideas appear here.</p>}
        {search && search.notes.length > 0 && <ul className="notes">{search.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      </Section>
      <Section title="Questions buyers ask" note="From the Playbook. Only the ones with an approved answer that you can say outside.">
        <Ideas ideas={questions.ideas} more={questions.more} none="No new question. Answer one in the Playbook, and it appears here." reread={reread} />
      </Section>
      </div>
      <p className="muted">{pages > 0 ? `We compared each topic with the titles and addresses of ${plural(pages, "page")} on your website. That is a guess by words: it can miss a page that says the same in other words.` : "We don't have a list of your website's pages, so nobody checked whether a topic repeats one."}</p>
      {adding && <Edit topic={null} people={body.people} onClose={() => setAdding(false)} reread={reread} />}
    </>
  );
}

const Repeats = ({ page }: { page: Topic["repeats"] }) => page && <span className="muted">May repeat a page you have: <a href={page.url} target="_blank" rel="noopener noreferrer">{page.title} (opens a new tab)</a></span>;

function TopicRow({ topic, people, reread }: { topic: Topic; people: Topics["people"]; reread: () => Promise<void> }) {
  const { say } = useSignedIn();
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const { id, title, brief, status, origin, dueOn, late, owner, draft, repeats } = topic;
  return (
    <li>
      <div className="row-main">
        <span className="row-title">{title}</span>
        <span className="muted">{[FROM[origin], owner ? owner.name : "nobody yet", dueOn && `due ${day(dueOn)}`].filter(Boolean).join(", ")}</span>
        {brief && <span className="topic-brief">{brief}</span>}
        <Repeats page={repeats} />
        <div className="actions">
          {draft ? <Link className="button" to={`/m/write?draft=${draft.id}`}>Open the draft</Link> : status !== "dropped" && status !== "done" && <Link className="button" to={`/m/write?topic=${id}`} aria-label={`Start a draft: ${title}`}>Start a draft</Link>}
          <Button kind="quiet" label={`Edit ${title}`} onClick={() => setOpen("edit")}>Edit</Button>
          <Button kind="quiet" label={`Delete ${title}`} onClick={() => setOpen("delete")}>Delete</Button>
        </div>
      </div>
      <div className="row-aside">{late && <Tag tone="warn">Past its due day</Tag>} <Tag tone={status === "writing" ? "strong" : status === "done" ? "good" : "plain"}>{STATES[status]}</Tag></div>
      {open === "edit" && <Edit topic={topic} people={people} onClose={() => setOpen(null)} reread={reread} />}
      {open === "delete" && (
        <Confirm title="Delete this topic?" yes="Delete it" busyLabel="Deleting…" danger onClose={() => setOpen(null)} onYes={async () => { await call("deleteTopic", { params: { id } }); say("The topic is deleted."); await reread(); }}>
          <p>{title}</p>
          <p>{origin === "person" ? "It goes for everyone." : "The same idea can come back from your data. To keep it away, set it to Dropped."}{draft && " Its draft stays."}</p>
        </Confirm>
      )}
    </li>
  );
}

function Edit({ topic, people, onClose, reread }: { topic: Topic | null; people: Topics["people"]; onClose: () => void; reread: () => Promise<void> }) {
  const { say } = useSignedIn();
  const [id] = useState(() => topic?.id ?? newId());
  // Someone who may not write any more still shows until another is chosen.
  const everyone = topic?.owner && !people.some((one) => one.id === topic.owner!.id) ? [...people, topic.owner] : people;
  return (
    <Dialog title={topic ? "Edit this topic" : "Add a topic"} onClose={onClose}>
      <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
        await call("saveTopic", { params: { id }, body: { title: read("title"), brief: read("brief") || null, status: TOPIC_STATES.find((state) => state === read("status"))!, ownerId: read("ownerId") || null, dueOn: read("dueOn") || null, mark: topic?.mark ?? null } });
        say("Topic saved.");
        await reread();
        onClose();
      }}>
        <Field name="title" label="What it is about" defaultValue={topic?.title} maxLength={200} autoComplete="off" />
        <TextAreaField name="brief" label="Brief (optional)" rows={5} defaultValue={topic?.brief ?? ""} maxLength={2_000} hint="Who it is for and what they should take away. The AI reads it when it writes a draft." />
        <SelectField name="status" label="Status" value={topic?.status ?? "idea"} options={TOPIC_STATES.map((value) => ({ value, label: STATES[value] }))} />
        <SelectField name="ownerId" label="Who writes it" value={topic?.owner?.id ?? ""} options={[{ value: "", label: "Nobody yet" }, ...everyone.map((one) => ({ value: one.id, label: one.name }))]} />
        <Field name="dueOn" type="date" label="Due day (optional)" defaultValue={topic?.dueOn ?? ""} />
      </Form>
    </Dialog>
  );
}

const why = ({ gap }: Idea): string | null => gap && `${gap.kind === "next_page" ? "Just below the first page" : "Seen often, rarely clicked"}: ${gap.page} is at place ${number(Math.round(gap.place * 10) / 10)}${gap.seen === null ? "" : `, seen ${number(gap.seen)} times`}, with ${plural(gap.clicks, "click")}.`;

function Ideas({ ideas, more, none, reread }: { ideas: Idea[]; more: number; none: string; reread: () => Promise<void> }) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const decide = (idea: Idea, to: "idea" | "dropped") => void run(async () => {
    await call("decideIdea", { params: { id: newId() }, body: { origin: idea.origin, ref: idea.ref, to } });
    say(to === "idea" ? `Added: ${idea.title}` : `Dropped: ${idea.title}`);
    await reread();
  });
  return (
    <>
      {failure && <ErrorNote failure={failure} />}
      <Rows empty={none} items={ideas.map((idea) => ({
        id: idea.ref, title: idea.title, detail: <>{why(idea)}{idea.gap && idea.repeats && <br />}<Repeats page={idea.repeats} /></>,
        aside: <div className="actions"><Button busy={busy} busyLabel="Saving…" label={`Add ${idea.title}`} onClick={() => decide(idea, "idea")}>Add</Button><Button kind="quiet" busy={busy} busyLabel="Saving…" label={`Drop ${idea.title}`} onClick={() => decide(idea, "dropped")}>Drop</Button></div>,
      }))} />
      {more > 0 && <p className="muted">{plural(more, "more idea")} after these. Add or drop some to see the next ones.</p>}
    </>
  );
}
