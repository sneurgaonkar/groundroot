import { useState } from "react";
import { Link } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { day, days, plural, when, words } from "../../web/format.ts";
import { Button, Empty, type Row, Rows, Section, Tag } from "../../web/parts.tsx";
import type { IconName } from "../../web/icons.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { countInWords, FOLLOWUPS } from "../follow-ups/count.tsx";
import { NumberCard, WeekColumns } from "../numbers/charts.tsx";
import { Opening } from "../numbers/standouts.tsx";
import type { Body } from "./output.ts";

const RUN = { running: ["plain", "Running"], ok: ["good", "Finished"], partial: ["warn", "Finished in part"], failed: ["bad", "Failed"] } as const;
const FIRST_CHANGES = 5;

export default function Screen({ body }: ScreenProps<Body>) {
  const { workspace, isOwner } = useSignedIn();
  const canOpen = useCanOpen();
  const { numbers, standouts, runs, changes } = body;
  if (body.empty) {
    return (
      <>
      <Empty icon="home" title="Nothing here yet" action={isOwner && <div className="actions"><Link className="button main" to="/settings#sample">Load the sample company</Link><Link className="button plain" to="/m/connections">Connect your tools</Link></div>}>
        This page shows what stands out in your numbers, what waits for you and what changed, once there is something to show.{" "}
        {isOwner ? "A made-up company is the quickest way to look around." : "Ask an owner to load the sample company or to connect a tool."}
      </Empty>
      <FirstSteps done={body.firstSteps} />
      </>
    );
  }
  const numberLink = (metric: string) => (canOpen("numbers") ? `/m/numbers?metric=${metric}` : null);
  const first = numbers.cards.find((card) => card.definition.id === standouts.found[0]?.id);
  return (
    <>
      <Opening of={standouts} days={days(numbers.period)} to={numberLink} picture={first && <WeekColumns card={first} table={false} />} more={canOpen("weekly-review") && <p><Link to="/m/weekly-review">Read what may be behind it in the weekly review</Link></p>} />
      {numbers.cards.length > 0 && (
        <Section open title="Last week's numbers" note={days(numbers.period)} aside={canOpen("numbers") && <Link to="/m/numbers">See all numbers</Link>}>
          <ul className="cards">
            {numbers.cards.map((card) => <li key={card.definition.id}><NumberCard card={card} to={numberLink(card.definition.id)} /></li>)}
          </ul>
        </Section>
      )}
      <div className="columns">
        <div>
          {canOpen("follow-ups") ? <WaitingToo waiting={body.waiting} /> : <Waiting waiting={body.waiting} followups={null} />}
        </div>
        <div>
          {changes.length > 0 && <Changes changes={changes} />}
          <FirstSteps done={body.firstSteps} />
          {runs.length > 0 && (
            <Section title="What's running" note="Work that is still going, or didn't finish.">
              <Rows
                empty=""
                items={runs.map((item) => ({ id: item.id, title: words(item.module), detail: item.errorPlain, aside: <><Tag tone={RUN[item.status][0]}>{RUN[item.status][1]}</Tag>{when(item.started, workspace.timeZone)}</> }))}
              />
            </Section>
          )}
        </div>
      </div>
    </>
  );
}

/** Whose follow-ups these are depends on the person, and not only on their role like the rest of the page. */
function WaitingToo({ waiting }: Pick<Body, "waiting">) {
  const { data, failure } = useLoad("followupCount");
  return <Waiting waiting={waiting} followups={failure ? "We couldn't count your follow-ups just now" : data && countInWords(data)} />;
}

function Waiting({ waiting: { draftFacts, suggestions, review, meetings, questions, connections, signals, campaigns, problems }, followups }: Pick<Body, "waiting"> & { followups: string | null }) {
  const canOpen = useCanOpen();
  const brain = canOpen("brain") ? "/m/brain" : null;
  const items: { id: string; icon: IconName; text: string; detail?: string | null; to: string | null }[] = [
    ...(problems ? [{ id: "problems", icon: "/health" as const, text: `${plural(problems, "problem")} to look at`, to: "/health" }] : []),
    ...(review && canOpen("weekly-review") ? [{ id: "review", icon: "weekly-review" as const, text: `The weekly review of ${days(review)} is ready to check`, detail: "Others see it once you approve it.", to: `/m/weekly-review?review=${review.id}` }] : []),
    ...(meetings && canOpen("accounts") ? [{ id: "meetings", icon: "calendar" as const, text: `${plural(meetings.meetings, "meeting")} to prepare for tomorrow`, detail: "Each gets a half-page brief at 6 PM.", to: `/m/accounts?day=${meetings.day}` }] : []),
    ...(followups ? [{ id: "followups", icon: "follow-ups" as const, text: followups, detail: "Emails and new leads without an answer, meetings with nothing after them, and quiet deals.", to: FOLLOWUPS }] : []),
    ...connections.map(({ id, label }) => ({ id, icon: "connections" as const, text: `${label} needs to be connected again`, to: canOpen("connections") ? "/m/connections" : null })),
    ...(questions.total > 0 ? [{ id: "questions", icon: "chat" as const, text: `${plural(questions.total, "question")} to answer`, detail: questions.newest, to: brain }] : []),
    ...(draftFacts > 0 ? [{ id: "facts", icon: "brain" as const, text: `${plural(draftFacts, "draft fact")} to check`, detail: "Numbers and answers follow a fact only after someone approves it.", to: brain }] : []),
    ...(suggestions > 0 ? [{ id: "suggestions", icon: "brain" as const, text: `${plural(suggestions, "suggested change")} to the Brain`, detail: "From new calls and updates. Nothing changes until you approve it.", to: brain && `${brain}/keep-current` }] : []),
    ...(campaigns > 0 && canOpen("campaigns") ? [{ id: "campaigns", icon: "campaigns" as const, text: `${plural(campaigns, "planned campaign")} to get ready`, detail: "The first day is within a week or already past.", to: "/m/campaigns" }] : []),
    ...(signals > 0 && canOpen("signals") ? [{ id: "signals", icon: "signals" as const, text: `${plural(signals, "change")} on pages you watch`, to: "/m/signals" }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <Section title="Waiting for you">
      <div className="counted">
      <Rows empty="" items={items.map(({ id, icon, text, detail, to }) => ({ id, icon: /^\d/.test(text) ? undefined : icon, title: to ? <Link to={to}><Counted text={text} /></Link> : <Counted text={text} />, detail }))} />
      </div>
    </Section>
  );
}

/** How many there are stands in front, so that the eye can run down the numbers. */
function Counted({ text }: { text: string }) {
  const [, count, rest] = /^([\d,]+)( .+)$/.exec(text) ?? [];
  return count === undefined ? text : <><span className="count">{count}</span>{rest}</>;
}

function Changes({ changes }: Pick<Body, "changes">) {
  const [all, setAll] = useState(false);
  const items = changes.map((item): Row => ({ id: item.id, title: item.title, detail: [...new Set([item.kind, item.channel])].filter((part) => part !== null).map(words).join(", "), aside: day(item.happenedOn) }));
  const more = items.length - FIRST_CHANGES;
  return (
    <Section title="What changed" note="Campaigns, website, prices and data, newest first.">
      <div className="dated"><Rows empty="" items={all ? items : items.slice(0, FIRST_CHANGES)} /></div>
      {more > 0 && <div><Button kind="quiet" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button></div>}
    </Section>
  );
}

function FirstSteps({ done }: { done: Body["firstSteps"] }) {
  const canOpen = useCanOpen();
  if (!done) return null;
  const steps = [
    ...(canOpen("connections") ? [{ id: "crm", done: done.crm, title: "Connect your CRM", detail: "Most numbers come from it. We only read.", to: "/m/connections" }] : []),
    ...(canOpen("brain") ? [{ id: "definitions", done: done.definitions, title: "Agree on what a lead is", detail: "Approve one definition in Brain, the list of your company's facts. The numbers follow it.", to: "/m/brain" }] : []),
    { id: "people", done: done.people, title: "Invite someone", detail: "A reader can look around, and change nothing.", to: "/people" },
  ];
  if (steps.every((step) => step.done)) return null;
  return (
    <Section title="First steps" note={`${steps.filter((step) => step.done).length} of ${steps.length} done.`}>
      <Rows empty="" items={steps.map((step) => ({ id: step.id, title: step.done ? step.title : <Link to={step.to}>{step.title}</Link>, detail: step.detail, aside: step.done ? <Tag tone="good">Done</Tag> : <Tag>To do</Tag> }))} />
    </Section>
  );
}
