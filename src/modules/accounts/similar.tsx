// Companies like the ones you won, each with what they have in common.
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { Act } from "../../web/act.tsx";
import { call } from "../../web/api.ts";
import { number, plural } from "../../web/format.ts";
import { Load, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Initial } from "./initial.tsx";

type View = Returns<"similarCompanies">;
type One = View["companies"][number];
const WHAT: Record<One["shares"][number]["what"], string> = { industry: "Industry", size: "Size", source: "Came from" };

export function SimilarCompanies({ id, canEdit, onAdded }: { id: string; canEdit: boolean; onAdded: () => Promise<void> }) {
  const found = useLoad("similarCompanies", { params: { id } });
  return (
    <Section title="More like the ones you won" note="Companies in your CRM that never had a deal and aren't on this list. Each shares at least two of industry, size and source with customers you won.">
      <Load from={found} name="similar companies" rows={3}>{(view) => <Shown id={id} view={view} canEdit={canEdit} onAdded={onAdded} />}</Load>
    </Section>
  );
}

function Shown({ id, view: { state, won, least, total, companies, notes }, canEdit, onAdded }: { id: string; view: View; canEdit: boolean; onAdded: () => Promise<void> }) {
  const { say } = useSignedIn();
  const add = async (one: One) => { await call("addToAccountList", { params: { id }, body: { companyIds: [one.id] } }); say(`${one.name} is on the list.`); await onAdded(); };
  return (
    <div className="stack">
      {state === "few" && <p className="muted">You won {plural(won, "company", "companies")} so far that we know of. Once at least {least} of them share their industry, size or source, companies like them show up here.</p>}
      {state === "ok" && companies.length === 0 && <p className="muted">No other company in your CRM shares enough with the {number(won)} you won. New companies come in with your CRM, or from a file under Connections.</p>}
      {companies.length > 0 && (
        <ul className="inbox">
          {companies.map((one) => (
            <li key={one.id}>
              <Initial of={one.name} />
              <div className="inbox-text">
                <span className="row-title"><Link to={`/m/accounts?${new URLSearchParams({ company: one.id })}`}>{one.name}</Link></span>
                <span>{one.shares.map(({ what, value }) => `${WHAT[what]}: ${value}`).join(" · ")}</span>
                <span className="muted">{number(one.customers)} of the {plural(won, "company", "companies")} you won {one.customers === 1 ? "has" : "have"} {one.shares.length === 3 ? "all three" : "both"}.</span>
              </div>
              {canEdit && <div className="actions"><Act name="Add" about={one.name} kind="plain" busy="Adding…" run={() => add(one)} /></div>}
            </li>
          ))}
        </ul>
      )}
      {total > companies.length && <p className="muted">{number(total)} fit. The first {number(companies.length)} are shown: those that share the most, with the most of your customers, come first.</p>}
      {notes.length > 0 && <ul className="notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
    </div>
  );
}
