// The customers under Accounts: two short lists with their reasons, then
// everyone with a renewal date or without one. And the half page before a
// renewal. Every reason leads to what it stands on.
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, number, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Empty, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Initial } from "./initial.tsx";

type View = Returns<"customers">;
type Brief = Returns<"renewalBrief">;
export type Customer = View["customers"][number];
type Line = Brief["wrong"][number];
type Listed = View["risk"]["customers"][number];
export const toCustomer = (id: string): string => `/m/accounts?${new URLSearchParams({ company: id })}`;
const toBrief = (id: string) => `/m/accounts?${new URLSearchParams({ renewal: id })}`;
const KINDS = { email: "An email", call: "A call", meeting: "A meeting" } as const;
export const lastContactOf = ({ lastContact }: Customer): string => (lastContact ? `${KINDS[lastContact.kind]}, ${day(lastContact.on)}` : "None that we see");

export function Ways({ on }: { on: "companies" | "customers" }) {
  return (
    <div className="periods"><nav aria-label="Accounts">
      <ul>
        <li><Link to="/m/accounts" aria-current={on === "companies" ? "true" : undefined}>All companies</Link></li>
        <li><Link to="/m/accounts?customers=all" aria-current={on === "customers" ? "true" : undefined}>Customers</Link></li>
      </ul>
    </nav></div>
  );
}

export function Renewal({ one: { renewal: { state, on, inDays } } }: { one: Customer }) {
  if (state === "missing") return <Tag tone="warn">Date missing</Tag>;
  if (state === "passed") return <><Tag tone="warn">Date has passed</Tag> <span className="muted">{day(on!)}</span></>;
  return <>{day(on!)} <span className="muted">{inDays === 0 ? "today" : inDays === 1 ? "tomorrow" : `in ${number(inDays!)} days`}</span></>;
}

export function Customers() {
  const [query] = useSearchParams();
  const asked = query.get("customers"), show = asked === "missing" || asked === "passed" ? asked : undefined, page = Math.max(1, Number.parseInt(query.get("page") ?? "1", 10) || 1);
  const loaded = useLoad("customers", { query: { ...(show && { show }), ...(page > 1 && { page }) } });
  return <><Ways on="customers" /><Load from={loaded} name="the customers" rows={8}>{(view) => <Shown view={view} show={show} />}</Load></>;
}

function Shown({ view, show }: { view: View; show: "missing" | "passed" | undefined }) {
  const { isOwner } = useSignedIn(), canOpen = useCanOpen();
  const connections = isOwner && canOpen("connections");
  if (view.total === 0) {
    return <Empty icon="crm" title="No customers yet" action={connections && <Link className="button main" to="/m/connections">Open Connections</Link>}>A company is a customer here once your CRM has a won deal or a contract with it, or your billing tool has a subscription.</Empty>;
  }
  return (
    <>
      <Missing view={view} connections={connections} />
      <ContactNote contact={view.contact} connections={connections} />
      {!show && view.page === 1 && (
        <>
          <Section title="Renewal coming, and something is wrong" note={view.risk.coming === 0 ? "In the next 90 days." : `${plural(view.risk.coming, "customer renews", "customers renew")} in the next 90 days. The soonest come first.`}>
            {view.risk.total > 0 ? <Short found={view.risk} /> : <p className="muted">{view.risk.coming === 0 ? "No renewal date is in the next 90 days." : "We see nothing wrong with any of them, as far as your tools show."}</p>}
          </Section>
          <Section title="May be ready for more" note="They talked about growing, or more of their people started. Nobody is here with whom something is wrong.">
            {view.more.total > 0 ? <Short found={view.more} /> : <p className="muted">No signs right now.</p>}
          </Section>
        </>
      )}
      <Section title={show === "missing" ? "Customers without a renewal date" : show === "passed" ? "Customers whose renewal date has passed" : "All customers"} note={show ? undefined : "The next renewal comes first. Those without a date are at the end."} aside={show && <Link to="/m/accounts?customers=all">Show all</Link>}>
        <All view={view} show={show} />
      </Section>
      <How knowsUse={view.knowsUse} />
    </>
  );
}

/** A date that nobody wrote down is said to be missing. It is never guessed. */
function Missing({ view: { total, missing, passed }, connections }: { view: View; connections: boolean }) {
  if (missing + passed === 0) return null;
  const parts = [missing > 0 && <Link key="missing" to="/m/accounts?customers=missing">{missing === total ? "no customer has one" : `${number(missing)} without one`}</Link>, passed > 0 && <Link key="passed" to="/m/accounts?customers=passed">{number(passed)} with one that has passed</Link>].filter(Boolean);
  return (
    <LateNote title={`${plural(missing + passed, "renewal date")} to check.`}>
      Of {plural(total, "customer")}: {parts.flatMap((part, i): ReactNode[] => (i > 0 ? [" and ", part] : [part]))}. We don't guess a date. {connections ? <>Write it down in your CRM, and pick the field <Link to="/m/connections">in Connections</Link>, or add the column to your file.</> : "It comes from your CRM. An owner can pick the field in Connections."}
    </LateNote>
  );
}

const WHY = {
  none: "Your CRM doesn't tell us about emails, so we can't say who was quiet.", off: "Emails, calls and meetings aren't all copied from your CRM, so we can't say who was quiet.",
  reading: "Your CRM's emails, calls and meetings are still coming in for the first time. Until then we can't say who was quiet.",
} as const;
function ContactNote({ contact: { state, late }, connections }: { contact: View["contact"]; connections: boolean }) {
  if (state !== "ok") return <p className="muted">{WHY[state]} {state === "off" && (connections ? <Link to="/m/connections">Choose what to copy in Connections</Link> : "An owner can choose what to copy, in Connections.")}</p>;
  return late ? <LateNote title="The last contacts may be out of date.">Your CRM hasn't told us about new ones for over a day. {connections && <Link to="/m/connections">See what's wrong in Connections</Link>}</LateNote> : null;
}

function Short({ found: { total, customers } }: { found: { total: number; customers: Listed[] } }) {
  const isReader = useSignedIn().person.role === "reader";
  return (
    <>
      <ul className="inbox risks">
        {customers.map((one) => (
          <li key={one.id}>
            <div className="inbox-text">
              <h3 className="row-title"><Link to={toCustomer(one.id)}>{one.name}</Link></h3>
              <span className="muted">{[one.renewal.state === "coming" ? `Renews ${day(one.renewal.on!)}` : one.renewal.state === "passed" ? "Renewal date has passed" : "Renewal date missing", ...one.bought].join(" · ")}</span>
              <Lines lines={one.reasons} />
            </div>
            {one.brief && !isReader && <div className="actions"><Link className="button plain" to={toBrief(one.id)} aria-label={`Open the brief: ${one.name}`}>Open the brief</Link></div>}
          </li>
        ))}
      </ul>
      {total > customers.length && <p className="muted">The first {number(customers.length)} of {number(total)}.</p>}
    </>
  );
}

/** The sentence of a customer is the link. Without one, the reason itself is. */
function Lines({ lines }: { lines: Line[] }) {
  const canOpen = useCanOpen();
  return (
    <ul className="risk-list">
      {lines.map((line, i) => {
        const to = line.callId && canOpen("voices") ? `/m/voices?${new URLSearchParams({ open: line.callId })}` : line.link;
        return <li key={`${line.kind} ${i}`}><Link to={to}>{line.text}</Link>{line.quote && <> <q>{line.quote}</q></>}</li>;
      })}
    </ul>
  );
}

function All({ view: { customers, page, hasMore }, show }: { view: View; show: "missing" | "passed" | undefined }) {
  const to = (next: number) => `/m/accounts?${new URLSearchParams({ customers: show ?? "all", ...(next > 1 && { page: String(next) }) })}`;
  return (
    <>
      {customers.length === 0 && <p className="muted">{page > 1 ? <>There are no customers on this page. <Link to={to(1)}>Go to the first one</Link></> : "None. Every customer has a date."}</p>}
      {customers.length > 0 && (
        <div className="listing">
          <div className="listing-head" aria-hidden="true"><span>Customer</span><span>Renewal</span><span>What they bought</span><span>Last contact</span></div>
          <ul>
            {customers.map((one) => (
              <li key={one.id}>
                <div className="listing-name">
                  <Initial of={one.name} />
                  <div>
                    <Link className="row-title" to={`${toCustomer(one.id)}#customer`}>{one.name}</Link>
                    <span className="muted under">{[one.since && `Since ${day(one.since)}`, one.urgentTickets > 0 && plural(one.urgentTickets, "urgent ticket"), one.openPromises > 0 && plural(one.openPromises, "open promise")].filter(Boolean).join(" · ")}</span>
                  </div>
                </div>
                <p><span className="cell-label">Renewal: </span><Renewal one={one} /></p>
                <p><span className="cell-label">Bought: </span>{one.bought.length > 0 ? one.bought.join("; ") : "Not in your tools"}{one.use && <span className="muted under">{one.use}</span>}</p>
                <p><span className="cell-label">Last contact: </span>{lastContactOf(one)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(page > 1 || hasMore) && (
        <nav className="pager" aria-label="Pages of customers">
          {page > 1 && <Link className="button plain" to={to(page - 1)}>Previous page</Link>}
          <span className="muted">Page {page}</span>
          {hasMore && <Link className="button plain" to={to(page + 1)}>Next page</Link>}
        </nav>
      )}
    </>
  );
}

function How({ knowsUse }: { knowsUse: boolean }) {
  return (
    <details>
      <summary>How these lists work</summary>
      <ul className="notes">
        <li>There is no score. Each reason is a yes, and leads to what it stands on.</li>
        <li>Something is wrong if an urgent ticket is open, a payment is late, nobody was in contact for 60 days, nobody there used the product for 30 days, they named a problem or a competitor on a call in the last 90 days, or a promise from a call isn't ticked off after two weeks.</li>
        <li>They may be ready for more if they talked about a new place, team or region in the last 180 days, or if at least three of their people signed up in 30 days and that is at least twice as many as in the 30 before.</li>
        <li>What they said before they bought doesn't count.</li>
        <li>A renewal date comes only from your CRM or a file. The end of a billing period isn't used, because many pay by the month and sign for a year.</li>
        {!knowsUse && <li>No tool says yet who of a customer uses your product. PostHog or a file of another product tool can.</li>}
      </ul>
    </details>
  );
}

// --- Before a renewal ---

export function RenewalBrief({ id }: { id: string }) {
  const brief = useLoad("renewalBrief", { params: { id } });
  return (
    <div className="account">
      <p><Link className="back" to="/m/accounts?customers=all"><Icon name="back" size={16} />All customers</Link></p>
      <Load from={brief} name="this brief" rows={8}>{(view) => <Half view={view} />}</Load>
    </div>
  );
}

function Half({ view: { customer, stage, wrong, good, promises, steps, more, contact } }: { view: Brief }) {
  const { isOwner } = useSignedIn(), canOpen = useCanOpen();
  const facts = ([["Customer since", customer.since && day(customer.since)], ["What they bought", customer.bought.join("; ")], ["Last contact", lastContactOf(customer)], ["Use of the product", customer.use]] as const).filter(([, value]) => value);
  return (
    <>
      <div className="masthead">
        <Initial of={customer.name} large />
        <div className="masthead-text"><h2>{customer.name}</h2><p className="muted">Renews <Renewal one={customer} />. {stage === "late" ? "This is the time to settle it." : "There is still time to put things right."}</p></div>
        <div className="actions"><Link className="button plain" to={toCustomer(customer.id)}>See the company</Link></div>
      </div>
      <ContactNote contact={contact} connections={isOwner && canOpen("connections")} />
      <div className="columns">
        <div>
          <Section title="What to do"><ol className="bullets">{steps.map((step) => <li key={step}>{step}</li>)}</ol></Section>
          <Section title="What is wrong" note={wrong.length > 0 ? "First put this right. Until then, this brief says nothing about selling more." : undefined}>{wrong.length > 0 ? <Lines lines={wrong} /> : <p className="muted">Nothing that your tools show.</p>}</Section>
          {more && more.length > 0 && <Section title="What they may need more of"><Lines lines={more} /></Section>}
        </div>
        <div>
          <Section title="Where it stands"><dl className="key-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></Section>
          <Section title="What works for them">{good.length > 0 ? <Lines lines={good} /> : <p className="muted">No praise from a call, and no sign of use.</p>}</Section>
          <Section title="Open promises">{promises.length > 0 ? <Lines lines={promises} /> : <p className="muted">None from a call.</p>}</Section>
        </div>
      </div>
      <p className="muted">Put together from your records as they are now. No AI wrote any of it.</p>
    </>
  );
}
