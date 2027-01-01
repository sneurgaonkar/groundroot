// The Playbook: four pages to read before or during a call. They are made of
// approved facts each time they open, so changing a fact changes them all.
import { type ReactNode, useDeferredValue, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CARD_LISTS, FEATURE_STATES, STATE_NAMES, subjectOf, textOf, type FeatureState } from "../../brain/playbook.ts";
import { day, plural, words } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Empty, Section, Tag } from "../../web/parts.tsx";
import type { Playbook } from "./output.ts";
import { Internal, SayLine } from "./shared.tsx";
import { LABELS, nameOf } from "./words.ts";

type Told = Playbook["facts"][number];
type Card = { about: string; facts: Told[] };
const TONES: Record<FeatureState, "good" | "strong" | "plain" | "warn"> = { live: "good", coming: "strong", planned: "plain", not_sure: "warn", not_offered: "plain" };
const NONE = "Everything else";

const factLink = (key: string) => `/m/brain?${new URLSearchParams({ fact: key })}`;
const has = (fact: Told, kind: string) => textOf(fact.value, "kind") === kind;
const listOf = (fact: Told, name: string): string[] => { const found = fact.value?.[name]; return Array.isArray(found) ? found.map(String) : found === undefined ? [] : [String(found)]; };
const title = (fact: Told) => textOf(fact.value, "question") ?? textOf(fact.value, "name") ?? nameOf(fact.key);
const PAGES: Record<Playbook["page"], { find: string; group: string | null; empty: string; about: string; add: string; adds: string }> = {
  "message-guide": { find: "Find a message", group: null, empty: "No message guide yet", about: "It fills in from approved facts about your company, your positioning, your proof and how you write.", add: "message_rule", adds: "Add a message rule" },
  "product-tour": { find: "Find a feature", group: "part", empty: "No features yet", about: "Add a feature with what the customer sees and whether it's live, and it shows here once it's approved.", add: "feature", adds: "Add a feature" },
  "buyer-questions": { find: "Find a question", group: "topic", empty: "No questions yet", about: "Add a question that buyers ask, with the line to say, and it shows here once it's approved.", add: "buyer_question", adds: "Add a question" },
  competitors: { find: "Find a competitor", group: null, empty: "No competitors yet", about: "Add a competitor with what they are good at and where they stop, and it shows here once it's approved.", add: "competitor", adds: "Add a competitor" },
};

export function PlaybookPage({ body }: { body: Playbook }) {
  const { find, group, empty, about, add, adds } = PAGES[body.page];
  const [params] = useSearchParams();
  const [typed, setTyped] = useState("");
  const search = useDeferredValue(typed).trim().toLowerCase();
  const searchId = useId();
  if (body.facts.length === 0) {
    return <Empty icon="brain" title={empty} action={body.canEdit && <Link className="button main" to={`/m/brain?add=${add}`}>{adds}</Link>}>{body.canEdit ? about : "It fills in once an owner or editor approves facts for it."}</Empty>;
  }
  const groupOf = (fact: Told) => (group && textOf(fact.value, group)) || NONE;
  const found = body.facts.filter((fact) => {
    const text = [title(fact), nameOf(fact.key), fact.statement, fact.sayLine, fact.state && STATE_NAMES[fact.state], ...Object.values(fact.value ?? {}).flat()].join(" ").toLowerCase();
    return search.split(/\s+/).every((word) => text.includes(word));
  });
  // Someone may write "Price" once and "price" the next time. That is one topic.
  const groups = new Map(body.facts.map((fact) => [groupOf(fact).toLowerCase(), groupOf(fact)]));
  const names = group && groups.size > 1 ? [...groups].sort(([a], [b]) => Number(a === NONE.toLowerCase()) - Number(b === NONE.toLowerCase()) || a.localeCompare(b)) : [];
  // Anything may stand in the address, so a group that isn't there shows everything.
  const picked = names.find(([id]) => id === params.get("show"))?.[0] ?? null;
  // A search goes through every tab, because nobody knows which one to look in.
  const shown = picked && search === "" ? found.filter((fact) => groupOf(fact).toLowerCase() === picked) : found;
  return (
    <>
      <div className="playbook-find">
        <div className="field">
          <label htmlFor={searchId}>{find}</label>
          <input id={searchId} type="search" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
        </div>
        {body.canEdit && <Link className="button" to={`/m/brain?add=${add}`}><Icon name="add" size={16} />{adds}</Link>}
      </div>
      <p role="status" className="muted">{search !== "" && (shown.length === 0 ? "Nothing here has all of these words. Try fewer of them." : `${plural(shown.length, "match", "matches")}${picked ? ", from every tab" : ""}`)}</p>
      {body.more && <p className="muted">There is more than one page can hold. Export the Brain to see all of it.</p>}
      {names.length > 0 && (
        <div className="periods"><nav aria-label={group === "part" ? "Part of the product" : "Topic"}><ul>
          <li><Link to="?" aria-current={picked === null ? "true" : undefined}>Everything</Link></li>
          {names.map(([id, name]) => <li key={id}><Link to={`?${new URLSearchParams({ show: id })}`} aria-current={picked === id ? "true" : undefined}>{name}</Link></li>)}
        </ul></nav></div>
      )}
      {body.page === "message-guide" ? <MessageGuide facts={shown} searching={search !== ""} />
        : body.page === "product-tour" ? <ProductTour facts={shown} />
        : body.page === "buyer-questions" ? <ul className="fact-list fact-cards wide">{shown.map((fact) => <Question key={fact.id} fact={fact} />)}</ul>
        : <ul className="fact-list fact-cards wide">{cardsOf(shown).map((card) => <Competitor key={card.about} card={card} />)}</ul>}
    </>
  );
}

/** Facts about the same thing, together. */
function cardsOf(facts: readonly Told[]): Card[] {
  const cards = new Map<string, Told[]>();
  for (const fact of facts) { const about = subjectOf({ key: fact.key, valueJson: fact.value }); cards.set(about, [...(cards.get(about) ?? []), fact]); }
  return [...cards].map(([about, some]) => ({ about, facts: some }));
}

/** Who keeps it right, when it was last confirmed, and the way to its sources. */
function About({ fact }: { fact: Told }) {
  return <p className="muted">{fact.questioned && <Tag tone="warn">Being questioned</Tag>} {fact.owner && `Kept by ${fact.owner}. `}{fact.confirmedAt && `Confirmed ${day(fact.confirmedAt.slice(0, 10))}. `}<Link to={factLink(fact.key)} aria-label={`See the fact: ${nameOf(fact.key)}`}>See the fact</Link></p>;
}

function MessageGuide({ facts, searching }: { facts: Told[]; searching: boolean }) {
  const place = (fact: Told) => (typeof fact.value?.order === "number" ? fact.value.order : 100);
  const rule = (kind: string) => facts.filter((fact) => fact.type === "message_rule" && has(fact, kind));
  const parts: { name: string; id: string; facts: Told[]; none: string; ordered?: true }[] = [
    { id: "who", name: "Who we are", facts: facts.filter((fact) => fact.type === "company" || fact.type === "positioning"), none: "Add a fact about your company, or why people choose you." },
    { id: "story", name: "Our story, in order", facts: rule("story").toSorted((a, b) => place(a) - place(b)), none: "Add the parts of your story, one rule each.", ordered: true },
    { id: "use", name: "Words to use", facts: [...rule("use"), ...facts.filter((fact) => fact.type === "tone")], none: "Add the words you want everyone to use." },
    { id: "avoid", name: "Words to avoid", facts: rule("avoid"), none: "Add the words you don't use, and what to say instead." },
    { id: "proof", name: "Proof you may use", facts: facts.filter((fact) => fact.type === "proof"), none: "Nothing is approved as proof yet, so don't quote results." },
    { id: "undecided", name: "Undecided", facts: rule("undecided"), none: "Nothing is open." },
  ];
  const shown = searching ? parts.filter((part) => part.facts.length > 0) : parts;
  return (
    <>
      {shown.length > 1 && <nav className="jumps" aria-label="On this page">{shown.map(({ id, name }) => <a key={id} href={`#${id}`}>{name}</a>)}</nav>}
      <div className="guide">{shown.map(({ id, name, facts: some, none, ordered }) => {
        const List = ordered ? "ol" : "ul";
        return (
          <Section key={id} id={id} title={name} note={id === "undecided" ? "Don't say any of this to a buyer yet. Drafts leave it out." : undefined}>
            {some.length === 0 ? <p className="muted">{none}</p> : <List className={ordered ? "steps" : "fact-list"}>{some.map((fact) => <Message key={fact.id} fact={fact} plain={ordered} />)}</List>}
          </Section>
        );
      })}</div>
    </>
  );
}
function Message({ fact, plain }: { fact: Told; plain?: boolean }) {
  const instead = textOf(fact.value, "instead");
  return (
    <li className={plain ? undefined : "fact"}>
      {fact.audience === "internal" && <Internal />}
      <p className="says">{fact.statement}</p>
      {instead && <p>Say this instead: {instead}</p>}
      {fact.sayLine && <SayLine line={fact.sayLine} about={nameOf(fact.key)} />}
      <About fact={fact} />
    </li>
  );
}

function ProductTour({ facts }: { facts: Told[] }) {
  return (
    <>
      <details className="more"><summary>What the states mean</summary><dl className="details">{FEATURE_STATES.map((state) => <div key={state}><dt>{STATE_NAMES[state]}</dt><dd>{MEANS[state]}</dd></div>)}</dl></details>
      <ul className="fact-list fact-cards">{cardsOf(facts).map(({ about, facts: some }) => <Feature key={about} facts={some} />)}</ul>
    </>
  );
}
const MEANS: Record<FeatureState, string> = {
  live: "Customers use it today. Only the person who keeps it right can say so.", coming: "Being built. Don't promise a day.", planned: "Wanted, and not started.",
  not_sure: "Ask before you say anything about it.", not_offered: "We don't have it, and there is no plan for it.",
};
function Feature({ facts }: { facts: Told[] }) {
  const first = facts[0]!, state = first.state ?? "not_sure";
  return (
    <li className="fact">
      <div className="fact-head"><h2 className="fact-name">{words(title(first))}</h2><div className="tags"><Tag tone={TONES[state]}>{STATE_NAMES[state]}</Tag></div></div>
      {first.disagrees && <p>Your facts don't agree about this one, so the most cautious state shows. An owner or editor can settle it in the Brain.</p>}
      {facts.map((fact) => {
        const demo = textOf(fact.value, "demo"), expected = textOf(fact.value, "expected");
        return (
          <div key={fact.id} className="playbook-part">
            {fact.audience === "internal" && <Internal />}
            <p className="says">{fact.statement}</p>
            {fact.sayLine && <SayLine line={fact.sayLine} about={nameOf(fact.key)} />}
            {expected && <p className="muted">Expected by {day(expected)}. That is for your team, not a promise.</p>}
            {demo && <Team><p className="says"><strong>How to show it:</strong> {demo}</p></Team>}
            <About fact={fact} />
          </div>
        );
      })}
    </li>
  );
}

const Team = ({ children }: { children: ReactNode }) => <div className="team-notes"><Internal />{children}</div>;

function Question({ fact }: { fact: Told }) {
  const open = textOf(fact.value, "open");
  return (
    <li className="fact">
      <h2 className="fact-name">{title(fact)}</h2>
      {fact.audience === "internal" ? <p>Don't answer this one from here: the whole fact is for your team.</p> : fact.sayLine ? <SayLine line={fact.sayLine} about={title(fact)} /> : <p>There is no line to say yet. Ask {fact.owner ?? "an owner or editor"} before you answer.</p>}
      {(fact.statement !== fact.sayLine || open || fact.audience === "internal") && <Team>
        {fact.statement !== fact.sayLine && <p className="says">{fact.statement}</p>}
        {fact.audience === "internal" && fact.sayLine && <p>{fact.sayLine}</p>}
        {open && <p className="says"><strong>Still open:</strong> {open}</p>}
      </Team>}
      <About fact={fact} />
    </li>
  );
}

function Competitor({ card: { facts } }: { card: Card }) {
  const [all, setAll] = useState(false);
  const lists = CARD_LISTS.map((name) => ({ name, items: facts.flatMap((fact) => listOf(fact, name)) }));
  const filled = lists.filter(({ items }) => items.length > 0), missing = lists.length - filled.length;
  return (
    <li className="fact">
      <h2 className="fact-name">{title(facts[0]!)}</h2>
      {facts.map((fact) => <div key={fact.id} className="playbook-part">{fact.audience === "internal" && <Internal />}<p className="says">{fact.statement}</p>{fact.sayLine && <SayLine line={fact.sayLine} about={nameOf(fact.key)} />}<About fact={fact} /></div>)}
      {filled.length > 0 && <Team><div className="card-lists">{filled.map(({ name, items }) => <div key={name}><h3>{LABELS[name]}</h3><ul className="plain-list">{items.map((item, i) => <li key={i}>{item}</li>)}</ul></div>)}</div></Team>}
      {missing > 0 && <><Button kind="quiet" expanded={all} label={`What is missing: ${title(facts[0]!)}`} onClick={() => setAll(!all)}>What is missing</Button>{all && <p>Nobody has written down: {new Intl.ListFormat("en-US").format(lists.filter(({ items }) => items.length === 0).map(({ name }) => LABELS[name]!.toLowerCase()))}.</p>}</>}
    </li>
  );
}
