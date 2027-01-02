// Deals at risk: each open deal that needs a look, why, and one thing to do.
// Every reason leads to the record that says so.
import { Link, useSearchParams } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Empty, LateNote, Load } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Whose } from "./list.tsx";
import { NEXT_STEPS, reasonText } from "./risk-words.ts";

type View = Returns<"dealsAtRisk">;
type Deal = View["deals"][number];

export function AtRisk({ came }: { came: View | null }) {
  const [query] = useSearchParams();
  const loaded = useLoad("dealsAtRisk", { query: { who: query.get("who") ?? undefined } }, undefined, true, came);
  return <Load from={loaded} name="the deals at risk" rows={6}>{(view) => <Shown view={view} />}</Load>;
}

function Shown({ view }: { view: View }) {
  const { isOwner, workspace } = useSignedIn();
  const canOpen = useCanOpen();
  const { deals, total, open, who, linked, people } = view;
  if (who === "mine" && !linked) {
    return (
      <Empty icon="crm" title="We don't know yet who you are in the CRM" action={isOwner && <div className="actions"><Link className="button main" to="/m/follow-ups/setup">Say who is who</Link><Link className="button plain" to="?who=all">See everyone's</Link></div>}>
        This page has the deals of the CRM owner with your email address, and there is none. {isOwner ? "You can pick who you are." : "Ask an owner of this workspace to link you to your name in the CRM, under Follow-ups, Who is who."}
      </Empty>
    );
  }
  return (
    <>
      {view.late && view.through && <LateNote title="Some of this may be out of date.">Your tools last told us about all meetings on {when(view.through, workspace.timeZone)}. One that was booked after that isn't counted yet.</LateNote>}
      {(deals.length > 0 || people) && (
        <div className="inbox-head">
          {deals.length > 0 && <div><p className="report-main">{total} of {plural(open, "open deal")} {total === 1 ? "needs" : "need"} a look.</p><p className="muted">The biggest come first.{total > deals.length && ` The first ${deals.length} are shown.`}</p></div>}
          {people && <Whose people={people} who={who} linked={linked} />}
        </div>
      )}
      {deals.length === 0 && (open > 0
        ? <Empty icon="good" title="No deal needs a look">None of the {plural(open, "open deal")} on this list has one of the reasons below, as far as your tools show.</Empty>
        : <Empty icon="deal" title="No open deals">{who === "mine" ? "You own no open deal in your CRM." : "There is no open deal on this list."} A new one shows up here after the next sync.</Empty>)}
      {deals.length > 0 && <ul className="inbox risks">{deals.map((deal) => <Row key={deal.id} deal={deal} withOwner={who === "all"} />)}</ul>}
      {!view.meetings && <p className="muted">We can't know for every deal whether a meeting is booked, so that reason is missing for some. {isOwner && canOpen("connections") ? <><Link to="/m/connections">Connect a calendar</Link>, or copy meetings from your CRM.</> : "An owner can connect a calendar, or copy meetings from your CRM."}</p>}
      {!view.competitors && <p className="muted">Brain names no competitor yet, so we can't tell when a customer talks about one. {canOpen("brain") && <Link to="/m/brain">Add them in Brain</Link>}</p>}
      <How />
    </>
  );
}

function Row({ deal, withOwner }: { deal: Deal; withOwner: boolean }) {
  const isReader = useSignedIn().person.role === "reader";
  const canOpen = useCanOpen();
  const href = (row: Deal["reasons"][number]["row"]) => (row?.in === "call" ? canOpen("voices") && `/m/voices?${new URLSearchParams({ open: row.id })}` : row && deal.company && canOpen("accounts") && `/m/accounts?${new URLSearchParams({ company: deal.company.id })}#${row.id}`) || null;
  const next = NEXT_STEPS[deal.reasons[0]!.kind];
  const own = href({ in: "account", id: `deal-${deal.id}` });
  return (
    <li>
      <div className="inbox-text">
        <h2 className="row-title">{own ? <Link to={own}>{deal.name}</Link> : deal.name}</h2>
        <span className="muted">{[deal.company?.name, deal.stage, deal.value ?? "No value", deal.closeDate && `planned to close ${day(deal.closeDate)}`].filter(Boolean).join(" · ")}</span>
        {withOwner && <span className="muted owner"><Icon name="crm" size={14} />{deal.owner ?? "Nobody owns it in the CRM"}</span>}
        <ul className="risk-list">{deal.reasons.map((reason) => { const to = href(reason.row), text = reasonText(reason); return <li key={reason.kind}>{to ? <Link to={to}>{text}</Link> : text}</li>; })}</ul>
        <p><strong>Next:</strong> {next.step}</p>
      </div>
      {!isReader && canOpen("write") && <div className="actions"><Link className="button plain" to={`/m/write?${new URLSearchParams({ recipe: next.recipe })}`} aria-label={`Start a draft: ${deal.name}`}>Start a draft</Link></div>}
    </li>
  );
}

function How() {
  return (
    <details>
      <summary>How this list works</summary>
      <ul className="notes">
        <li>Each reason is a yes, and leads to the record that says so. There is no score and no forecast.</li>
        <li>A deal is long in its stage if it has been there longer than at least three in four won deals were. It takes five won deals that went through that stage to say so.</li>
        <li>A close date counts as moved each time it was set to a later day.</li>
        <li>People are the contacts on the deal, whoever your CRM has an email, a call or a meeting with about it, and guests of the company's meetings.</li>
        <li>A competitor counts if Brain knows its name and the customer said it on a recorded call since the deal began.</li>
        <li>A passed close date, and 60 days without a change, follow the same rules as in Clean-up.</li>
        <li>A reason goes away by itself, once your tools show that it no longer holds.</li>
      </ul>
    </details>
  );
}
