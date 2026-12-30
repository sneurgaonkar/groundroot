import { Link } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { day, dayOf, days, number, plural, when, words } from "../../web/format.ts";
import { Empty, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { NumberCard } from "../numbers/charts.tsx";
import type { Body } from "./output.ts";

const STORED = { companies: "Companies", leads: "Leads", deals: "Deals", calls: "Calls", meetings: "Meetings", campaigns: "Campaigns" };
const RUN = { running: ["plain", "Running"], ok: ["good", "Finished"], partial: ["warn", "Finished in part"], failed: ["bad", "Failed"] } as const;
const SOURCE = { connected: ["good", "Connected"], needs_attention: ["warn", "Needs attention"], disconnected: ["plain", "Disconnected"] } as const;

export default function Screen({ body }: ScreenProps<Body>) {
  const { workspace, isOwner } = useSignedIn();
  const canOpen = useCanOpen();
  const { timeZone } = workspace;
  if (body.sources.length === 0 && body.stored.length === 0 && body.changes.length === 0 && body.openDecisions.total === 0 && body.waiting.draftFacts === 0) {
    return (
      <>
      <Empty title="Nothing here yet" action={isOwner && <div className="actions"><Link className="button main" to="/settings#sample">Load the sample company</Link><Link className="button plain" to="/m/connections">Connect your tools</Link></div>}>
        This page shows what changed, what needs an answer and what's running, once there is something to show.{" "}
        {isOwner ? "A made-up company is the quickest way to look around." : "Ask an owner to load the sample company or to connect a tool."}
      </Empty>
      <FirstSteps done={body.firstSteps} />
      </>
    );
  }
  return (
    <>
      <Waiting body={body} />
      {body.numbers.cards.length > 0 && (
        <Section title="Last week's numbers" note={<>{days(body.numbers.period)}.{canOpen("numbers") && <> <Link to="/m/numbers">See all numbers</Link></>}</>}>
          <ul className="cards">
            {body.numbers.cards.map((card) => <li key={card.definition.id}><NumberCard card={card} to={canOpen("numbers") ? `/m/numbers?metric=${card.definition.id}` : null} /></li>)}
          </ul>
        </Section>
      )}
      <FirstSteps done={body.firstSteps} />
      <Section title="Needs an answer" note={body.openDecisions.total > body.openDecisions.newest.length && `The newest ${body.openDecisions.newest.length} of ${number(body.openDecisions.total)}.`}>
        <Rows
          empty="No open questions."
          items={body.openDecisions.newest.map((item) => ({ id: item.id, title: item.question, aside: `Asked ${dayOf(item.askedAt, timeZone)}` }))}
        />
      </Section>
      <Section title="What changed">
        <Rows
          empty="No changes noted yet."
          items={body.changes.map((item) => ({ id: item.id, title: item.title, detail: [...new Set([item.kind, item.channel])].filter((part) => part !== null).map(words).join(", "), aside: day(item.happenedOn) }))}
        />
      </Section>
      <Section title="What's running">
        <Rows
          empty="Nothing has run yet."
          items={body.runs.map((item) => ({ id: item.id, title: words(item.module), detail: item.errorPlain, aside: <><Tag tone={RUN[item.status][0]}>{RUN[item.status][1]}</Tag>{when(item.started, timeZone)}</> }))}
        />
      </Section>
      <Section title="Where data comes from">
        <Rows
          empty="No tool is connected yet."
          items={body.sources.map((item) => ({
            id: item.id,
            title: item.label,
            detail: item.route === "sample" ? "Made-up data" : item.route === "csv" ? "Uploaded file" : null,
            aside: <><Tag tone={SOURCE[item.status][0]}>{SOURCE[item.status][1]}</Tag>{item.lastOkAt ? `Last updated ${when(item.lastOkAt, timeZone)}` : "Not loaded yet"}</>,
          }))}
        />
        {body.stored.length > 0 && (
          <dl className="figures" aria-label="What is stored">
            {body.stored.map((item) => <div key={item.kind}><dt>{STORED[item.kind]}</dt><dd>{number(item.rows)}</dd></div>)}
          </dl>
        )}
      </Section>
    </>
  );
}

/** Modules come and go, so nothing here links to one that isn't there. */
function useCanOpen() {
  const { modules, person } = useSignedIn();
  return (name: string) => modules.some((module) => module.name === name && module.enabled && module.roles.includes(person.role));
}

function Waiting({ body: { waiting, openDecisions } }: { body: Body }) {
  const canOpen = useCanOpen();
  const { draftFacts, connections, problems } = waiting;
  const items: { id: string; text: string; to: string | null }[] = [
    ...(problems ? [{ id: "problems", text: `${plural(problems, "problem")} to look at`, to: "/health" }] : []),
    ...connections.map(({ id, label }) => ({ id, text: `${label} needs to be connected again`, to: canOpen("connections") ? "/m/connections" : null })),
    ...(openDecisions.total > 0 ? [{ id: "decisions", text: plural(openDecisions.total, "open question"), to: canOpen("brain") ? "/m/brain" : null }] : []),
    ...(draftFacts > 0 ? [{ id: "facts", text: `${plural(draftFacts, "draft fact")} to check`, to: canOpen("brain") ? "/m/brain" : null }] : []),
  ];
  return (
    <Section title="Waiting for you">
      <Rows empty="Nothing is waiting." items={items.map(({ id, text, to }) => ({ id, title: to ? <Link to={to}>{text}</Link> : text }))} />
    </Section>
  );
}

function FirstSteps({ done }: { done: Body["firstSteps"] }) {
  const canOpen = useCanOpen();
  if (!done) return null;
  const steps = [
    ...(canOpen("connections") ? [{ id: "crm", done: done.crm, title: "Connect your CRM", detail: "Most numbers come from it. We only read.", to: "/m/connections" }] : []),
    ...(canOpen("brain") ? [{ id: "definitions", done: done.definitions, title: "Agree on what a lead is", detail: "Approve one definition, and the numbers follow it.", to: "/m/brain" }] : []),
    { id: "people", done: done.people, title: "Invite someone", detail: "A reader can look around, and change nothing.", to: "/people" },
  ];
  if (steps.every((step) => step.done)) return null;
  return (
    <Section title="First steps" note={`${steps.filter((step) => step.done).length} of ${steps.length} done.`}>
      <Rows empty="" items={steps.map((step) => ({ id: step.id, title: step.done ? step.title : <Link to={step.to}>{step.title}</Link>, detail: step.detail, aside: step.done ? <Tag tone="good">Done</Tag> : <Tag>To do</Tag> }))} />
    </Section>
  );
}
