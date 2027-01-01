// What customers say on calls: one thing to know first, then the topics, then
// their own words. What is picked is in the address, so any view can be shared.
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { voiceQuery, WHENS } from "../../core/api/voices.ts";
import type { ScreenProps } from "../../core/module.ts";
import { CheckField, Field, Form, SelectField } from "../../web/form.tsx";
import { days, number, plural, words } from "../../web/format.ts";
import { Button, Empty, ErrorNote, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { CALL_TYPES, PROMISE, ROLE_GROUPS, THEMES } from "../../voices/topics.ts";
import type { Body } from "./output.ts";
import { CallsPanel } from "../../web/calls/panel.tsx";
import { CALLED, Quotes } from "./quotes.tsx";
import { LeftOutCalls, Reading } from "./reading.tsx";

type Asked = ReturnType<typeof useAsked>;
const PERIODS = { "4w": "Last 4 weeks", "13w": "Last 13 weeks", "26w": "Last 26 weeks" } as const;

/** What the address asks for. Anything that makes no sense there is left out. */
function useAsked() {
  const [query] = useSearchParams();
  const read = voiceQuery.omit({ after: true }).safeParse(Object.fromEntries([...query].filter(([, value]) => value !== "")));
  return read.success ? read.data : {};
}
/** For whoever writes copy. Only owners and editors can use these. */
const FINER = ["theme", "role", "call", "strong"] as const;
const isNarrowed = (asked: Asked, canEdit: boolean): boolean => Boolean(asked.topic || asked.company || asked.words || (canEdit && FINER.some((key) => asked[key])));
const address = (asked: Asked): string => {
  const query = new URLSearchParams();
  for (const key of ["when", "topic", "company", "words", ...FINER] as const) if (asked[key]) query.set(key, asked[key]);
  return `/m/voices${query.size > 0 ? `?${query}` : ""}`;
};

export default function Screen({ body }: ScreenProps<Body>) {
  const asked = useAsked();
  // The page came with the answer to what the address asked first. A new one is only fetched for something else.
  const [first] = useState(() => address(asked));
  const [changed, setChanged] = useState(0);
  // A new install: only how to get the first call in, and nothing to filter.
  const fresh = address(asked) === first && changed === 0;
  const starting = fresh && isEmpty(body);
  return (
    <>
      {!starting && <div className="periods">
        <nav aria-label="Period">
          <ul>{WHENS.map((when) => <li key={when}><Link to={address({ ...asked, when })} aria-current={(asked.when ?? "4w") === when ? "true" : undefined}>{PERIODS[when]}</Link></li>)}</ul>
        </nav>
      </div>}
      {fresh
        ? <View view={body} asked={asked} onRead={() => setChanged(1)} />
        : <Other asked={asked} again={String(changed)} onRead={() => setChanged((n) => n + 1)} />}
      {/* Always in this place, or an upload that is under way would start over when the rest changes. */}
      <CallsPanel onChanged={() => setChanged((n) => n + 1)} />
    </>
  );
}

/** Before the first call. */
const isEmpty = ({ main, reading, companies, quotes, hidden }: Body): boolean => !main && !reading?.waiting && !reading?.failed && !reading?.leftOut.count && companies.length === 0 && quotes.length === 0 && !hidden;

/** Keeps the last answer on screen, dimmed, while the next one loads. */
function Other({ asked, again, onRead }: { asked: Asked; again: string; onRead: () => void }) {
  const voices = useLoad("voices", { query: asked }, again);
  if (voices.failure && !voices.busy && (voices.other || !voices.data)) return <ErrorNote failure={voices.failure} retry={() => void voices.reload()} />;
  return <div className={voices.other ? "refreshing" : undefined} aria-busy={voices.other || !voices.data}><Load from={voices} name="what customers say">{(data) => <View view={data} asked={asked} onRead={onRead} />}</Load></div>;
}

function View({ view, asked, onRead }: { view: Body; asked: Asked; onRead: () => void }) {
  const { main, topics, reading, unmatched, period } = view;
  const { when, topic, company } = asked;
  const narrowed = isNarrowed(asked, view.canEdit);
  const heard = topics.filter((one) => one.companies > 0);
  const quiet = topics.filter((one) => one.companies === 0).map((one) => one.topic);
  if (!narrowed && isEmpty(view)) return null; // the part about calls says what to do
  const most = Math.max(1, ...heard.map((one) => one.companies));
  return (
    <>
      <div className="voices-top">
      {main && (
        <div className="sheet lead-voice">
          <h2>{main.say}</h2>
          <p className="muted">{main.detail}</p>
          {topic !== main.topic && <p><Link className="button" to={address({ when, topic: main.topic })}>Read what they said</Link></p>}
        </div>
      )}
      {reading && <Reading reading={reading} onRead={onRead} />}
      </div>
      {main && (
        <Section title="What they talk about" note={`${days(period)}. We count companies: a customer who says it nine times counts once.`}>
          <ul className="heard">
            {heard.map((one) => (
              <li key={one.topic}>
                <Link to={address({ when, topic: one.topic, company })} aria-current={topic === one.topic ? "true" : undefined}>{words(one.topic)}</Link>
                <svg className="bar" aria-hidden="true"><rect className="whole" x="0" y="8" height="8" rx="4" width={`${(one.companies / most) * 100}%`} /></svg>
                <strong>{plural(one.companies, "company", "companies")}</strong>
                <span className="muted">{one.move !== "unclear" && <><Tag tone="strong">{one.move === "more" ? "More than before" : "Fewer than before"}</Tag> </>}{one.say}</span>
              </li>
            ))}
          </ul>
          {quiet.length > 0 && <p className="muted">Nobody talked about: {new Intl.ListFormat("en-US", { type: "disjunction" }).format(quiet)}.</p>}
          {unmatched > 0 && <p className="muted">{plural(unmatched, "call")} {unmatched === 1 ? "isn't" : "aren't"} counted, because we don't know which company was on {unmatched === 1 ? "it" : "them"}. What was said is still in the list below.</p>}
        </Section>
      )}
      <Section
        open
        title={topic === PROMISE ? "What your team promised" : "In their own words"}
        note={topic === PROMISE ? "Said by your side, not by customers. It never counts as a customer's voice." : "Copied from the call, word for word. The AI only picks the lines. Where someone said a person's name, you see [name]."}
      >
        <Filters key={address(asked)} view={view} asked={asked} />
        {view.meaning === "off" && <p className="muted">This search finds words, not other ways to say the same. {reading ? <>Finding by meaning needs the AI and a search index. {reading.ai === "on" ? "The index isn't set up here yet." : "The AI is off right now."}</> : ""}</p>}
        {view.meaning === "failed" && <LateNote title="Only exact words were searched.">Finding other ways to say the same didn't answer this time. Search again in a minute.</LateNote>}
        {view.quotes.length > 0
          ? <Quotes key={`${address(asked)}|${view.quotes[0]?.id}`} view={view} asked={asked} />
          : <Nothing view={view} narrowed={narrowed} asked={asked} />}
        {!view.finished && <p className="muted">There are more lines with these words than we looked through. Add a word or pick a topic to narrow it down.</p>}
        {view.leftOut > 0 && <p className="muted">{plural(view.leftOut, "line")} {view.leftOut === 1 ? "is" : "are"} left out, because {view.leftOut === 1 ? "it holds" : "they hold"} a contact detail or something that isn't meant for people.</p>}
        {reading && reading.leftOut.count > 0 && <LeftOutCalls {...reading.leftOut} />}
        {view.hidden && view.quotes.length > 0 && <p className="muted">There are more quotes that nobody has marked safe to use yet. An owner or an editor can do that.</p>}
      </Section>
    </>
  );
}

function Nothing({ view, narrowed, asked }: { view: Body; narrowed: boolean; asked: Asked }) {
  const { when } = asked;
  if (view.hidden) return <Empty title="Nothing here is marked safe to use yet">There are quotes, but you see only the ones an owner or an editor marked safe to use. Ask one of them.</Empty>;
  if (narrowed) return <Empty title="Nobody said that" action={<Link className="button" to={address({ when })}>Show everything</Link>}>{view.canEdit && FINER.some((key) => asked[key]) ? "Only quotes that the AI has sorted have a theme, a job or a mark for strong. Older ones have none. Take one filter off, or try a longer time." : "Try another word, another topic or a longer time."}</Empty>;
  return <Empty title="No quotes from this time" action={when !== "26w" && <Link className="button" to={address({ when: "26w" })}>Look at the last 26 weeks</Link>}>{view.reading && view.reading.waiting > 0 ? view.reading.ai === "on" ? "New calls are waiting to be read. Read them now, or come back tomorrow." : "New calls are waiting until the AI can read them." : "Quotes show up here the morning after a call comes in."}</Empty>;
}

const choices = <T extends string>(any: string, list: readonly T[], label: (one: T) => string) => [{ value: "", label: any }, ...list.map((value) => ({ value: value as string, label: label(value) }))];

const TOPIC_GROUPS = (topics: Body["topics"]) => [
  { label: "Customers", options: [{ value: "", label: "Any topic" }, ...topics.map(({ topic }) => topic).toSorted().map((value) => ({ value, label: words(value) }))] },
  { label: "Your side", options: [{ value: PROMISE, label: "What your team promised" }] },
];

function Filters({ view, asked }: { view: Body; asked: Asked }) {
  const navigate = useNavigate();
  const { say } = useSignedIn();
  const [promises, setPromises] = useState(asked.topic === PROMISE);
  const narrowed = isNarrowed(asked, view.canEdit);
  return (
    <div className="narrow">
      <Form
        submit="Show" busyLabel="Looking…"
        onSubmit={async (read) => {
          const topic = read("topic");
          const finer = topic === PROMISE ? {} : Object.fromEntries(FINER.map((key) => [key, read(key) || undefined])) as Pick<Asked, (typeof FINER)[number]>;
          await navigate(address({ when: asked.when, topic: (topic || undefined) as Asked["topic"], company: read("company") || undefined, words: topic === PROMISE ? undefined : read("words").trim() || undefined, ...finer }));
        }}
      >
        <div className="three">
          {promises ? <div className="field"><p className="muted">Promises are a plain list. They can't be searched by word.</p></div> : <Field name="words" type="search" label="Words" maxLength={200} defaultValue={asked.words} autoComplete="off" />}
          <SelectField name="topic" label="Topic" value={asked.topic ?? ""} groups={TOPIC_GROUPS(view.topics)} onChange={(topic) => setPromises(topic === PROMISE)} />
          <SelectField name="company" label="Company" value={asked.company ?? ""} options={[{ value: "", label: "Any company" }, ...view.companies.map(({ id, name }) => ({ value: id, label: name }))]} />
        </div>
        {view.canEdit && !promises && (
          <details className="more" open={FINER.some((key) => asked[key])}>
            <summary>More filters</summary>
            <div className="three">
              <SelectField name="theme" label="Theme" value={asked.theme ?? ""} options={choices("Any theme", THEMES, words)} />
              <SelectField name="role" label="Job of the speaker" value={asked.role ?? ""} options={choices("Any job", ROLE_GROUPS, words)} />
              <SelectField name="call" label="Said by" value={asked.call ?? ""} options={choices("Anyone", CALL_TYPES, (type) => words(CALLED[type]))} />
              <CheckField name="strong" label="Only strong quotes" checked={asked.strong === "yes"} />
            </div>
          </details>
        )}
      </Form>
      {narrowed && <Button kind="quiet" onClick={() => { void navigate(address({ when: asked.when })); say("Showing everything."); }}>Show everything</Button>}
      {narrowed && view.quotes.length > 0 && <p role="status" className="muted">{view.more ? `The first ${number(view.quotes.length)}, and there are more.` : plural(view.quotes.length, "quote")}</p>}
    </div>
  );
}
