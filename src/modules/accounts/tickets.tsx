// The open support tickets of one company: how many, how old and about what.
// What the customer wrote isn't here, because Groundroot doesn't read it.
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, dayOf, number, plural } from "../../web/format.ts";
import { Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";

type View = Returns<"account">;
const since = (days: number): string => (days === 0 ? "today" : days === 1 ? "yesterday" : `${number(days)} days ago`);

export function Tickets({ view: { tickets, domain }, at }: { view: View; at: (one: string) => { id: string; tabIndex: number; className: string | undefined } }) {
  const { person, workspace } = useSignedIn();
  const { state, asOf, open, urgent, waiting, oldest, topics, listed } = tickets;
  const connect = person.role === "owner" && <Link to="/m/connections">Open Connections</Link>;
  const named = topics.filter((one) => one.topic !== null);
  return (
    <div {...at("tickets")}>
      <Section title="Support tickets" note={state === "none" || state === "waiting" ? undefined : "How many, how old and about what. What was written in them isn't read."}>
        {state === "none" ? <p className="muted">No support tool is connected, so we can't tell. {connect}</p>
          : state === "waiting" ? <p className="muted">Your support tool is connected, and its tickets haven't come in yet.</p>
          : open === 0 ? <p className="muted">No open ticket that we know of.{domain ? "" : " Tickets are matched by the company's website, and your CRM has none for this one."}</p> : (
            <>
              <p><strong>{plural(open, "open ticket")}</strong>{urgent > 0 && <>, {number(urgent)} urgent</>}{waiting > 0 && <>, {number(waiting)} waiting for the customer</>}. {oldest && <>The oldest was opened {since(oldest.days)}, on {day(oldest.day)}.</>}</p>
              {named.length > 0 && <p className="muted">About: {named.map(({ topic, count }) => `${topic} (${number(count)})`).join(", ")}</p>}
              <ul className="rows">
                {listed.map((one) => (
                  <li key={one.id}>
                    <div className="row-main"><span className="row-title">{one.topic ?? "No topic"}</span><span className="muted">Opened {day(one.day)}, {since(one.days)}</span></div>
                    <div className="row-aside">{one.isUrgent && <Tag tone="bad">Urgent</Tag>}<Tag tone="plain">{one.isWaiting ? "Waiting for the customer" : "Open"}</Tag></div>
                  </li>
                ))}
              </ul>
              {open > listed.length && <p className="muted">The first {number(listed.length)} are shown: urgent ones, then the oldest. The rest are in your support tool.</p>}
            </>
          )}
        {state === "late" && <p className="muted">{asOf ? `These are from ${dayOf(asOf, workspace.timeZone)}. Your support tool hasn't been read since.` : "Your support tool can't be read right now."} {connect}</p>}
        {state === "old_file" && asOf && <p className="muted">These are from a file of {dayOf(asOf, workspace.timeZone)}. Upload a newer one to see how things stand now. {connect}</p>}
      </Section>
    </div>
  );
}
