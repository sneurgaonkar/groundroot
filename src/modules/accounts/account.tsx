// One company: what is coming up, its deals, what it said, and what happened.
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, number, plural, when } from "../../web/format.ts";
import { Button, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import type { Body } from "./output.ts";
import { CalendarNote } from "./Screen.tsx";
import { dayOfMeeting, longDay, nearDay } from "./words.ts";

type View = Returns<"account">;
const FIRST_QUOTES = 3;
const FIRST_DAYS = 8;
const FIT = { yes: ["good", "Yes"], no: ["bad", "No"], unknown: ["plain", "Unknown"] } as const;

export function Account({ id, calendar }: { id: string; calendar: Body["calendar"] }) {
  const account = useLoad("account", { params: { id } });
  return (
    <div className="account">
      <p className="back"><Link to="/m/accounts">All accounts</Link></p>
      <Load from={account} name="this company" rows={8}>{(data) => <Page view={data} calendar={calendar} />}</Load>
    </div>
  );
}

function Page({ view, calendar }: { view: View; calendar: Body["calendar"] }) {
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
  return (
    <>
      <div {...at("company")} className={wanted === "company" ? "account-head marked" : "account-head"}>
        <h2>{view.name}</h2>
        <p className="muted">{[view.domain, view.segment, view.employees && `${view.employees} staff`].filter(Boolean).join(" · ") || "Your CRM has no more details."}</p>
        {next && briefed && <div className="actions"><Link className="button main" to={toBrief(next.startsAt)}>Open the brief for {nearDay(dayOfMeeting(next.startsAt, workspace.timeZone), workspace.timeZone)}</Link></div>}
      </div>
      {view.meetings.length > 0 ? (
        <Section title="Coming up">
          <ul className="rows">{view.meetings.map((meeting) => <li key={meeting.id} {...at(`meeting-${meeting.id}`)}><div className="row-main"><span className="row-title">{when(meeting.startsAt, workspace.timeZone)}</span><span className="muted">{meeting.title ?? "A meeting"}</span></div></li>)}</ul>
        </Section>
      ) : <CalendarNote state={calendar} />}
      <Section title="Deals" note={open.length > 0 ? undefined : "None is open."}>
        {view.deals.length === 0 ? <p className="muted">Your CRM has no deals with this company.</p> : (
          <ul className="rows">
            {view.deals.map((deal) => (
              <li key={deal.id} {...at(`deal-${deal.id}`)}>
                <div className="row-main"><span className="row-title">{deal.name}</span>{deal.day && <span className="muted">{deal.isOpen ? "Planned to close" : "Closed"} {day(deal.day)}</span>}</div>
                <div className="row-aside"><Tag tone={deal.isOpen ? "strong" : "plain"}>{deal.stage}</Tag>{deal.value ?? "No value"}</div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {view.promises.length > 0 && (
        <Section title="Promises from calls" note="Picked out of what was said, by either side. We can't tell whether one was kept.">
          <Quotes items={view.promises} at={at} all />
        </Section>
      )}
      <Section title="What they said">
        <Quotes items={view.quotes} at={at} all={view.quotes.slice(FIRST_QUOTES).some((quote) => `quote-${quote.id}` === wanted)} />
        {view.quotes.length === 0 && <p className="muted">{view.quotesHidden ? "There are quotes, but your role sees only the ones marked safe to use. An owner can let readers see calls, in Settings." : "Nothing yet. Quotes come from calls whose recording was agreed to."}</p>}
      </Section>
      <Section title="Your ideal customer" note="Checked against your approved facts, one by one. It's no score.">
        {view.fit.length === 0 ? <p className="muted">No fact says who your ideal customer is yet. {brain && <Link to="/m/brain">Add one in Brain</Link>}</p> : (
          <ul className="rows">
            {view.fit.map((one) => (
              <li key={one.key}>
                <div className="row-main"><span>{brain ? <Link to={`/m/brain?${new URLSearchParams({ fact: one.key })}`}>{one.statement}</Link> : one.statement}</span><span className="muted">{one.why}</span></div>
                <div className="row-aside"><Tag tone={FIT[one.answer][0]}>{FIT[one.answer][1]}</Tag></div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="What happened" note="Deal changes, calls, meetings and leads, newest first.">
        <Timeline view={view} at={at} wanted={wanted} />
      </Section>
      <Section title="People">
        <div {...at("people")}>
          {view.people.names === null || view.people.names.length === 0 ? <p>{plural(view.people.count, "contact")} in your CRM.</p> : (
            <details open={wanted === "people" || undefined}>
              <summary>{plural(view.people.count, "contact")} in your CRM</summary>
              <ul className="names">{view.people.names.map((name) => <li key={name}>{name}</li>)}</ul>
              {view.people.count > view.people.names.length && <p className="muted">The first {number(view.people.names.length)} are shown. The rest are in your CRM.</p>}
            </details>
          )}
        </div>
      </Section>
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
  const days = [...new Set(timeline.map((entry) => entry.day))];
  const linked = timeline.findIndex((entry) => `entry-${entry.id}` === wanted);
  const [open, setOpen] = useState(linked >= 0 && days.indexOf(timeline[linked]!.day) >= FIRST_DAYS);
  if (timeline.length === 0) return <p className="muted">Nothing yet.</p>;
  const more = days.length - FIRST_DAYS;
  return (
    <>
      <ol className="days">
        {(open ? days : days.slice(0, FIRST_DAYS)).map((one): ReactNode => (
          <li key={one}>
            <h3>{longDay(one)}</h3>
            <ul>{timeline.filter((entry) => entry.day === one).map((entry) => <li key={entry.id} {...at(`entry-${entry.id}`)}>{entry.title}{entry.detail && <span className="muted"> {entry.detail}</span>}</li>)}</ul>
          </li>
        ))}
      </ol>
      {more > 0 && <div><Button kind="quiet" expanded={open} onClick={() => setOpen(!open)}>{open ? "Show fewer days" : `Show ${plural(more, "more day", "more days")}`}</Button></div>}
      {older && open && <p className="muted">Older entries are in your CRM.</p>}
    </>
  );
}
