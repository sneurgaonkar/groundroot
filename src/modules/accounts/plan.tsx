// The plan for one open deal with a competitor in it: what was said, your
// record against them, where you win, where you lose, and what to ask.
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Empty, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";

type View = Returns<"plan">;
type Rival = View["rivals"][number];
const FROM: Record<Rival["said"][number]["from"], string> = { call: "A customer, on a call", crm_note: "A note in your CRM", crm_meeting: "A meeting in your CRM", crm_call: "A call in your CRM", crm_email: "An email in your CRM" };
const toCompany = (id: string) => `/m/accounts?${new URLSearchParams({ company: id })}`;

export function Plan({ deal, company }: { deal: string; company: string }) {
  const plan = useLoad("plan", { params: { id: deal } });
  return (
    <div className="account">
      <p><Link className="back" to={toCompany(company)}><Icon name="back" size={16} />{plan.data?.company?.name ?? "The company"}</Link></p>
      <Load from={plan} name="this plan" rows={8}>{(view) => <Page view={view} />}</Load>
    </div>
  );
}

function Page({ view: { deal, rivals, crm } }: { view: View }) {
  const details = [deal.stage, deal.value, deal.day && `${deal.isOpen ? "planned to close" : "closed"} ${day(deal.day)}`].filter(Boolean).join(", ");
  return (
    <>
      <div className="masthead"><div className="masthead-text"><h2>{deal.name}</h2><p className="muted">{details}</p></div></div>
      {!deal.isOpen && <Empty icon="deal" title="This deal is over">A plan is only for an open deal. How deals against a competitor ended is in the Win and loss report.</Empty>}
      {deal.isOpen && rivals.length === 0 && <Empty icon="deal" title="No competitor came up on this deal">We look for the competitors approved in the Brain, in what customers say on calls{crm ? " and in the texts of your CRM" : ""}. Once one comes up, its plan is here.</Empty>}
      {rivals.map((rival) => <One key={rival.key} rival={rival} />)}
      {rivals.length > 0 && <p className="muted against-end">We look in what customers say on calls{crm ? ", and in the texts of your CRM that an owner turned on" : ". Notes and emails in your CRM aren't read, because no owner turned that on"}. What to say comes word for word from the card that your team approved. No AI wrote any of this.</p>}
    </>
  );
}

function One({ rival: { key, name, times, said, record, card } }: { rival: Rival }) {
  const canOpen = useCanOpen();
  const toCard = `/m/brain?${new URLSearchParams({ fact: key })}`;
  const list = (items: string[], what: string) => (items.length > 0 ? <ul className="bullets">{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="muted">The card for {name} doesn't say {what}. {canOpen("brain") && <Link to={toCard}>Add it in the Brain</Link>}</p>);
  return (
    <>
      <h2 className="against">Against {name}</h2>
      {card.questioned && <LateNote title="The card is in question.">Someone asked whether it's still right. {canOpen("brain") && <Link to={toCard}>See the question in the Brain</Link>}</LateNote>}
      <div className="columns">
        <div>
          <Section title={`Ask them about ${name}`}>{card.ask.length > 0 ? <ol className="bullets">{card.ask.map((item) => <li key={item}>{item}</li>)}</ol> : list([], "what to ask")}</Section>
          <Section title={`What was said about ${name}`} note={times > said.length ? `The newest ${said.length} of ${times}.` : undefined}>
            <ul className="said-list">{said.map((one) => (
              <li key={one.id}>
                {one.text ? <blockquote><q>{one.text}</q></blockquote> : <p>{name} is named, but the text holds a contact detail or orders for an AI, so it isn't shown.</p>}
                <p className="muted">{FROM[one.from]}{one.callId && <>: {canOpen("voices") ? <Link to={`/m/voices?${new URLSearchParams({ open: one.callId })}`}>{one.title ?? "the call"}</Link> : one.title}</>}, {day(one.on)}</p>
              </li>
            ))}</ul>
          </Section>
        </div>
        <div>
          <Section title={`Your record against ${name}`} note={record.won + record.lost > 0 ? "Deals in which a customer named them on a call before the end, or your CRM's reason does." : undefined}>
            <p>{record.says}</p>
            {record.past.length > 0 && (
              <ul className="rows">{record.past.map((one) => (
                <li key={one.id}>
                  <div className="row-main"><span className="row-title">{one.companyId ? <Link to={toCompany(one.companyId)}>{one.company ?? "A company"}</Link> : one.company ?? "A company"}</span><span className="muted">{[day(one.on), one.reason].filter(Boolean).join(", ")}</span></div>
                  <div className="row-aside"><Tag tone={one.won ? "good" : "plain"}>{one.won ? "Won" : "Lost"}</Tag></div>
                </li>
              ))}</ul>
            )}
            {record.won + record.lost > record.past.length && <p className="muted">The newest {plural(record.past.length, "deal")}.</p>}
          </Section>
          <Section title="Where you win">{list(card.win, "where you win")}</Section>
          <Section title="Where you lose">{list(card.lose, "where you lose")}</Section>
          {canOpen("brain") && <p><Link to={toCard}>See the whole card in the Brain</Link></p>}
        </div>
      </div>
    </>
  );
}
