// One company: what is coming up, its deals, what it said, and what happened.
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, number, plural, when } from "../../web/format.ts";
import { Icon, type IconName } from "../../web/icons.tsx";
import { call } from "../../web/api.ts";
import { Button, ErrorNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { lastContactOf, Renewal } from "./customers.tsx";
import { Initial } from "./initial.tsx";
import { Involved } from "./involved.tsx";
import { CompanyNews } from "./news.tsx";
import type { Body } from "./output.ts";
import { Tickets } from "./tickets.tsx";
import { CalendarNote } from "./Screen.tsx";
import { dayOfMeeting, longDay, nearDay } from "./words.ts";

type View = Returns<"account">;
const FIRST_QUOTES = 3;
const FIRST_DAYS = 8;
const HAPPENED: Record<View["timeline"][number]["kind"], IconName> = { deal: "deal", call: "calls", meeting: "calendar", lead: "lead" };
const FIT = { yes: ["good", "Yes"], no: ["bad", "No"], unknown: ["plain", "Unknown"] } as const;

export function Account({ id, calendar }: { id: string; calendar: Body["calendar"] }) {
  const account = useLoad("account", { params: { id } });
  return (
    <div className="account">
      <p><Link className="back" to="/m/accounts"><Icon name="back" size={16} />All accounts</Link></p>
      <Load from={account} name="this company" rows={8}>{(data) => <Page view={data} calendar={calendar} reload={account.reload} />}</Load>
    </div>
  );
}

function Page({ view, calendar, reload }: { view: View; calendar: Body["calendar"]; reload: () => Promise<void> }) {
  const { workspace, person, modules } = useSignedIn();
  const { hash } = useLocation();
  const wanted = decodeURIComponent(hash.slice(1));
  // A link from a brief or an answer points at one deal, quote or entry.
  useEffect(() => {
    const target = wanted && document.getElementById(wanted);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }, [wanted]);
  const briefed = person.role !== "reader";
  const [next] = view.meetings;
  const toBrief = (startsAt: string) => `/m/accounts?day=${dayOfMeeting(startsAt, workspace.timeZone)}`;
  const brain = modules.some((module) => module.name === "brain" && module.enabled);
  const at = (one: string) => ({ id: one, tabIndex: -1, className: one === wanted ? "marked" : undefined });
  const open = view.deals.filter((deal) => deal.isOpen);
  const facts = ([["Website", view.domain], ["Segment", view.segment], ["Staff", view.employees]] as const).filter(([, value]) => value);
  return (
    <>
      <div {...at("company")} className={wanted === "company" ? "masthead marked" : "masthead"}>
        <Initial of={view.name} large />
        <div className="masthead-text">
          <h2>{view.name}</h2>
          {view.domain && <p className="muted">{view.domain}</p>}
        </div>
        {next && briefed && <div className="actions"><Link className="button main" to={toBrief(next.startsAt)}>Open the brief for {nearDay(dayOfMeeting(next.startsAt, workspace.timeZone), workspace.timeZone)}</Link></div>}
      </div>
      {view.meetings.length === 0 && <CalendarNote state={calendar} />}
      <div className="columns">
        <div>
          {view.meetings.length > 0 && (
            <Section title="Coming up">
              <ul className="rows">{view.meetings.map((meeting) => <li key={meeting.id} {...at(`meeting-${meeting.id}`)}><span className="tile small"><Icon name="calendar" size={16} /></span><div className="row-main"><span className="row-title">{when(meeting.startsAt, workspace.timeZone)}</span><span className="muted">{meeting.title ?? "A meeting"}</span></div></li>)}</ul>
            </Section>
          )}
          <Section title="Deals" note={open.length > 0 ? undefined : "None is open."}>
            {view.deals.length === 0 ? <p className="muted">Your CRM has no deals with this company.</p> : (
              <ul className="rows">
                {view.deals.map((deal) => (
                  <li key={deal.id} {...at(`deal-${deal.id}`)}>
                    <div className="row-main"><span className="row-title">{deal.name}</span>{deal.day && <span className="muted">{deal.isOpen ? "Planned to close" : "Closed"} {day(deal.day)}</span>}</div>
                    <div className="row-aside"><Tag tone={deal.isOpen ? "strong" : "plain"}>{deal.stage}</Tag>{deal.value ? <strong className="amount">{deal.value}</strong> : "No value"}</div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Tickets view={view} at={at} />
          <Involved view={view.involved} at={at} canSet={briefed} reload={reload} />
          {view.plans.length > 0 && (
            <Section title="Competitors in an open deal" note="Named by the customer on a call, or in a text in your CRM.">
              <ul className="rows">{view.plans.map((one) => (
                <li key={`${one.dealId} ${one.key}`}>
                  <div className="row-main"><span className="row-title">{one.name}</span><span className="muted">{one.deal}, last on {day(one.on)}</span></div>
                  <div className="row-aside"><Link to={`/m/accounts?${new URLSearchParams({ company: view.id, plan: one.dealId })}`} aria-label={`Open the plan against ${one.name} for ${one.deal}`}>Open the plan</Link></div>
                </li>
              ))}</ul>
            </Section>
          )}
          <CompanyNews view={view.news} canEdit={briefed} reload={reload} />
          {view.promises.length > 0 && (
            <Section title="Promises from calls" note={`Picked out of what was said, by either side. We can't tell whether one was kept.${briefed ? " Tick it off when it was." : ""}`}>
              <ul className="said-list">{view.promises.map((one) => <li key={one.id} {...at(`quote-${one.id}`)}><PromiseLine one={one} canTick={briefed} onChanged={reload} /></li>)}</ul>
            </Section>
          )}
          <Section title="What they said">
            <Quotes items={view.quotes} at={at} all={view.quotes.slice(FIRST_QUOTES).some((quote) => `quote-${quote.id}` === wanted)} />
            {view.quotes.length === 0 && <p className="muted">{view.quotesHidden ? "There are quotes, but your role sees only the ones marked safe to use. An owner can let readers see calls, in Settings." : "Nothing yet. Quotes come from calls whose recording was agreed to."}</p>}
          </Section>
          <Section title="What happened" note="Deal changes, calls, meetings and leads, newest first.">
            <Timeline view={view} at={at} wanted={wanted} />
          </Section>
        </div>
        <div>
          {view.customer && (
            <div {...at("customer")}>
              <Section title="As a customer" note={view.customer.use ? undefined : "No tool says who of them uses your product."}>
                <dl className="key-facts">
                  {view.customer.since && <div><dt>Since</dt><dd>{day(view.customer.since)}</dd></div>}
                  <div><dt>Bought</dt><dd>{view.customer.bought.length > 0 ? view.customer.bought.join("; ") : "Not in your tools"}</dd></div>
                  <div><dt>Renewal</dt><dd><Renewal one={view.customer} /></dd></div>
                  <div><dt>Last contact</dt><dd>{lastContactOf(view.customer)}</dd></div>
                  {view.customer.use && <div><dt>Use</dt><dd>{view.customer.use}</dd></div>}
                  {view.customer.urgentTickets > 0 && <div><dt>Urgent tickets</dt><dd>{number(view.customer.urgentTickets)} open{view.customer.urgentSince && `, the oldest since ${day(view.customer.urgentSince)}`}</dd></div>}
                  {view.customer.late && <div><dt>Payment</dt><dd>Late</dd></div>}
                </dl>
                {view.customer.brief && briefed && <p><Link to={`/m/accounts?${new URLSearchParams({ renewal: view.id })}`}>Open the renewal brief</Link></p>}
              </Section>
            </div>
          )}
          <Section title="Details">
            {facts.length > 0 ? <dl className="key-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl> : <p className="muted">Your CRM has no more details.</p>}
            <div {...at("people")}>
              {view.people.names === null || view.people.names.length === 0 ? <p>{plural(view.people.count, "contact")} in your CRM.</p> : (
                <details className="more" open={wanted === "people" || undefined}>
                  <summary>{plural(view.people.count, "contact")} in your CRM</summary>
                  <ul className="contacts">{view.people.names.map((name) => <li key={name}>{name}</li>)}</ul>
                  {view.people.count > view.people.names.length && <p className="muted">The first {number(view.people.names.length)} are shown. The rest are in your CRM.</p>}
                </details>
              )}
            </div>
          </Section>
          <Section title="Your ideal customer" note="Checked against your approved facts, one by one. It's no score.">
            {view.fit.length === 0 ? <p className="muted">No fact says who your ideal customer is yet. {brain && <Link to="/m/brain">Add one in Brain</Link>}</p> : (
              <ul className="fit">
                {view.fit.map((one) => (
                  <li key={one.key}>
                    <Tag tone={FIT[one.answer][0]}>{FIT[one.answer][1]}</Tag>
                    <p>{brain ? <Link to={`/m/brain?${new URLSearchParams({ fact: one.key })}`}>{one.statement}</Link> : one.statement}</p>
                    <p className="muted">{one.why}</p>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}

const toCall = (id: string) => `/m/voices?${new URLSearchParams({ open: id })}`;

function PromiseLine({ one, canTick, onChanged }: { one: View["promises"][number]; canTick: boolean; onChanged: () => Promise<void> }) {
  const { say } = useSignedIn();
  const canOpen = useCanOpen();
  const { busy, failure, run } = useAction();
  const mark = (done: boolean) => void run(async () => { await call("markPromise", { params: { id: one.id }, body: { done } }); await onChanged(); say(done ? "Ticked off. Only this page changed." : "It counts as open again."); });
  return (
    <>
      <blockquote><q>{one.text}</q></blockquote>
      <p className="muted">{one.done && <><Tag tone="good">Done</Tag> </>}{one.callId && canOpen("voices") ? <Link to={toCall(one.callId)}>{one.callTitle ?? "The call"}</Link> : one.callTitle}{one.saidOn && `${one.callTitle ? ", " : ""}${day(one.saidOn)}`}</p>
      {canTick && <div><Button kind="quiet" busy={busy} busyLabel="Saving…" label={`${one.done ? "Undo" : "Mark as done"}: ${one.text}`} onClick={() => mark(!one.done)}>{one.done ? "Undo" : "Mark as done"}</Button></div>}
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

type At = (id: string) => { id: string; tabIndex: number; className: string | undefined };

function Quotes({ items, at, all }: { items: View["quotes"]; at: At; all: boolean }) {
  const [open, setOpen] = useState(all);
  const more = items.length - FIRST_QUOTES;
  return (
    <>
      <ul className="said-list">
        {(open ? items : items.slice(0, FIRST_QUOTES)).map((quote) => (
          <li key={quote.id} {...at(`quote-${quote.id}`)}>
            <blockquote><q>{quote.text}</q></blockquote>
            <p className="muted">{[quote.callTitle, quote.saidOn && day(quote.saidOn), quote.topic && quote.topic !== "promise" && `about: ${quote.topic}`].filter(Boolean).join(", ")}</p>
          </li>
        ))}
      </ul>
      {more > 0 && !all && <div><Button kind="quiet" expanded={open} onClick={() => setOpen(!open)}>{open ? "Show fewer" : `Show ${more} more`}</Button></div>}
    </>
  );
}

function Timeline({ view: { timeline, older }, at, wanted }: { view: View; at: At; wanted: string }) {
  const canOpen = useCanOpen();
  const days = [...new Set(timeline.map((entry) => entry.day))];
  const linked = timeline.findIndex((entry) => `entry-${entry.id}` === wanted);
  const [open, setOpen] = useState(linked >= 0 && days.indexOf(timeline[linked]!.day) >= FIRST_DAYS);
  if (timeline.length === 0) return <p className="muted">Nothing yet.</p>;
  const more = days.length - FIRST_DAYS;
  return (
    <>
      <ol className="timeline">
        {(open ? days : days.slice(0, FIRST_DAYS)).map((one): ReactNode => (
          <li key={one}>
            <h3>{longDay(one)}</h3>
            <ul>{timeline.filter((entry) => entry.day === one).map((entry) => <li key={entry.id} {...at(`entry-${entry.id}`)}><span className="tile small"><Icon name={HAPPENED[entry.kind]} size={15} /></span><p>{entry.kind === "call" && canOpen("voices") ? <Link to={toCall(entry.id)}>{entry.title}</Link> : entry.title}{entry.detail && <span className="muted"> {entry.detail}</span>}</p></li>)}</ul>
          </li>
        ))}
      </ol>
      {more > 0 && <div><Button kind="quiet" expanded={open} onClick={() => setOpen(!open)}>{open ? "Show fewer days" : `Show ${plural(more, "more day", "more days")}`}</Button></div>}
      {older && open && <p className="muted">Older entries are in your CRM.</p>}
    </>
  );
}
